import { createBeatClock, DJ_SEED, type BeatClock } from '../world/veli/dj/beat'
import type { AudioEngine } from './AudioEngine'
import { createRng } from './dsp'
import { PA_AXIS, PLACES, acrossWaterTilt } from './site'
import { SOURCES } from './sources'
import {
  attenuation,
  clamp,
  dbToGain,
  distanceCutoffHz,
  occlusionCutoffHz,
  occlusionDb,
  panFor,
  rampParam,
  relativeDirection,
  smoothstep,
  type ListenerPose,
} from './spatial'

/**
 * THE PA — a procedural dance set, played through one spatial chain.
 *
 * WHY THIS IS SYNTHESISED AND NOT A PLACEHOLDER LOOP. Everything else in this
 * engine that has no recording is silent, deliberately. The PA cannot be,
 * because the PA is what the whole distance-and-occlusion model exists to
 * carry: "loud and bass-heavy on the dance floor, muffled from behind the
 * tree, rolling across the water" is untestable and unhearable without
 * something coming out of the stacks. A music bed also needs a sync licence
 * rather than a field recording, so it is the one source that will be the last
 * to arrive. So the engine makes its own: four on the floor, an offbeat hat, a
 * pentatonic bass and a stab, on the DJ's own beat grid.
 *
 * It is a stand-in for a licensed track, and it should be said out loud that
 * it is: nobody is going to mistake this for a record. What it is NOT is fake
 * content pretending a recording exists — it is a tone generator standing
 * where the PA stands, which is exactly what the spatial model needs.
 *
 * WHY ONE CHAIN AND NOT A VOICE PER NOTE. The pooled emitter path in
 * AudioEngine gives every voice its own filter, gain and panner. A kick, a
 * bass note and a hat are not three sources in the world — they are one PA —
 * so they are summed first and spatialised once. One filter sweep then colours
 * the whole mix the way a real PA heard from across a field is coloured, and
 * the note scheduler never touches the pool's voice budget.
 *
 * NODE BUDGET. Every note is two or three nodes, started and stopped with
 * explicit times, disconnected from its own `onended`. Nothing is created
 * while the PA is inaudible (out of range, slider at zero, muted), so standing
 * on the far side of the world costs nothing at all.
 */

/** Seconds of notes scheduled ahead of the clock. */
const LOOKAHEAD = 0.25
/** Beats of slip before we give up catching the grid up and jump it forward. */
const MAX_SLIP = 8
/** A minor pentatonic, in semitones. Root is A1. */
const SCALE = [0, 3, 5, 7, 10]
const ROOT_HZ = 55

export interface MusicBeat {
  readonly beats: number
  readonly bpm: number
  readonly beatIndex: number
  readonly energy: number
  readonly drop: boolean
  readonly build: boolean
}

export interface MusicStats {
  /** Notes scheduled since the page loaded. */
  readonly notes: number
  /** AudioNodes currently alive inside the PA. */
  readonly nodesLive: number
  /** Linear gain the PA is being heard at, 0 when it is not scheduling. */
  readonly level: number
  /** Low-pass cutoff in Hz: this is the "muffled from behind the tree" number. */
  readonly cutoffHz: number
  readonly bpm: number
}

export interface DjMusic {
  /**
   * Advance the set. `nowMs` is the same `performance.now()` the engine's own
   * tick is given — passed in rather than read here so the PA, the mix and
   * the feet all agree about what time it is, and so a simulated hour can be
   * run against this in a test without an hour passing.
   * `phase` is 0 early in the evening and 1 at the peak. `occlusion` is 0..1
   * from the engine's probe. Cheap when inaudible.
   */
  readonly update: (nowMs: number, listener: ListenerPose, phase: number, occlusion: number) => void
  /**
   * Hand over the DJ rig's own clock so the kick lands on the light flash.
   * Without it the PA runs a private clock of its own: right tempo, right
   * structure, but not the rig's bar line.
   */
  readonly useClock: (clock: BeatClock | null) => void
  readonly stop: () => void
  readonly stats: () => MusicStats
}

function semitone(n: number): number {
  return ROOT_HZ * Math.pow(2, n / 12)
}

