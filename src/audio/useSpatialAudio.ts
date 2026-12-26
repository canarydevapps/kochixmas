import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { localPose } from '../player/localPose'
import { onBurst } from '../world/sky/burstBus'
import { suggestedCrowdCount } from '../world/veli/dj/danceZone'
import type { BeatClock } from '../world/veli/dj/beat'
import { getAudioEngine, type AudioEngine, type EmitterSpec, type EngineStats, type MixState } from './AudioEngine'
import { createDjMusic, type MusicStats } from './djMusic'
import { STAGE_BAND_SPEAKER, createStageBand, type StageBandStats } from './stageBand'
import { createParadeMelam } from './paradeMelam'
import { createColumbusSound } from './columbusSound'
import { createFireworkAudio, type Burst } from './fireworkDelay'
import { createFootsteps, type FootstepStats } from './footsteps'
import { eachMover } from './movers'
import { stallSites } from '../world/shops/stallLayout'
import {
  DANCE_FLOOR,
  PLACES,
  footstepSurfaceAt,
  fromVeli,
  occlusionBetween,
  surfaceAt as siteSurfaceAt,
} from './site'
import { canalLevel, createShoreTracker, nearestCanal, nearestSea, seaLevel, windTrimAt } from './shore'
import { FOOTSTEP_BY_STEP_SURFACE, SOURCES, type SourceId, type StepSurface, type Surface } from './sources'
import {
  PARK_AUDIBLE_EMITTERS,
  parkGainAt,
} from '../world/veli/parkSounds'
import { clamp, smoothstep, type ListenerPose } from './spatial'
import { dominantZone, isOnDanceFloor, type ZoneId } from './zones'

/**
 * The bridge between the world and the engine.
 *
 * Everything here is imperative on purpose. The avatar moves 60 times a second
 * and React must not re-render for any of it, so the hook hands back a stable
 * object of setters that the scene calls from inside `useFrame`. The only
 * reactive thing in the audio system is the mix, which is a separate tiny store
 * (see `useAudioMix`) consumed by the sliders alone.
 *
 * WHAT THIS DRIVES BY ITSELF, and why. The scene currently tells the audio
 * three things: where the listener is, what the ground is made of, and to
 * tick. It does not feed the crowd, the stalls, the fireworks or the beat. So
 * rather than leave two thirds of the soundscape silent waiting for wiring
 * this hook derives what it honestly can from geometry that is already a
 * shared source of truth — the dance floor's own occupancy curve, the surveyed
 * water edge, the rain tree's position — and exposes a setter for each so the
 * scene can take over without anything changing shape. The two that cannot be
 * derived, because they would then disagree with what you can SEE, are the
 * fireworks (`firework`) and the beat grid (`useBeatClock`). Those stay unfed
 * until the scene feeds them, and the report says so.
 */

export { PLACES }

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
  /** 0 early in the evening, 1 when the floor is packed. Fills the crowd. */
  readonly phase: number
  /** Pappanji is alight — only true after midnight. */
  readonly pappanjiBurning: boolean
  /** Where the effigy stands, if not the Parade Ground. */
  readonly pappanjiAt?: Point
}

