import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { getAudioEngine, type AudioEngine, type EmitterSpec, type EngineStats, type MixState } from './AudioEngine'
import { createFireworkAudio, type Burst } from './fireworkDelay'
import { FOOTSTEP_BY_SURFACE, SOURCES, type SourceId, type Surface } from './sources'
import { clamp, smoothstep, type ListenerPose } from './spatial'
import { ZONES, loadWorldGeometry, zoneWeights, type WorldGeometry } from './zones'

/**
 * The bridge between the world and the engine.
 *
 * Everything here is imperative on purpose. The avatar moves 60 times a second
 * and React must not re-render for any of it, so the hook hands back a stable
 * object of setters that the scene calls from inside `useFrame`. The only
 * reactive thing in the audio system is the mix, which is a separate tiny store
 * (see `useAudioMix`) consumed by the sliders alone.
 */

/** Surveyed positions, from data/fort-kochi-layout.json. Metres, origin = Parade Ground. */
export const PLACES = {
  parade_ground: { x: 0, z: 0 },
  veli_ground: { x: 294.9, z: 1576.8 },
  fort_kochi_beach: { x: -54.5, z: -244.2 },
  chinese_fishing_nets: { x: 184.8, z: -348.4 },
  vasco_da_gama_square: { x: 213.8, z: -322.3 },
  santa_cruz_basilica: { x: 250.1, z: 25 },
  st_francis_church: { x: 57.9, z: -96.8 },
  beach_breakwater: { x: -276.9, z: 19.3 },
} as const

export interface Point {
  readonly x: number
  readonly z: number
}

/** An avatar or NPC near enough to contribute to the crowd sound. */
export interface CrowdAgent extends Point {
  /** Reserved for the voice-chat agent: a talker counts double in the murmur. */
  readonly speaking?: boolean
}

/** A vehicle, a chenda troupe, anything that carries its sound around. */
export interface MoverSpec extends Point {
  readonly key: string
  readonly sourceId: SourceId
  readonly vx?: number
  readonly vz?: number
  readonly gain?: number
}

export interface StallSpec extends Point {
  readonly key: string
  readonly sourceId: SourceId
  readonly gain?: number
}

export interface WorldPhase {
  /** The PA is running. */
  readonly dj: boolean
  /** Pappanji is alight — only true after midnight. */
  readonly pappanjiBurning: boolean
  /** Where the effigy stands, if not the Parade Ground. */
  readonly pappanjiAt?: Point
}

export interface SpatialAudioApi {
  readonly engine: AudioEngine
  /** Must be called from a real tap/click. Resolves false if audio is unavailable. */
  readonly unlock: () => Promise<boolean>
  readonly setListener: (x: number, z: number, yaw: number, vx?: number, vz?: number) => void
  readonly setCrowd: (agents: readonly CrowdAgent[]) => void
  readonly setMovers: (movers: readonly MoverSpec[]) => void
  readonly setStalls: (stalls: readonly StallSpec[]) => void
  readonly setPhase: (phase: Partial<WorldPhase>) => void
  /** Ring the rain tree — call when the light theme changes. */
  readonly pulse: (strength?: number) => void
  /** A cheer that starts here and spreads through the crowd. */
  readonly cheer: (x: number, z: number, strength?: number) => void
  /** Midnight. Santa Cruz first, St Francis a beat behind it. */
  readonly churchBells: (strikes?: number) => void
  readonly footstep: (surface?: Surface) => void
  /** A shell burst, seen now, heard distance / 343 seconds from now. */
  readonly firework: (burst: Burst) => void
  /** Ground cover under a point, from the survey data. 'stone' until it loads. */
  readonly surfaceAt: (x: number, z: number) => Surface
  /** Drive from useFrame. Cheap: the real work self-throttles to ~22 Hz. */
  readonly tick: (nowMs: number) => void
  readonly stats: () => EngineStats
}

export interface UseSpatialAudioOptions {
  /** Let the first tap anywhere unlock audio, not just our own button. */
  readonly autoUnlock?: boolean
}

/** Crowd is measured inside this radius — the spec's 15 m. */
const CROWD_RADIUS = 15
/** People within this of each other are one murmuring knot. */
const CLUSTER_RADIUS = 6
/** Heads needed for a knot to be at full volume. */
const CLUSTER_FULL = 8
/** How fast a cheer travels through a crowd (people reacting, not sound). */
const CHEER_SPREAD_SPEED = 35