export function createDjMusic(engine: AudioEngine): DjMusic {
  const def = SOURCES.dj_stage
  const rng = createRng(DJ_SEED)
  // The bass figure for each of 16 phrases, rolled once so the set is the same
  // night on every reload and in every browser.
  const figures: number[][] = Array.from({ length: 16 }, () =>
    Array.from({ length: 8 }, (_, i) => (i === 0 ? 0 : SCALE[Math.floor(rng() * SCALE.length)] ?? 0)),
  )

  let ctx: AudioContext | null = null
  let input: GainNode | null = null
  let shelf: BiquadFilterNode | null = null
  let lowpass: BiquadFilterNode | null = null
  let level: GainNode | null = null
  let panner: StereoPannerNode | null = null
  let noise: AudioBuffer | null = null

  let ownClock: BeatClock | null = null
  let clock: BeatClock | null = null
  let nextBeat = 0
  let scheduling = false
  let notes = 0
  let nodesLive = 0
  let lastLevel = 0
  let lastCutoff = 18000
  let lastBpm = 0
  /** The caller's clock at the previous update, for advancing our own. */
  let lastMs = 0
  /** Seconds the fallback clock has been running. */
  let ownElapsed = 0

  /** Build the chain the first time the PA is actually audible. */
  function ensureChain(): boolean {
    if (input) return true
    const c = engine.context
    const bus = engine.busNode('music')
    if (!c || !bus) return false
    ctx = c

    const sum = c.createGain()
    sum.gain.value = 1

    // Close up, a stack like this is felt as much as heard. The shelf is
    // driven by distance, not fixed: on the floor it is +9 dB, across the
    // ground it is flat, which is most of why walking in feels like arriving.
    const sh = c.createBiquadFilter()
    sh.type = 'lowshelf'
    sh.frequency.value = 110
    sh.gain.value = 0

    const lp = c.createBiquadFilter()
    lp.type = 'lowpass'
    lp.Q.value = 0.7071
    lp.frequency.value = 18000

    const lv = c.createGain()
    lv.gain.value = 0

    const pan = c.createStereoPanner()

    sum.connect(sh)
    sh.connect(lp)
    lp.connect(lv)
    lv.connect(pan)
    pan.connect(bus)

    input = sum
    shelf = sh
    lowpass = lp
    level = lv
    panner = pan

    // One second of white noise, shared by every hat and clap for the life of
    // the page: a fresh noise buffer per hit is a megabyte a minute of garbage.
    const n = c.createBuffer(1, Math.floor(c.sampleRate), c.sampleRate)
    const data = n.getChannelData(0)
    const nrng = createRng(0x9a75)
    for (let i = 0; i < data.length; i++) data[i] = nrng() * 2 - 1
    noise = n
    return true
  }

  /** A pitched note: two nodes, self-disposing. */
  function tone(
    when: number,
    duration: number,
    hz: number,
    type: OscillatorType,
    peak: number,
    attack: number,
    endHz?: number,
  ): void {
    const c = ctx
    const dest = input
    if (!c || !dest || !(peak > 0)) return
    const osc = c.createOscillator()
    osc.type = type
    osc.frequency.setValueAtTime(hz, when)
    if (endHz !== undefined && endHz > 0) {
      osc.frequency.exponentialRampToValueAtTime(endHz, when + duration * 0.85)
    }
    const g = c.createGain()
    g.gain.setValueAtTime(0.0001, when)
    g.gain.linearRampToValueAtTime(peak, when + attack)
    g.gain.exponentialRampToValueAtTime(0.0001, when + duration)
    osc.connect(g)
    g.connect(dest)
    osc.start(when)
    osc.stop(when + duration + 0.02)
    nodesLive += 2
    notes++
    osc.onended = () => {
      nodesLive -= 2
      try {
        osc.disconnect()
        g.disconnect()
      } catch {
        /* already torn down */
      }
    }
  }

  /** A noise hit — hats, claps, risers. Three nodes, self-disposing. */
  function hit(
    when: number,
    duration: number,
    hz: number,
    peak: number,
    kind: 'highpass' | 'bandpass',
    sweepTo?: number,
  ): void {
    const c = ctx
    const dest = input
    const buffer = noise
    if (!c || !dest || !buffer || !(peak > 0)) return
    const src = c.createBufferSource()
    src.buffer = buffer
    // A random window into the shared noise, or every hat is the same hat.
    const offset = Math.random() * Math.max(0, buffer.duration - duration - 0.05)
    const filter = c.createBiquadFilter()
    filter.type = kind
    filter.frequency.setValueAtTime(hz, when)
    if (sweepTo !== undefined) filter.frequency.exponentialRampToValueAtTime(sweepTo, when + duration)
    filter.Q.value = kind === 'bandpass' ? 1.2 : 0.7071
    const g = c.createGain()
    g.gain.setValueAtTime(0.0001, when)
    g.gain.linearRampToValueAtTime(peak, when + 0.002)
    g.gain.exponentialRampToValueAtTime(0.0001, when + duration)
    src.connect(filter)
    filter.connect(g)
    g.connect(dest)
    src.start(when, offset, duration + 0.05)
    nodesLive += 3
    notes++
    src.onended = () => {
      nodesLive -= 3
      try {
        src.disconnect()
        filter.disconnect()
        g.disconnect()
      } catch {
        /* already torn down */
      }
    }
  }

  /**
   * Everything that happens on one beat of the grid. `beat` is the absolute
   * beat index, so the bar and the phrase are arithmetic rather than state.
   */
  function scheduleBeat(beat: number, when: number, secondsPerBeat: number, state: MusicBeat): void {
    const inBar = ((beat % 4) + 4) % 4
    const phrase = Math.floor(beat / 32)
    const beatsIntoPhrase = ((beat % 32) + 32) % 32
    const energy = clamp(state.energy, 0, 1)
    const eighth = secondsPerBeat / 2

    // A build empties the floor out: the kick leaves and the riser takes over.
    const kickOn = !(state.build && beatsIntoPhrase >= 30)
    const hard = state.drop ? 1 : 0.72

    // 1. The kick. Pitch-dropping sine plus a click, which is all a dance kick
    //    is; the length shortens as the set gets harder.
    if (kickOn) {
      tone(when, 0.12 + 0.22 * (1 - energy), 110, 'sine', 0.95 * hard, 0.002, 44)
      hit(when, 0.012, 2600, 0.12 * hard, 'highpass')
    }

    // 2. Bass, on the eighths, from this phrase's figure. Rests where the
    //    figure repeats a note, or it is a drone rather than a line.
    const figure = figures[phrase % figures.length] ?? SCALE
    for (let e = 0; e < 2; e++) {
      const slot = inBar * 2 + e
      const note = figure[slot % figure.length] ?? 0
      if (e === 1 && note === (figure[slot - 1] ?? -1)) continue
      tone(
        when + e * eighth,
        eighth * 0.85,
        semitone(note),
        'sawtooth',
        (0.2 + 0.18 * energy) * hard,
        0.006,
      )
    }

    // 3. Offbeat hat, which is the whole reason a four-to-the-floor groove
    //    moves. Open on the last offbeat of the bar.
    const open = inBar === 3
    hit(when + eighth, open ? 0.16 : 0.035, 8200, (0.1 + 0.08 * energy) * hard, 'highpass')

    // 4. Clap on 2 and 4 — three bursts a few milliseconds apart, because a
    //    single burst sounds like a hand and a crowd clap does not.
    if (inBar === 1 || inBar === 3) {
      for (let i = 0; i < 3; i++) {
        hit(when + i * 0.009, 0.09 - i * 0.02, 1500, (0.16 - i * 0.04) * hard, 'bandpass')
      }
    }

    // 5. A stab, on the downbeat of every other bar once the set has lifted.
    if (inBar === 0 && energy > 0.3 && Math.floor(beat / 4) % 2 === 1) {
      const third = SCALE[1] ?? 3
      const fifth = SCALE[3] ?? 7
      for (const n of [12, 12 + third, 12 + fifth]) {
        tone(when, secondsPerBeat * 0.45, semitone(n) * 2, 'sawtooth', 0.075 * energy * hard, 0.004)
      }
    }

    // 6. The build: one long noise riser over the last two bars, scheduled
    //    once at its start rather than as a note per beat.
    if (state.build && beatsIntoPhrase === 24) {
      hit(when, secondsPerBeat * 8, 400, 0.14 + 0.1 * energy, 'bandpass', 9000)
    }
  }

  function silence(): void {
    if (!ctx || !level) return
    rampParam(level.gain, 0, ctx.currentTime, 0.12)
    scheduling = false
    lastLevel = 0
  }

  return {
    useClock(next) {
      clock = next
      // The grid changes under us: resync on the next audible frame.
      scheduling = false
    },

    update(nowMs, listener, phase, occlusion) {
      const dt = lastMs === 0 ? 0 : clamp((nowMs - lastMs) / 1000, 0, 0.1)
      lastMs = nowMs

      if (!engine.running) {
        scheduling = false
        return
      }

      // --- is the PA audible from here at all? -----------------------------
      const pa = PLACES.pa
      const rel = relativeDirection(listener, pa.x, pa.z)
      const reach = attenuation(rel.dist, def.near, def.far)

      // Directivity. A pair of stacks throws forward: on the floor you get the
      // whole spectrum, behind the rig you get the cabinet and the ground.
      // Modelled off the one axis the setup has, rather than a cone node.
      const toListener =
        rel.dist < 1e-3
          ? 1
          : ((listener.x - pa.x) * PA_AXIS[0] + (listener.z - pa.z) * PA_AXIS[1]) / rel.dist
      const facing = 0.5 + 0.5 * toListener // 1 in front, 0 behind
      const directGain = 0.42 + 0.58 * facing
      const directTone = 0.3 + 0.7 * facing

      /*
       * THE WATER BETWEEN YOU AND THE STAGE.
       *
       * The setup is on Party Side now and the whole of Tree Side listens to
       * it across the canal. `acrossWaterTilt` is the brief's "faintly across
       * the canal, bass only" as geometry — see the long note on it in site.ts
       * for why it is its own term and not folded into occlusion, and for the
       * admission that it is a mix decision rather than a physical law.
       *
       * Computed BEFORE the audibility gate, because it can take 10 dB off and
       * that is the difference between scheduling fourteen notes a second for
       * a listener who can barely hear them and not.
       */
      const water = acrossWaterTilt(listener.x, listener.z, pa.x, pa.z)

      const gain =
        reach *
        def.gain *
        directGain *
        dbToGain(water.db) *
        (0.55 + 0.45 * clamp(phase, 0, 1))
      // The slider is part of "audible". Scheduling fourteen notes a second
      // into a bus whose gain is zero is pure waste, and a visitor who has
      // muted the music has said as plainly as they can that they do not want
      // the PA computed at all.
      const mix = engine.getMix()
      const audible = gain > 0.0008 && !mix.muted && mix.music > 0.0005

      if (!audible) {
        if (scheduling) silence()
        return
      }
      if (!ensureChain() || !ctx || !level || !lowpass || !shelf || !panner) return

      // --- the grid ---------------------------------------------------------
      let beat: MusicBeat
      if (clock) {
        beat = clock.state
      } else {
        // No rig clock wired: run our own so the PA still plays. Same tempo
        // curve and same seed as the rig's, but its own bar line.
        if (!ownClock) ownClock = createBeatClock(DJ_SEED)
        ownElapsed += dt
        beat = ownClock.advance(ownElapsed, phase)
      }
      const bpm = beat.bpm > 1 ? beat.bpm : 120
      const secondsPerBeat = 60 / bpm
      lastBpm = bpm

      // --- the spatial chain ------------------------------------------------
      const now = ctx.currentTime
      const occluded = clamp(occlusion, 0, 1)
      const wet = gain * dbToGain(occlusionDb(occluded))
      const open = distanceCutoffHz(rel.dist, def.far, {
        bassOnlyBeyond: def.bassOnlyBeyond,
        bassHz: def.bassHz,
        forward: rel.forward,
      })
      const cutoff = clamp(
        // `Math.min`, so the water can only ever DARKEN what distance,
        // directivity and occlusion already settled on. Taking the smaller of
        // the two rather than multiplying keeps a source that is already at
        // its 150 Hz bass floor from being pulled anywhere at all.
        Math.min(occlusionCutoffHz(occluded, open) * directTone, water.cutoffHz),
        60,
        20000,
      )
      // Bass lift as you walk in: +9 dB at the barricade, nothing past 70 m.
      const shelfDb = 9 * smoothstep(70, def.near, rel.dist)

      rampParam(level.gain, wet, now, 0.12)
      rampParam(lowpass.frequency, cutoff, now, 0.12)
      rampParam(shelf.gain, shelfDb, now, 0.2)
      rampParam(panner.pan, panFor(listener, pa.x, pa.z, def.near), now, 0.1)
      lastLevel = wet
      lastCutoff = cutoff

      // --- the sequencer ----------------------------------------------------
      if (!scheduling) {
        // Starting (or restarting after being out of range): join the set
        // already in progress at the next whole beat, never from beat 0.
        nextBeat = Math.ceil(beat.beats)
        scheduling = true
      }
      // A backgrounded tab, a long GC or a teleport: do not try to play the
      // bars we missed, just rejoin.
      if (nextBeat < beat.beats - MAX_SLIP) nextBeat = Math.ceil(beat.beats)

      const horizon = now + LOOKAHEAD
      let guard = 0
      while (guard++ < 32) {
        const when = now + (nextBeat - beat.beats) * secondsPerBeat
        if (when > horizon) break
        scheduleBeat(nextBeat, Math.max(when, now + 0.005), secondsPerBeat, beat)
        nextBeat++
      }
    },

    stop: silence,

    stats: () => ({
      notes,
      nodesLive,
      level: lastLevel,
      cutoffHz: lastCutoff,
      bpm: lastBpm,
    }),
  }
}