export interface AudioDebug {
  readonly zone: ZoneId
  readonly surface: StepSurface
  readonly occlusionToPa: number
  readonly distanceToPa: number
  readonly footsteps: FootstepStats
  readonly music: MusicStats
  /** The band stage's live band (stageBand.ts) — not the DJ. */
  readonly stageBand: StageBandStats
  readonly engine: EngineStats
  /**
   * The proximity ambience at the listener (shore.ts), before the sliders:
   * metres to the nearest sea and canal waterline and the level each voice is
   * playing at, plus the wind bed's level.
   */
  readonly ambience: {
    readonly seaDistance: number
    readonly sea: number
    readonly canalDistance: number
    readonly canal: number
    readonly wind: number
  }
  /** Every loop voice the engine is playing, by key, at its current gain. */
  readonly voices: Readonly<Record<string, number>>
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
  /**
   * Hand the DJ rig's beat clock to the PA so the kick lands on the light
   * flash. Call it once from the scene that owns `useDjBeatClock`. Without it
   * the PA keeps its own grid: right tempo, wrong bar line.
   */
  readonly useBeatClock: (clock: BeatClock | null) => void
  /** Short and tall avatars take shorter and longer strides. Metres. */
  readonly setAvatarHeight: (metres: number) => void
  /** Ring the rain tree — call when the light theme changes. */
  readonly pulse: (strength?: number) => void
  /** A cheer that starts here and spreads through the crowd. */
  readonly cheer: (x: number, z: number, strength?: number) => void
  /** Midnight. Santa Cruz first, St Francis a beat behind it. */
  readonly churchBells: (strikes?: number) => void
  /** Fire one footstep by hand. The gait fires its own; this is for emotes. */
  readonly footstep: (surface?: StepSurface) => void
  /**
   * THE BODY LANDED, at `velocity` metres per second DOWNWARD — the physics
   * layer's own impact velocity, not anything derived from the ground speed.
   * Returns the voices fired; 0 means the arrival was no more than a footstep
   * and the gait's own step is the right sound for it.
   *
   * `age` is seconds before the end of this frame that contact happened, as
   * `FootPlant.age`; pass it if the physics layer resolves the contact instant
   * sub-frame, leave it out if it does not.
   */
  readonly land: (velocity: number, age?: number) => number
  /**
   * The body has (or has not) ground under it. While airborne the feet are
   * silent — see footsteps.ts. Must be set true on take-off; it is cleared for
   * you by `land`.
   */
  readonly setAirborne: (airborne: boolean) => void
  /** A shell burst, seen now, heard distance / 343 seconds from now. */
  readonly firework: (burst: Burst) => void
  /** Ground cover under a point. */
  readonly surfaceAt: (x: number, z: number) => Surface
  /** Drive from useFrame. Cheap: the heavy work self-throttles to ~22 Hz. */
  readonly tick: (nowMs: number) => void
  readonly stats: () => EngineStats
  /** Everything an overlay would want to show. Allocates; not for every frame. */
  readonly debug: () => AudioDebug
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
/** Mean seconds between clay bells while you are standing under the tree. */
const CHIME_INTERVAL = 2.6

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
  cheers: CheerWave[]
  /** Decaying boost on the rain tree bed after a pulse. */
  bellBoost: number
  bellBoostAtMs: number
  lastBuildMs: number
  lastTickMs: number
  /** performance.now the avatar was last confirmed to be the listener. */
  avatarSeenMs: number
  /** performance.now the controller last published a DIFFERENT pose. */
  poseMovedMs: number
  /** Last pose sampled, to notice the controller publishing at all. */
  lastPose: { x: number; z: number; heading: number; speed: number }
}

/**
 * Fallback for `phase` until the scene sets it: the Kochi clock, with the same
 * 17:00-to-midnight ramp App.tsx uses to fill the world. Mirrored rather than
 * imported because App owns its own copy and this must not import App.
 * `?hour=` is honoured so the dev override moves the crowd too.
 */
function clockPhase(): number {
  if (typeof window === 'undefined') return 0.6
  const raw = new URLSearchParams(window.location.search).get('hour')
  const override = raw == null ? null : Number(raw)
  const now = new Date()
  const hour =
    override != null && Number.isFinite(override)
      ? clamp(override, 0, 24)
      : // IST is UTC+5:30, and the festival's clock is Kochi's.
        (now.getUTCHours() + 5.5 + now.getUTCMinutes() / 60) % 24
  if (hour >= 17) return Math.min((hour - 17) / 7, 1)
  if (hour < 3) return Math.max(1 - hour / 3, 0.2)
  return 0
}

/**
 * Four knots on the dance floor, at the corners of its middle. Fixed points,
 * not sampled per frame: a crowd that teleports its own centroid every tick
 * swims, and these are standing where people actually stand — the crush at the
 * barricade and the looser back corners under the canopy rim.
 */
function danceFloorKnots(): Point[] {
  const c = PLACES.danceFloor
  return DANCE_FLOOR.map((corner) => ({
    x: c.x + (corner[0] - c.x) * 0.62,
    z: c.z + (corner[1] - c.z) * 0.62,
  }))
}