interface CheerWave {
  x: number
  z: number
  startedMs: number
  strength: number
}

interface WorldState {
  listener: ListenerPose
  crowd: readonly CrowdAgent[]
  movers: readonly MoverSpec[]
  stalls: readonly StallSpec[]
  phase: WorldPhase
  geometry: WorldGeometry | null
  cheers: CheerWave[]
  /** Decaying boost on the rain tree bed after a pulse. */
  bellBoost: number
  bellBoostAtMs: number
  lastBuildMs: number
}

export function useSpatialAudio(options: UseSpatialAudioOptions = {}): SpatialAudioApi {
  const autoUnlock = options.autoUnlock ?? true
  const engine = useMemo(() => getAudioEngine(), [])
  const timers = useRef<Set<number>>(new Set())
  const state = useRef<WorldState>({
    listener: { x: 0, z: 0, yaw: 0, vx: 0, vz: 0 },
    crowd: [],
    movers: [],
    stalls: [],
    phase: { dj: true, pappanjiBurning: false },
    geometry: null,
    cheers: [],
    bellBoost: 0,
    bellBoostAtMs: 0,
    lastBuildMs: 0,
  })

  // Load the survey geometry once: the shoreline the waves sit on, the building
  // footprints occlusion is tested against, and the ground-cover lookup. All of
  // it optional — if the file is not there the world simply has no waves and no
  // occlusion, and still runs.
  useEffect(() => {
    let cancelled = false
    void loadWorldGeometry().then((geometry) => {
      if (cancelled || !geometry) return
      state.current.geometry = geometry
      engine.setOcclusionProbe((ax, az, bx, bz) => geometry.occluders.blocked(ax, az, bx, bz))
    })
    return () => {
      cancelled = true
      engine.setOcclusionProbe(null)
    }
  }, [engine])

  useEffect(() => {
    if (!autoUnlock) return
    return engine.attachGestureUnlock()
  }, [engine, autoUnlock])

  // Park the context with the tab. Audio from a backgrounded tab is rude, and
  // on mobile the OS may kill us for it anyway.
  useEffect(() => {
    if (typeof document === 'undefined') return
    const onVisibility = () => void engine.setAwake(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [engine])

  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const id of pending) clearTimeout(id)
      pending.clear()
      // The engine is a page-level singleton: we hand back an empty world
      // rather than tearing down the context, so a remount is instant.
      engine.setEmitters([])
    }
  }, [engine])

  const later = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timers.current.delete(id)
      fn()
    }, ms)
    timers.current.add(id)
  }, [])

  const api = useMemo<SpatialAudioApi>(() => {
    // Reused across ticks: rebuilding a few hundred emitter objects 22 times a
    // second is exactly the kind of garbage that shows up as jank on a phone.
    const emitters: EmitterSpec[] = []
    const fireworks = createFireworkAudio(engine)

    const buildEmitters = (nowMs: number): void => {
      const s = state.current
      const l = s.listener
      emitters.length = 0

      // 1. Zone beds. zoneWeights always sums to 1, so the bed level is
      //    constant while its *character* crossfades as you walk.
      const weights = zoneWeights(l.x, l.z)
      for (const zone of ZONES) {
        const w = weights[zone.id]
        if (w < 0.004) continue
        emitters.push({ key: `bed:${zone.id}`, sourceId: zone.bed, x: l.x, z: l.z, gain: w, global: true })
      }

      // 2. Surf, from the real shoreline: the nearest few emitters either side
      //    of the avatar, so walking along the beach pans the sea correctly.
      const shore = s.geometry?.shoreline
      if (shore && shore.length > 0) {
        const far = SOURCES.sea_waves.far
        const near: { i: number; d: number }[] = []
        for (let i = 0; i < shore.length; i++) {
          const p = shore[i]
          if (!p) continue
          const d = Math.hypot(p.x - l.x, p.z - l.z)
          if (d < far) near.push({ i, d })
        }
        near.sort((a, b) => a.d - b.d)
        for (const n of near.slice(0, 8)) {
          const p = shore[n.i]
          if (!p) continue
          emitters.push({ key: `wave:${n.i}`, sourceId: 'sea_waves', x: p.x, z: p.z })
        }
      }

      // 3. The fixed landmarks of the soundscape.
      if (s.phase.dj) {
        emitters.push({
          key: 'dj',
          sourceId: 'dj_stage',
          x: PLACES.parade_ground.x,
          z: PLACES.parade_ground.z,
        })
      }
      const boostAge = (nowMs - s.bellBoostAtMs) / 1000
      const boost = s.bellBoost * Math.exp(-Math.max(boostAge, 0) / 2.5)
      emitters.push({
        key: 'rain_tree',
        sourceId: 'rain_tree_bells',
        x: PLACES.veli_ground.x,
        z: PLACES.veli_ground.z,
        gain: clamp(0.6 + boost, 0, 1.6),
      })
      emitters.push({
        key: 'nets',
        sourceId: 'fishing_nets_creak',
        x: PLACES.chinese_fishing_nets.x,
        z: PLACES.chinese_fishing_nets.z,
      })
      if (s.phase.pappanjiBurning) {
        const at = s.phase.pappanjiAt ?? PLACES.parade_ground
        emitters.push({ key: 'pappanji', sourceId: 'pappanji_fire', x: at.x, z: at.z })
      }

      // 4. Stalls and movers, straight through.
      for (const stall of s.stalls) {
        emitters.push({ key: stall.key, sourceId: stall.sourceId, x: stall.x, z: stall.z, gain: stall.gain })
      }
      for (const m of s.movers) {
        emitters.push({
          key: m.key,
          sourceId: m.sourceId,
          x: m.x,
          z: m.z,
          vx: m.vx,
          vz: m.vz,
          gain: m.gain,
        })
      }

      // 5. The crowd. NOT one loop: the people within 15 m are clustered into a
      //    few knots and each knot gets its own emitter at its own centroid, so
      //    an empty lane is literally silent, a couple of people are a mutter
      //    off to your left, and the packed ground is a roar from every side.
      const clusters: { x: number; z: number; n: number }[] = []
      for (const agent of s.crowd) {
        const d = Math.hypot(agent.x - l.x, agent.z - l.z)
        if (d > CROWD_RADIUS) continue
        const weight = agent.speaking ? 2 : 1
        let joined = false
        for (const c of clusters) {
          if (Math.hypot(agent.x - c.x / c.n, agent.z - c.z / c.n) <= CLUSTER_RADIUS) {
            c.x += agent.x * weight
            c.z += agent.z * weight
            c.n += weight
            joined = true
            break
          }
        }
        if (!joined && clusters.length < 5) clusters.push({ x: agent.x * weight, z: agent.z * weight, n: weight })
      }
      for (let i = 0; i < clusters.length; i++) {
        const c = clusters[i]
        if (!c || c.n <= 0) continue
        const cx = c.x / c.n
        const cz = c.z / c.n
        let gain = clamp(c.n / CLUSTER_FULL, 0, 1)
        // A cheer rolls outward through the crowd at walking-reaction speed.
        for (const wave of s.cheers) {
          const age = (nowMs - wave.startedMs) / 1000
          if (age > 4) continue
          const front = age * CHEER_SPREAD_SPEED
          const d = Math.hypot(cx - wave.x, cz - wave.z)
          const arrived = smoothstep(front + 8, front - 8, d)
          gain += wave.strength * arrived * Math.exp(-age / 1.6) * 0.9
        }
        emitters.push({ key: `crowd:${i}`, sourceId: 'crowd_murmur', x: cx, z: cz, gain: clamp(gain, 0, 1.8) })
      }
      if (s.cheers.length > 0) {
        s.cheers = s.cheers.filter((w) => (nowMs - w.startedMs) / 1000 < 4)
      }

      engine.setEmitters(emitters)
    }

    const surfaceAt = (x: number, z: number): Surface => state.current.geometry?.surfaceAt(x, z) ?? 'stone'

    return {
      engine,
      unlock: async () => {
        const ok = await engine.unlock()
        if (ok) {
          // Render the placeholders up front so the first bell or bang is not
          // late while nine seconds of noise are synthesised.
          engine.prewarm(['sea_waves', 'crowd_murmur', 'rain_tree_chime', 'firework_crack', 'bed_beach', 'bed_parade'])
        }
        return ok
      },

      setListener: (x, z, yaw, vx = 0, vz = 0) => {
        state.current.listener = { x, z, yaw, vx, vz }
        engine.setListener(state.current.listener)
      },
      setCrowd: (agents) => {
        state.current.crowd = agents
      },
      setMovers: (movers) => {
        state.current.movers = movers
      },
      setStalls: (stalls) => {
        state.current.stalls = stalls
      },
      setPhase: (phase) => {
        state.current.phase = { ...state.current.phase, ...phase }
      },

      pulse: (strength = 1) => {
        // The light theme just changed: the tree answers with a flurry of its
        // clay bells and its idle bed swells for a few seconds.
        const s = state.current
        s.bellBoost = clamp(0.35 + 0.45 * strength, 0, 0.9)
        s.bellBoostAtMs = typeof performance !== 'undefined' ? performance.now() : Date.now()
        const count = Math.round(5 + 7 * clamp(strength, 0, 1))
        for (let i = 0; i < count; i++) {
          // Scattered round the canopy (~20 m across) and through time, or it
          // sounds like one sampler being triggered, which it is.
          const angle = Math.random() * Math.PI * 2
          const r = 6 + Math.random() * 14
          engine.playOneShot('rain_tree_chime', {
            x: PLACES.veli_ground.x + Math.cos(angle) * r,
            z: PLACES.veli_ground.z + Math.sin(angle) * r,
            delay: Math.random() * 1.6,
            rate: 0.82 + Math.random() * 0.5,
            gain: 0.45 + Math.random() * 0.5,
          })
        }
      },

      cheer: (x, z, strength = 1) => {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
        state.current.cheers.push({ x, z, startedMs: now, strength: clamp(strength, 0, 1.5) })
        const l = state.current.listener
        const dx = l.x - x
        const dz = l.z - z
        const len = Math.hypot(dx, dz) || 1
        // Three fronts: at the source, then stepping towards the listener, so
        // you hear the cheer coming before it reaches you.
        engine.playOneShot('crowd_cheer', { x, z, gain: strength })
        engine.playOneShot('crowd_cheer', {
          x: x + (dx / len) * 14,
          z: z + (dz / len) * 14,
          gain: strength * 0.8,
          delay: 14 / CHEER_SPREAD_SPEED,
          rate: 0.97,
        })
        engine.playOneShot('crowd_cheer', {
          x: x + (dx / len) * 28,
          z: z + (dz / len) * 28,
          gain: strength * 0.6,
          delay: 28 / CHEER_SPREAD_SPEED,
          rate: 1.04,
        })
      },

      churchBells: (strikes = 12) => {
        // Both churches, Santa Cruz leading. Strikes are spaced by a timer
        // rather than scheduled all at once: twelve pre-scheduled bells would
        // swallow the whole one-shot budget for half a minute, and midnight has
        // fireworks to pay for too.
        const strike = (i: number) => {
          if (i >= strikes) return
          // The placeholder is a small clay bell; pitching it down is the only
          // way it reads as a church bell at all. PLACEHOLDER BEHAVIOUR —
          // delete the rate once a real basilica recording lands.
          engine.playOneShot('church_bells', {
            x: PLACES.santa_cruz_basilica.x,
            z: PLACES.santa_cruz_basilica.z,
            rate: 0.4,
            gain: 1,
          })
          engine.playOneShot('church_bells', {
            x: PLACES.st_francis_church.x,
            z: PLACES.st_francis_church.z,
            rate: 0.46,
            gain: 0.7,
            delay: 0.35,
          })
          later(() => strike(i + 1), 2400)
        }
        strike(0)
      },

      footstep: (surface) => {
        const l = state.current.listener
        const kind = surface ?? surfaceAt(l.x, l.z)
        engine.playOneShot(FOOTSTEP_BY_SURFACE[kind], {
          x: l.x,
          z: l.z,
          rate: 0.92 + Math.random() * 0.16,
          gain: 0.8 + Math.random() * 0.3,
        })
      },

      firework: (burst) => fireworks.burst(burst),

      surfaceAt,

      tick: (nowMs) => {
        if (!engine.running) return
        // Same cadence as the engine's own tick; rebuilding the emitter list 60
        // times a second is pure waste when nothing can move a metre between.
        if (nowMs - state.current.lastBuildMs >= 45) {
          state.current.lastBuildMs = nowMs
          buildEmitters(nowMs)
        }
        engine.update(nowMs)
      },

      stats: () => engine.stats(),
    }
  }, [engine, later])

  return api
}

/**
 * The mix, for the sliders. Separate from `useSpatialAudio` so a volume change
 * re-renders three `<input type="range">` and nothing else.
 */
export function useAudioMix(): { mix: MixState; engine: AudioEngine } {
  const engine = useMemo(() => getAudioEngine(), [])
  const mix = useSyncExternalStore(engine.subscribe, engine.getMix, engine.getMix)
  return { mix, engine }
}
