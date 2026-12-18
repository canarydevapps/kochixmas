import { useMemo } from 'react'
import { createRng } from '../../layout'
import { safeFlashesPerBeat } from '../../flashSafety'

/**
 * The local BPM clock for the Veli Ground DJ setup.
 *
 * WHY this exists: the par cans, the moving beams, the strobes, the DJ's head
 * and (via `danceZone`) the crowd all have to land on the SAME beat. If each of
 * them derived its own pulse from `clock.elapsedTime` with its own sine, they
 * would drift apart within seconds and the whole corner would read as
 * decoration rather than as a performance. One clock, sampled by everybody.
 *
 * WHY the state object is mutable: this is read every frame by every fixture
 * and by the DJ. Returning a fresh object per frame would allocate ~60 objects
 * a second per consumer — exactly the churn that causes GC hitches on the
 * mid-range Android phones this scene has to hold 30 fps on.
 */

/**
 * The seed the whole Veli corner is built from: the drop pattern, the gel
 * order, the DJ's own fidgets and the rig geometry. Exported because the crowd
 * layer needs the same one to fall back to, and because a magic 7701 copied
 * into three modules is how two of them end up on different nights.
 */
export const DJ_SEED = 7701

/** Four beats to the bar, eight bars to a phrase — standard dance-floor grid. */
export const BEATS_PER_BAR = 4
export const BARS_PER_PHRASE = 8
const BEATS_PER_PHRASE = BEATS_PER_BAR * BARS_PER_PHRASE

/**
 * Tempo range. A neighbourhood set opens on slow filler tracks while people are
 * still arriving and climbs into the 130s once the floor is full, so the tempo
 * itself is a clue about how late it is.
 */
export const BPM_EARLY = 96
export const BPM_PEAK = 132

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)
const smoothstep01 = (v: number): number => {
  const t = clamp01(v)
  return t * t * (3 - 2 * t)
}

/** Tempo for a given point in the evening. `phase` is 0 early, 1 at the peak. */
export function bpmForPhase(phase: number): number {
  // Eased rather than linear: the tempo mostly moves once the floor fills,
  // which in practice is the middle of the evening, not the edges.
  return BPM_EARLY + (BPM_PEAK - BPM_EARLY) * smoothstep01(phase)
}

export type BeatState = {
  /** Beats elapsed since the set started, fractional. The master value. */
  beats: number
  /** Tempo currently being played, in BPM. */
  bpm: number
  /** 0..1 through the current beat. */
  beatPhase: number
  /** 0..1 through the current bar of four. */
  barPhase: number
  /** 0..1 through the current eight-bar phrase. */
  phrasePhase: number
  /** Whole beats since the set started. */
  beatIndex: number
  /** 0..3 — which beat of the bar we are on. */
  beatInBar: number
  /** Whole eight-bar phrases since the set started. */
  phraseIndex: number
  /** True on the single frame a beat starts. */
  onBeat: boolean
  /** True on the single frame a bar starts. */
  onDownbeat: boolean
  /** True on the single frame an eight-bar phrase starts. */
  onPhrase: boolean
  /** 1 at the kick, decaying to 0 before the next one. Drives par-can punch. */
  punch: number
  /** Like `punch`, but only on the downbeat and slower to decay. */
  accent: number
  /** 0..1 — how hard the set is going: evening progress plus phrase build. */
  energy: number
  /** True while this phrase is a drop: strobes and blinders are allowed. */
  drop: boolean
  /** True in the last two bars before a drop — the snare roll / filter sweep. */
  build: boolean
  /** Square wave for strobes. Always false unless `drop` or `build`. */
  strobe: boolean
}

export type BeatClock = {
  /** Live state. Treat as read-only; it is mutated in place every frame. */
  readonly state: BeatState
  /**
   * Bring the clock up to `elapsedTime` (seconds, from `state.clock`).
   *
   * WHY absolute time and not a delta: every consumer calls this at the top of
   * its own `useFrame`, and R3F gives no ordering guarantee between a parent
   * and its children at the same priority. Keying off absolute time makes the
   * call idempotent inside one frame — the first caller does the work, the rest
   * get the same answer — so nobody reads a half-updated or double-advanced
   * beat. Using `useFrame` priorities instead would hand us the render loop,
   * which we do not want.
   */
  advance(elapsedTime: number, phase: number): BeatState
}

/**
 * Which eight-bar phrases are drops, decided once for the whole night.
 *
 * WHY precomputed from the seed rather than rolled live: a visitor who reloads
 * must get the same night, and a `Math.random()` inside the frame loop would
 * also make the lights and the DJ disagree about whether a drop is happening.
 */
const DROP_PATTERN_LENGTH = 64