/**
 * Where the market mutters from. Taken from the stall layout itself rather
 * than from a copy of its geometry: this used to hardcode "eleven stalls at
 * 19 m" and went on muttering from a ring the market had already left -- it is
 * 25 pitches at 17.5 m now, plus a lane running out to 36 m that the old
 * circle could not have represented at all.
 *
 * TWO RINGS, NOT ONE. `stallSites` defaults to `['veli', 'maidan']` and the
 * market is built from both; this asked for `['veli']` only, so the thirteen
 * food and ice-cream pitches along the maidan frontage -- 94 m of frying, corn,
 * cotton candy and scooping, from world z -109 to z -15 -- stood in silence.
 *
 * It is NOT fixed by dropping the argument. `stallKnots` spreads a fixed five
 * knots evenly through whatever list it is given, so `stallSites()` would have
 * re-spread those five over all 38 pitches: every bazaar knot moves, and the
 * frontage gets exactly one knot for 94 m against a 70 m `far`. The two rings
 * are separate places and get separate knots.
 *
 * FIVE for the bazaar, spread evenly through the pitch list so the lane gets
 * its share, because they are a background mutter and not a crowd; THREE for
 * the frontage, which is three clusters of four or five pitches with 30 m
 * walking lanes between them (Veli z 1559-1576, 1608-1618, 1643-1653) -- one
 * knot a cluster, where people actually queue.
 *
 * WHAT A KNOT COSTS. One `Point` held for the life of the hook, one
 * `EmitterSpec` push and one distance test per 22 Hz tick, and NO voice:
 * `crowd_murmur` is capped at `maxVoices: 6` and culled past `far: 70`, and
 * there are already ten emitters on it (four dance floor, five stalls, the
 * park). Three more cannot add a voice; they only change which six win, and
 * they can only win when the listener is inside 70 m of a frontage that is
 * 1.6 km from the bazaar knots they would be competing with.
 */
function stallKnots(): Point[] {
  return [...ringKnots(stallSites(['veli']), 5), ...ringKnots(stallSites(['maidan']), 3)]
}

