/**
 * One musical clock for the whole event stage.
 *
 * The lights, the LED wall, the speaker cones and every performer's limbs have
 * to land on the same beat or the stage reads as five unrelated animations
 * playing near each other. Rather than each component deriving its own phase
 * from `clock.elapsedTime` (which drifts the moment the tempo changes), they
 * all read this single integrated transport.
 *
 * WHY a module singleton rather than React context: the readers are a mix of
 * React components and imperative three.js rigs built outside the render tree
 * (`stageLights.ts`, `ledWall.ts`). A plain module keeps both sides on the same
 * object with no provider plumbing and no per-frame allocation.
 *
 * WHY `advanceBeatClock` is idempotent per frame: subscriber order in
 * `useFrame` is not something a component should have to reason about. Every
 * reader calls `advanceBeatClock(elapsed, bpm, energy)` at the top of its own
 * frame callback; the first call of a given frame does the integration and the
 * rest are no-ops that see identical state — including the one-frame
 * `downbeat` / `beatHit` latches.
 */

export type BeatState = {
  /** Seconds of transport time elapsed (clamped against tab-switch jumps). */
  time: number
  /** Tempo actually in use this frame, after ramping toward the target. */
  bpm: number
  beatsPerBar: number
  /** Total beats since the transport started, fractional and monotonic. */
  beat: number
  /** Bar index since the transport started. */
  bar: number
  /** Which beat of the bar we are on, 0-based (0 = downbeat). */
  beatInBar: number
  /** 0 → 1 across the current beat. */
  beatPhase: number
  /** 0 → 1 across the current bar. */
  barPhase: number
  /** 0 → 1 across the current four-bar phrase, which is how DJ sets build. */
  phrasePhase: number
  /** True only on the frame a new beat started. */
  beatHit: boolean
  /** True only on the frame a new bar started. */
  downbeat: boolean
  /** True only on the frame a new four-bar phrase started. */
  phraseStart: boolean
  /** 1 at the beat, decaying to ~0 before the next one. Drives bounce/flash. */
  pulse: number
  /** Same envelope but keyed to the downbeat — longer, heavier. */
  barPulse: number
  /** 0 = quiet background music, 1 = midnight peak. Set by the programme. */
  energy: number
}

const BEATS_PER_BAR = 4
const BARS_PER_PHRASE = 4

/**
 * Tempo is ramped rather than snapped. A hard BPM change would be correct
 * musically (a DJ cuts between tracks) but it makes every synced animation
 * stutter on the frame it happens, so we glide over ~1.5 s.
 */
const BPM_RAMP_PER_SECOND = 14

/** Longest delta we will integrate. Protects the phase from backgrounded tabs. */
const MAX_DELTA = 0.1

const state: BeatState = {
  time: 0,
  bpm: 96,
  beatsPerBar: BEATS_PER_BAR,
  beat: 0,
  bar: 0,
  beatInBar: 0,
  beatPhase: 0,
  barPhase: 0,
  phrasePhase: 0,
  beatHit: false,
  downbeat: false,
  phraseStart: false,
  pulse: 0,
  barPulse: 0,
  energy: 0,
}

/** Elapsed time the transport was last integrated to, for the idempotence check. */
let lastElapsed = -1

/**
 * Advance the transport to `elapsed`. Safe to call many times per frame with
 * the same `elapsed`; only the first call does work.
 *
 * @param elapsed  absolute seconds, normally `state.clock.elapsedTime`
 * @param bpm      target tempo; the clock ramps toward it
 * @param energy   0..1 programme energy, passed through for readers
 */
export function advanceBeatClock(elapsed: number, bpm: number, energy: number): BeatState {
  if (elapsed === lastElapsed) return state

  const delta = lastElapsed < 0 ? 0 : Math.min(Math.max(elapsed - lastElapsed, 0), MAX_DELTA)
  lastElapsed = elapsed

  // Glide the tempo so synced motion never jumps on a track change.
  const maxStep = BPM_RAMP_PER_SECOND * delta
  const bpmError = bpm - state.bpm
  state.bpm += Math.abs(bpmError) <= maxStep ? bpmError : Math.sign(bpmError) * maxStep
  state.energy = energy

  state.time += delta
  const previousBeat = state.beat
  state.beat += (state.bpm / 60) * delta

  const beatIndex = Math.floor(state.beat)
  state.beatHit = beatIndex !== Math.floor(previousBeat)
  state.beatPhase = state.beat - beatIndex
  state.beatInBar = ((beatIndex % BEATS_PER_BAR) + BEATS_PER_BAR) % BEATS_PER_BAR

  const barFloat = state.beat / BEATS_PER_BAR
  state.bar = Math.floor(barFloat)
  state.barPhase = barFloat - state.bar
  state.downbeat = state.beatHit && state.beatInBar === 0

  const phraseFloat = barFloat / BARS_PER_PHRASE
  state.phrasePhase = phraseFloat - Math.floor(phraseFloat)
  state.phraseStart = state.downbeat && state.bar % BARS_PER_PHRASE === 0

  // Percussive envelopes: fast attack at the hit, exponential tail.
  state.pulse = Math.exp(-state.beatPhase * 5.2)
  state.barPulse = Math.exp(-state.barPhase * 3.4)

  return state
}

/** Read the transport without advancing it. */
/**
 * Pull the transport's beat toward `targetBeat` (2026-12-25), so the band's
 * strikes land on the band stage's audible music (audio/stageBand.ts runs on
 * the world clock; this clock runs on frame time). Only the PHASE within a
 * four-bar phrase is matched: the difference is wrapped to the nearest phrase,
 * nudged gently when small and snapped when large. The derived fields catch
 * up on the next `advanceBeatClock`.
 */
export function alignBeatClock(targetBeat: number, rate = 0.08): void {
  const phrase = BEATS_PER_BAR * BARS_PER_PHRASE
  let diff = (targetBeat - state.beat) % phrase
  if (diff >= phrase / 2) diff -= phrase
  if (diff < -phrase / 2) diff += phrase
  state.beat += Math.abs(diff) > 0.5 ? diff : diff * rate
}

export function readBeatClock(): BeatState {
  return state
}

/**
 * Phase of an arbitrary subdivision, 0 → 1, with 0 exactly on the hit.
 * `division` is hits per beat: 1 = quarters, 2 = eighths, 4 = sixteenths,
 * 0.5 = half notes. Used by the drummer's limbs and the strobe rate.
 */
export function subdivisionPhase(beat: number, division: number): number {
  const v = beat * division
  return v - Math.floor(v)
}

/** Which hit of the bar a subdivision is on, 0-based. */
export function subdivisionIndex(beat: number, division: number): number {
  return Math.floor(beat * division)
}

/**
 * A percussive strike envelope: 0 at rest, 1 at the moment of impact.
 * The limb pulls back slowly and comes down fast, which is what reads as a
 * drum hit rather than a sine wave.
 */
export function strikeEnvelope(phase: number): number {
  // phase 0 = just struck. Lift away over the first 65%, swing down over the rest.
  if (phase < 0.65) return 1 - Math.sin((phase / 0.65) * Math.PI * 0.5)
  const fall = (phase - 0.65) / 0.35
  return fall * fall
}

/** Accent weight for a beat of the bar — 1 and 3 are heavy in 4/4. */
export function beatAccent(beatInBar: number): number {
  if (beatInBar === 0) return 1
  if (beatInBar === 2) return 0.65
  return 0.4
}