export function createBeatClock(seed: number): BeatClock {
  const rng = createRng(seed)
  const dropRolls = Array.from({ length: DROP_PATTERN_LENGTH }, () => rng())

  const state: BeatState = {
    beats: 0,
    bpm: BPM_EARLY,
    beatPhase: 0,
    barPhase: 0,
    phrasePhase: 0,
    beatIndex: 0,
    beatInBar: 0,
    phraseIndex: 0,
    onBeat: false,
    onDownbeat: false,
    onPhrase: false,
    punch: 0,
    accent: 0,
    energy: 0,
    drop: false,
    build: false,
    strobe: false,
  }

  let lastElapsed = -1
  let beats = 0

  const isDropPhrase = (phraseIndex: number, energy: number): boolean => {
    if (phraseIndex < 0) return false
    // Early in the evening almost nothing is a drop; late on, roughly one
    // phrase in three.
    const threshold = 0.1 + 0.42 * energy
    if (dropRolls[phraseIndex % DROP_PATTERN_LENGTH] >= threshold) return false
    // A drop is always followed by a breakdown: without this the late-evening
    // threshold chains drops together and the lights never come off full, which
    // is the one thing that stops a drop reading as a drop.
    if (phraseIndex === 0) return true
    return dropRolls[(phraseIndex - 1) % DROP_PATTERN_LENGTH] >= threshold
  }

  return {
    state,
    advance(elapsedTime: number, phase: number): BeatState {
      if (elapsedTime === lastElapsed) return state

      // First frame: start the grid where we are, do not integrate from zero.
      const rawDelta = lastElapsed < 0 ? 0 : elapsedTime - lastElapsed
      lastElapsed = elapsedTime

      // Clamp so a backgrounded tab does not fast-forward two hundred beats and
      // fire a burst of downbeats on the frame it comes back.
      const delta = rawDelta > 0.05 ? 0.05 : rawDelta < 0 ? 0 : rawDelta

      const bpm = bpmForPhase(phase)
      const previousBeatIndex = Math.floor(beats)
      beats += (delta * bpm) / 60

      const beatIndex = Math.floor(beats)
      const beatPhase = beats - beatIndex
      const beatInBar = ((beatIndex % BEATS_PER_BAR) + BEATS_PER_BAR) % BEATS_PER_BAR
      const phraseIndex = Math.floor(beats / BEATS_PER_PHRASE)
      const beatsIntoPhrase = beats - phraseIndex * BEATS_PER_PHRASE

      const onBeat = beatIndex !== previousBeatIndex

      // Evening progress is most of the energy; the phrase adds the rest, so a
      // quiet 21:00 phrase still breathes and a 23:00 one is relentless.
      const energy = clamp01(0.12 + 0.88 * smoothstep01(phase))

      const drop = isDropPhrase(phraseIndex, energy)
      // The two bars before a drop are the build. Look ahead one phrase.
      const build =
        !drop &&
        beatsIntoPhrase >= BEATS_PER_PHRASE - 2 * BEATS_PER_BAR &&
        isDropPhrase(phraseIndex + 1, energy)

      state.beats = beats
      state.bpm = bpm
      state.beatPhase = beatPhase
      state.barPhase = (beatInBar + beatPhase) / BEATS_PER_BAR
      state.phrasePhase = beatsIntoPhrase / BEATS_PER_PHRASE
      state.beatIndex = beatIndex
      state.beatInBar = beatInBar
      state.phraseIndex = phraseIndex
      state.onBeat = onBeat
      state.onDownbeat = onBeat && beatInBar === 0
      state.onPhrase = onBeat && beatIndex % BEATS_PER_PHRASE === 0
      state.energy = energy
      state.drop = drop
      state.build = build

      // Fast attack, cubic decay — a kick envelope, not a sine. Cubing keeps the
      // fixture dark for most of the beat, which is what makes the punch read.
      const fall = 1 - beatPhase
      state.punch = fall * fall * fall
      // Downbeat accent decays across the whole bar, so bars have shape.
      const barFall = 1 - state.barPhase
      state.accent = beatInBar === 0 ? barFall * barFall : 0

      // A drop asks for two flashes a beat and a build for four, but never more
      // than three a second (WCAG 2.3.1, see flashSafety) and none with reduced
      // motion. `strobeRate` counts on+off halves, so two per flash.
      const flashesPerBeat = drop || build ? safeFlashesPerBeat(build ? 4 : 2, bpm) : 0
      const strobeRate = flashesPerBeat * 2
      state.strobe = strobeRate > 0 && Math.floor(beats * strobeRate) % 2 === 0

      return state
    },
  }
}

/* --------------------------------------------------------- react door --- */

/**
 * One beat clock for the whole evening, memoised for the lifetime of the
 * component that calls it.
 *
 * WHY this exists: the rig, the DJ and the DANCERS all have to be on the same
 * grid, and the dancers are rendered by `world/crowd`, which is a sibling of
 * this module rather than a child of it. Before this the clock was created
 * privately inside `VeliDj`, so the only thing the crowd could do was run a
 * second clock on the same seed — identical in shape but a few frames adrift,
 * because the two started integrating on different frames. The scene can now
 * own the clock and hand the same object to both:
 *
 * ```tsx
 * const beat = useDjBeatClock()
 * <VeliDj night={night} phase={phase} clock={beat} />
 * <Crowd night={night} phase={phase} beat={beat} />
 * ```
 *
 * Both sides call `advance` at the top of their own frame callback; the first
 * one each frame does the integration and the rest read the same answer, so
 * subscriber order never matters. Omit `clock` on `VeliDj` and it still makes
 * its own, which is what keeps the component usable on its own.
 */
export function useDjBeatClock(seed: number = DJ_SEED): BeatClock {
  return useMemo(() => createBeatClock(seed), [seed])
}