/** `wanted` knots spread evenly through one ring's pitch list. */
function ringKnots(sites: ReturnType<typeof stallSites>, wanted: number): Point[] {
  if (sites.length === 0) return []
  const n = Math.min(wanted, sites.length)
  const out: Point[] = []
  for (let i = 0; i < n; i++) {
    /*
     * Stall positions are SURVEY metres in the old Veli frame -- they are
     * absolute, built off VELI_TREE_CENTRE (294.9, 1576.8), not offsets from
     * the trunk. They have to go through `fromVeli`, exactly as the rig and
     * the park do. Adding them to PLACES.tree would put the market 1.6 km
     * north of the world, which is the same mistake that once left the stage
     * and the effigy past the fog plane.
     */
    const site = sites[Math.floor((i * sites.length) / n)]
    const [x, z] = fromVeli([site.position.x, site.position.z])
    out.push({ x, z })
  }
  return out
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
    phase: { dj: true, phase: clockPhase(), pappanjiBurning: false },
    cheers: [],
    bellBoost: 0,
    bellBoostAtMs: 0,
    lastBuildMs: 0,
    lastTickMs: 0,
    avatarSeenMs: -1e9,
    poseMovedMs: -1e9,
    lastPose: { x: 0, z: 0, heading: 0, speed: 0 },
  })

  // Line of sight, from the composed scene's own masses: the rain tree, the
  // rig and the LED wall. There are no buildings in this scene to index, so
  // this is a field of soft absorbers rather than a wall test — see site.ts.
  useEffect(() => {
    engine.setOcclusionProbe(occlusionBetween)
    return () => engine.setOcclusionProbe(null)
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
    const feet = createFootsteps(engine)
    const music = createDjMusic(engine)
    // The band stage's own live band: a second, separate chain (stageBand.ts).
    const band = createStageBand(engine)
    // The carnival parade's chenda melam, moving with the drummers (paradeMelam.ts).
    const melam = createParadeMelam(engine)
    // The Columbus ride: creaks, the wind past the hull, the riders' whoa (columbusSound.ts).
    const columbus = createColumbusSound(engine)
    const shore = createShoreTracker()
    const floorKnots = danceFloorKnots()
    const stallRing = stallKnots()
    let chimeDue = CHIME_INTERVAL

    const surfaceAt = (x: number, z: number): Surface => siteSurfaceAt(x, z)
    // What the FEET hear: the movement surface plus wading water and boat decks.
    const stepSurfaceAt = (x: number, z: number): StepSurface => footstepSurfaceAt(x, z)

    const buildEmitters = (nowMs: number): void => {
      const s = state.current
      const l = s.listener
      const phase = clamp(s.phase.phase, 0, 1)
      emitters.length = 0

      // Where the nearest sea and canal waterlines are. Throttled to 10 Hz
      // inside the tracker; the engine's ramps smooth everything in between.
      const shoreNow = shore.update(l.x, l.z, nowMs)

      // 1. The air. One global bed, trimmed by where you are standing: hushed
      //    under the canopy, almost gone on the dance floor, ~10 dB under what
      //    it was everywhere, and lifting a little on the exposed shoreline.
      //    See zones.ts and shore.ts.
      emitters.push({
        key: 'bed',
        sourceId: 'bed_open',
        x: l.x,
        z: l.z,
        gain: shoreNow.wind,
        global: true,
      })

      // 2. The canopy, at the tree. Positioned, not a bed, so walking round
      //    the trunk pans 69 m of leaves the way it should.
      const boostAge = (nowMs - s.bellBoostAtMs) / 1000
      const boost = s.bellBoost * Math.exp(-Math.max(boostAge, 0) / 2.5)
      emitters.push({
        key: 'canopy',
        sourceId: 'rain_tree_bells',
        x: PLACES.tree.x,
        z: PLACES.tree.z,
        gain: clamp(0.75 + boost, 0, 1.6),
      })

      // 3. Water: ONE voice per body, stood on the nearest point of its own
      //    waterline and moved as you walk (shore.ts). Its level is a single
      //    curve of metres-from-the-edge -- loud on the sea wall and the
      //    beach, gone by the middle of the ground -- and it pans from the side
      //    the water is on. Walking parallel to the bank keeps the distance,
      //    so it does not fade; the stable key means it never restarts.
      //    Out on the sea itself the voice stands on you: full and centred.
      emitters.push({
        key: 'water:sea',
        sourceId: 'sea_waves',
        x: shoreNow.sea.x,
        z: shoreNow.sea.z,
      })
      emitters.push({
        key: 'water:canal',
        sourceId: 'water_lap',
        x: shoreNow.canal.x,
        z: shoreNow.canal.z,
      })

      // 4. The crowd. NOT one loop, and not one bed either: knots of people at
      //    the places there are people, so an empty lane is literally silent,
      //    the stall ring is a mutter off to one side, and the floor in front
      //    of the decks is a roar you can walk into.
      //
      //    The dance floor's level comes from the SAME occupancy curve the
      //    renderer fills it with (danceZone.suggestedCount), so the sound and
      //    the bodies cannot disagree about how busy it is.
      const dancers = suggestedCrowdCount(phase)
      // Standing IN it, people are shouting over the PA rather than talking:
      // a packed floor is the one place in the world where the crowd is louder
      // close up than its own distance law would make it.
      const onFloor = isOnDanceFloor(l.x, l.z)
      const floorGain = clamp(dancers / 260, 0, 1.25) * (onFloor ? 1.45 : 1)
      for (let i = 0; i < floorKnots.length; i++) {
        const k = floorKnots[i]
        if (!k) continue
        emitters.push({ key: `floor:${i}`, sourceId: 'crowd_murmur', x: k.x, z: k.z, gain: floorGain })
      }
      for (let i = 0; i < stallRing.length; i++) {
        const k = stallRing[i]
        if (!k) continue
        emitters.push({
          key: `stalls:${i}`,
          sourceId: 'crowd_murmur',
          x: k.x,
          z: k.z,
          gain: 0.25 + 0.4 * phase,
        })
      }
      /*
       * THE PARK. Was ONE `crowd_murmur` at `PLACES.park`, which `audio/site`
       * derives as the centre of `PARK_BOUNDS` — the L's BOUNDING BOX, whose
       * centre measures 5.3 m OUTSIDE the outline, in the notch the rain tree's
       * lights keep clear. The park's only sound came from ground that is not
       * the park, and the L being concave is exactly why: a box centre is not
       * inside a concave shape.
       *
       * Now: chatter at the families, children's voices at the play kit that is
       * actually inside the outline, swing squeak at the swings. Positions are
       * `world/veli/parkSounds`'s, already in world metres and already filtered
       * by `isInsideOutline`; the busyness curve is the park's own `activityAt`
       * rather than a second one fitted here, so the sound empties at the rate
       * the children leave and the swings slow.
       *
       * `PARK_AUDIBLE_EMITTERS` is the list minus the sources that make no
       * sound today (the swing squeak has no recording); it grows on its own
       * when one lands. Three or four pushes and three or four distance tests a
       * tick, on a source already capped at `maxVoices: 6`.
       */
      const parkBusy = parkGainAt(phase)
      for (const p of PARK_AUDIBLE_EMITTERS) {
        emitters.push({
          key: p.key,
          sourceId: p.sourceId,
          x: p.x,
          z: p.z,
          gain: clamp(p.baseGain * parkBusy, 0, 1),
        })
      }

      // 5. Live agents, if the scene ever feeds them: real people and NPCs
      //    near the avatar, clustered into knots at their own centroids.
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
        emitters.push({
          key: `crowd:${i}`,
          sourceId: 'crowd_murmur',
          x: c.x / c.n,
          z: c.z / c.n,
          gain: clamp(c.n / CLUSTER_FULL, 0, 1),
        })
      }

      // 6. A cheer rolls outward through the crowd at reaction speed, lifting
      //    every knot it reaches.
      if (s.cheers.length > 0) {
        for (const e of emitters) {
          if (e.sourceId !== 'crowd_murmur') continue
          let lift = 0
          for (const wave of s.cheers) {
            const age = (nowMs - wave.startedMs) / 1000
            if (age > 4) continue
            const front = age * CHEER_SPREAD_SPEED
            const d = Math.hypot(e.x - wave.x, e.z - wave.z)
            lift += wave.strength * smoothstep(front + 8, front - 8, d) * Math.exp(-age / 1.6) * 0.9
          }
          if (lift > 0) {
            // EmitterSpec is readonly to its consumers, but this list is ours
            // and is rebuilt every tick; mutating it beats a second allocation.
            ;(e as { gain?: number }).gain = clamp((e.gain ?? 1) + lift, 0, 1.8)
          }
        }
        s.cheers = s.cheers.filter((w) => (nowMs - w.startedMs) / 1000 < 4)
      }

      // 7. Whatever the scene hands over directly.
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
      /*
       * And whatever published itself. `setMovers` replaces the whole list, so
       * it cannot be shared between modules: the boats carry their own music
       * round the water and are mounted as a flat sibling of this hook's
       * owner, with no prop path up to it. See audio/movers.ts.
       */
      eachMover((m) => {
        emitters.push({
          key: m.key,
          sourceId: m.sourceId,
          x: m.x,
          z: m.z,
          vx: m.vx,
          vz: m.vz,
          gain: m.gain,
        })
      })
      if (s.phase.pappanjiBurning) {
        const at = s.phase.pappanjiAt ?? PLACES.tree
        emitters.push({ key: 'pappanji', sourceId: 'pappanji_fire', x: at.x, z: at.z })
      }

      // The PA is deliberately NOT in this list: it is a live synth graph with
      // its own spatial chain, not a buffer (djMusic.ts).
      engine.setEmitters(emitters)
    }

    /** One clay bell, somewhere in the crown. */
    const chime = (gain: number): void => {
      const angle = Math.random() * Math.PI * 2
      const r = 6 + Math.random() * 14
      engine.playOneShot('rain_tree_chime', {
        x: PLACES.tree.x + Math.cos(angle) * r,
        z: PLACES.tree.z + Math.sin(angle) * r,
        rate: 0.82 + Math.random() * 0.5,
        gain,
      })
    }

    return {
      engine,
      unlock: async () => {
        const ok = await engine.unlock()
        if (ok) {
          // Render up front so the first footstep is not the one that stutters
          // while a quarter-second of noise is synthesised on the audio thread.
          engine.prewarm([
            'bed_open',
            'rain_tree_bells',
            'water_lap',
            'sea_waves',
            'crowd_murmur',
            'rain_tree_chime',
            // Every surface, derived rather than listed: a surface added to
            // `FOOTSTEP_BY_STEP_SURFACE` and forgotten here is the one that renders
            // mid-stride the first time you walk onto it.
            ...new Set(Object.values(FOOTSTEP_BY_STEP_SURFACE)),
            'firework_crack',
          ])
        }
        return ok
      },

      /**
       * THE LISTENER IS THE AVATAR, never the camera.
       *
       * Two callers reach this every frame and they have identical signatures:
       * the scene's listener rig, with the ORBIT CAMERA's position, and the
       * third-person controller, with the AVATAR's. The camera sits four
       * metres behind the shoulder and swings round a standing body, so taking
       * its word for it would swing the whole mix with the view — which
       * spatial.ts calls the single most disorienting bug a 3D world can have,
       * and it is right.
       *
       * So while the controller is alive, the engine is given the controller's
       * published pose (src/player/localPose) whatever either caller passed,
       * and camera calls are dropped. "Alive" is decided from two signals,
       * because a standing avatar publishes the same numbers forever and a
       * moving one publishes at 10 Hz while the camera calls at 60:
       *
       *   - the pose CHANGED recently (walking), or
       *   - the position we were handed is within 10 m of the published pose,
       *     which in third person the camera always is and in orbit it is not.
       *
       * The second test can be fooled if the orbit camera happens to sit on
       * top of where the avatar was left, and that is harmless by
       * construction: being fooled means the two listeners are within ten
       * metres of each other.
       *
       * Position AND heading come from the body, not the lens: that is the
       * contract spatial.ts is built on.
       */
      setListener: (x, z, yaw, vx = 0, vz = 0) => {
        const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now()
        const s = state.current
        const published =
          localPose.x !== 0 || localPose.z !== 0 || localPose.heading !== 0 || localPose.speed !== 0
        if (published) {
          const near = Math.hypot(x - localPose.x, z - localPose.z) <= 10
          if (near || nowMs - s.poseMovedMs < 1500) s.avatarSeenMs = nowMs
        }

        if (nowMs - s.avatarSeenMs < 500) {
          // Doppler needs a velocity and the controller reports a speed, so
          // derive it from the heading rather than differencing positions,
          // which at a 10 Hz report rate is mostly noise.
          s.listener = {
            x: localPose.x,
            z: localPose.z,
            yaw: localPose.heading,
            vx: -Math.sin(localPose.heading) * localPose.speed,
            vz: -Math.cos(localPose.heading) * localPose.speed,
          }
        } else {
          s.listener = { x, z, yaw, vx, vz }
        }
        engine.setListener(s.listener)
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
      useBeatClock: (clock) => music.useClock(clock),
      setAvatarHeight: (metres) => feet.setAvatarHeight(metres),

      pulse: (strength = 1) => {
        // The light theme just changed: the tree answers with a flurry of its
        // clay bells and its canopy swells for a few seconds.
        const s = state.current
        s.bellBoost = clamp(0.35 + 0.45 * strength, 0, 0.9)
        s.bellBoostAtMs = typeof performance !== 'undefined' ? performance.now() : Date.now()
        const count = Math.round(5 + 7 * clamp(strength, 0, 1))
        for (let i = 0; i < count; i++) {
          // Scattered through time as well as through the canopy, or it sounds
          // like one sampler being triggered, which it is.
          const angle = Math.random() * Math.PI * 2
          const r = 6 + Math.random() * 14
          engine.playOneShot('rain_tree_chime', {
            x: PLACES.tree.x + Math.cos(angle) * r,
            z: PLACES.tree.z + Math.sin(angle) * r,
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
        // you hear the cheer coming before it reaches you. SILENT until a real
        // crowd cheer is recorded — the engine returns false and nothing
        // breaks, and the murmur lift above still happens.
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
        // Strikes are spaced by a timer rather than scheduled all at once:
        // twelve pre-scheduled bells would swallow the whole one-shot budget
        // for half a minute, and midnight has fireworks to pay for too.
        const strike = (i: number) => {
          if (i >= strikes) return
          // The placeholder is a small clay bell; pitching it down is the only
          // way it reads as a church bell at all. PLACEHOLDER BEHAVIOUR —
          // delete the rate once a real basilica recording lands.
          engine.playOneShot('church_bells', { x: PLACES.tree.x, z: PLACES.tree.z - 300, rate: 0.4, gain: 1 })
          engine.playOneShot('church_bells', {
            x: PLACES.tree.x + 120,
            z: PLACES.tree.z - 260,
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
        const kind = surface ?? stepSurfaceAt(l.x, l.z)
        engine.playOneShot(FOOTSTEP_BY_STEP_SURFACE[kind], {
          x: l.x,
          z: l.z,
          rate: 0.95 + Math.random() * 0.1,
          gain: 0.8,
        })
      },

      land: (velocity, age) => {
        // The feet's own position rule: where the BODY is, from the published
        // pose, so the arrival is placed on the surface it actually hit rather
        // than on whatever the listener happens to be.
        return feet.land({ velocity, x: localPose.x, z: localPose.z, age }, localPose, stepSurfaceAt)
      },

      setAirborne: (flag) => feet.setAirborne(flag),

      firework: (burst) => fireworks.burst(burst),

      surfaceAt,

      tick: (nowMs) => {
        /*
         * THE BODY'S VERTICAL STATE, drained FIRST and unconditionally.
         *
         * `localPose.impact` is a one-frame mailbox (see localPose.ts) and this
         * is its only consumer, so it has to be cleared whether or not there is
         * an engine to play it on. A landing that happens while the mix is
         * muted — which is every landing until the visitor presses "Turn on
         * sound" — is DROPPED here rather than queued, because the alternative
         * is a thud from twenty minutes ago arriving the instant sound is
         * enabled.
         */
        const impactSpeed = localPose.impact
        if (impactSpeed !== 0) localPose.impact = 0
        feet.setAirborne(localPose.airborne === true)

        if (!engine.running) return
        const s = state.current
        const dt = s.lastTickMs === 0 ? 0 : (nowMs - s.lastTickMs) / 1000
        s.lastTickMs = nowMs

        // Notice the controller publishing. Any change at all means it is
        // mounted and driving; see setListener for what that decides.
        const lp = s.lastPose
        if (
          localPose.x !== lp.x ||
          localPose.z !== lp.z ||
          localPose.heading !== lp.heading ||
          localPose.speed !== lp.speed
        ) {
          lp.x = localPose.x
          lp.z = localPose.z
          lp.heading = localPose.heading
          lp.speed = localPose.speed
          s.poseMovedMs = nowMs
        }

        // The feet run at the FULL frame rate, not the 22 Hz the mix runs at.
        // A plant has to land within a few milliseconds of where the gait put
        // it; quantising footsteps to a 45 ms grid is audible as a limp.
        const inWorld = nowMs - s.avatarSeenMs < 500
        if (inWorld) {
          /*
           * THE ARRIVAL BEFORE THE STRIDE. `land` clears the airborne flag and
           * opens the mute window that stops the gait's own plant sounding
           * under it (see footsteps.ts), so doing it in this order means the
           * landing is heard once whatever the frame order upstream was.
           */
          if (impactSpeed > 0) {
            feet.land(
              { velocity: impactSpeed, x: localPose.x, z: localPose.z },
              localPose,
              stepSurfaceAt,
            )
          }
          if (dt > 0) feet.update(dt, localPose, stepSurfaceAt)
        }

        // A clay bell every few seconds while you are under the tree. In the
        // canopy loop they would be a metronome; as one-shots from random
        // points in the crown they are a tree.
        if (dt > 0) {
          const toTree = Math.hypot(s.listener.x - PLACES.tree.x, s.listener.z - PLACES.tree.z)
          const closeness = smoothstep(SOURCES.rain_tree_chime.far, 10, toTree)
          if (closeness > 0.01) {
            chimeDue -= dt * closeness
            if (chimeDue <= 0) {
              chimeDue = CHIME_INTERVAL * (0.5 + Math.random())
              chime(0.3 + Math.random() * 0.4)
            }
          }
        }

        // The PA. Its own chain, its own scheduler, and it costs nothing at all
        // when you are out of its range.
        if (s.phase.dj) {
          music.update(
            nowMs,
            s.listener,
            s.phase.phase,
            occlusionBetween(s.listener.x, s.listener.z, PLACES.pa.x, PLACES.pa.z),
          )
        } else {
          music.stop()
        }

        // The band stage's live band. Heard only near that stage (15 m full,
        // silent at 75 m) and costs nothing out of range; the occlusion probe
        // only runs when it could be heard at all.
        {
          const l = s.listener
          const near = Math.hypot(l.x - STAGE_BAND_SPEAKER.x, l.z - STAGE_BAND_SPEAKER.z) < SOURCES.band_stage.far
          band.update(nowMs, l, near ? occlusionBetween(l.x, l.z, STAGE_BAND_SPEAKER.x, STAGE_BAND_SPEAKER.z) : 0)
        }
        // The carnival parade's chenda melam: only while a parade is on, silent past 70 m.
        melam.update(nowMs, s.listener)
        // The Columbus ride: full within 14 m, silent past 95 m; nothing scheduled out of range.
        columbus.update(nowMs, s.listener)

        // Same cadence as the engine's own tick; rebuilding the emitter list 60
        // times a second is pure waste when nothing can move a metre between.
        if (nowMs - s.lastBuildMs >= 45) {
          s.lastBuildMs = nowMs
          buildEmitters(nowMs)
        }
        engine.update(nowMs)
      },

      stats: () => engine.stats(),

      debug: () => {
        const l = state.current.listener
        return {
          zone: dominantZone(l.x, l.z),
          surface: stepSurfaceAt(l.x, l.z),
          occlusionToPa: occlusionBetween(l.x, l.z, PLACES.pa.x, PLACES.pa.z),
          distanceToPa: Math.hypot(l.x - PLACES.pa.x, l.z - PLACES.pa.z),
          footsteps: feet.stats(),
          music: music.stats(),
          stageBand: band.stats(),
          engine: engine.stats(),
          ambience: (() => {
            const sea = nearestSea(l.x, l.z)
            const canal = nearestCanal(l.x, l.z)
            return {
              seaDistance: sea.d,
              sea: seaLevel(sea.d),
              canalDistance: canal.d,
              canal: canalLevel(canal.d),
              wind: SOURCES.bed_open.gain * windTrimAt(l.x, l.z),
            }
          })(),
          voices: engine.voiceLevels(),
        }
      },
    }
  }, [engine, later])

  /*
   * THE SKY -> EARS CONNECTION.
   *
   * `api.firework` has existed, correct and complete, since the engine was
   * written, and until now nothing in the project called it: the fireworks were
   * silent for the whole life of the world. The obvious wiring — Scene.tsx
   * handing `audio.firework` down to `<Fireworks>` — is not available, because
   * three agents hold Scene.tsx and the composition and a prop threaded through
   * them does not survive a merge.
   *
   * So it is subscribed HERE instead, in the audio layer itself. That is not a
   * workaround, it is the stronger wiring: there is no prop for a caller to
   * forget and no component that has to remember to pass it. If the audio
   * engine is mounted at all, the sky is being listened to.
   *
   * Nothing is guarded on the mix here. The engine already drops a one-shot
   * when it is not running or is muted (`playOneShot` → `engine.running`), and
   * the world ships MUTED — so until a visitor presses "Turn on sound" this
   * subscription runs, measures, and plays nothing. Re-implementing that check
   * here would be a second copy of the rule, which is how the two drift apart.
   *
   * If this effect is deleted the fireworks go silent again, and
   * `tests/unit/burstWiring.test.ts` fails. That is what it is for.
   */
  useEffect(() => onBurst((burst) => api.firework(burst)), [api])

  /*
   * A console handle on the live mix, for "why can't I hear the DJ" without a
   * pair of ears: `__canaryAudio.debug().music` in the dev console gives the
   * PA's level, cutoff, section and distance; `.engine.stats()` the context.
   */
  useEffect(() => {
    if (typeof window === 'undefined') return
    const w = window as unknown as { __canaryAudio?: SpatialAudioApi }
    w.__canaryAudio = api
    return () => {
      if (w.__canaryAudio === api) delete w.__canaryAudio
    }
  }, [api])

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
