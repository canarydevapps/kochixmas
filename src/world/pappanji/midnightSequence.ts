/**
 * midnightSequence.ts — the one timeline the whole world turns around.
 *
 * ## Server time only
 *
 * NOTHING in this file reads `Date.now()`, and nothing should. A countdown on
 * the device clock is a countdown that is wrong: phones are routinely tens of
 * seconds out, and a shared world where one visitor's Pappanji lights fifteen
 * seconds before everyone else's is broken in the most visible way possible.
 *
 * So `secondsToMidnight` arrives as a PROP, computed upstream from the server
 * clock (the usual shape being `(serverNowMs - EVENT.target) / 1000` negated,
 * where `serverNowMs` is the device clock plus a measured server offset). This
 * module turns that one number into every flag, beat and intensity the rest of
 * the world needs. If you are tempted to add a `new Date()` here, add a prop.
 *
 * ## Replay
 *
 * The brief wants the whole midnight moment replayed at the top of every hour,
 * so latecomers still get one. `sequenceSeconds()` folds real time onto that
 * repeat, and every state function below is a pure function of the folded
 * value — so a replay is not a special case, it is the same arithmetic with a
 * different input.
 *
 * ## Subscribing
 *
 * Audio, UI and the crowd must not import each other, and they mount in any
 * order. They subscribe to `midnightBus` instead:
 *
 *   import { midnightBus } from './world/pappanji'
 *
 *   useEffect(() => midnightBus.on('beat', ({ count }) => playCountBeep(count)), [])
 *   useEffect(() => midnightBus.on('phase', ({ phase }) => { ... }), [])
 *
 * `on()` returns an unsubscribe function, which is also a valid effect cleanup.
 * `'phase'` replays its last value to a late subscriber immediately; the
 * one-shot events ('beat', 'ignite', 'cheer', 'bells', 'replay') do not, because
 * firing a stale "ignite" at a component that mounted two minutes later would
 * be a lie.
 */

import { useEffect, useRef, useState } from 'react'
import { SMOULDER_END, burnStateAt, type BurnState } from './burn'
import { REHEARSAL } from './rehearsal'

/** Seconds before the moment that the big countdown appears. */
export const COUNTDOWN_LEAD = 60
/** Seconds before the moment that the music drops and the crowd counts aloud. */
export const FINAL_TEN = 10
/** How long the new-year greeting hangs in the sky, in seconds after T-0. */
export const GREETING_DURATION = 50
/** Church bells, in seconds after T-0. */
export const BELLS_DURATION = 42
/** How long voice range stays widened after T-0 (the brief asks for 2 minutes). */
export const WIDE_VOICE_DURATION = 120
/** Normal proximity-voice radius in metres. */
export const VOICE_RADIUS_NORMAL = 5
/** Widened proximity-voice radius in metres, for the two minutes after midnight. */
export const VOICE_RADIUS_WIDE = 20
/** The firework show runs for ten minutes over the ground and the beach. */
export const SHOW_DURATION = 600

/**
 * Seconds before the moment that the crowd turns to face the stage. The brief
 * asks for a sequence rather than an event, and this is where it starts: not
 * with a bang, but with four hundred people all turning the same way.
 */
export const TURN_LEAD = 60
/**
 * Seconds before the moment that attention moves from the stage to the effigy.
 * Twelve, not ten: people look at the thing they are about to watch burn
 * slightly before the number they are shouting runs out.
 */
export const EFFIGY_LEAD = 12
/**
 * Seconds before the moment the sky goes completely quiet. The shells for the
 * wall at T-0 are already climbing through this silence, unlit, which is the
 * best possible tell that something is coming.
 */
export const SKY_SILENCE = 25

/** The sequence is over once the smoke has cleared and the show has finished. */
export const SEQUENCE_END = Math.max(SMOULDER_END, SHOW_DURATION)

/**
 * The value `sequenceSeconds` returns when nothing is happening. Far enough in
 * the past that every state function below reports its resting value, but a
 * real finite number — `-Infinity` would turn the first `0 *` in a shader
 * uniform into NaN and quietly blank the fire.
 */
export const IDLE_T = -1e6

/** Greeting text. Malayalam first — this is Kochi. */
export const GREETING_MALAYALAM = 'പുതുവത്സരാശംസകൾ 2027'
export const GREETING_ENGLISH = 'Happy New Year 2027'

export type MidnightPhase =
  /** Nothing scheduled. Pappanji standing, ordinary festival night. */
  | 'idle'
  /** T-60 to T-10. The big countdown is up. */
  | 'countdown'
  /** T-10 to T-0. Music drops, the crowd counts aloud. */
  | 'final-ten'
  /** T-0 to T+50. Ignition, bells, greeting, everyone cheering. */
  | 'celebration'
  /** T+50 to T+600. The long firework show while the Pappanji burns down. */
  | 'show'
  /** T+600 onward. Embers and smoke; the world settles. */
  | 'afterglow'

/**
 * What the crowd should be looking at. The crowd simulation owns the bodies;
 * this says where the heads go, so a thousand avatars turn together without the
 * crowd module needing to know anything about the sequence.
 *
 * | value    | meaning                                                      |
 * | -------- | ------------------------------------------------------------ |
 * | `free`   | ordinary festival night. Look wherever you like.              |
 * | `stage`  | the countdown is on the LED wall. Turn and face it.           |
 * | `effigy` | the Pappanji. The last ten seconds, the ignition, the fold.   |
 * | `sky`    | the fireworks. Heads up.                                      |
 */
export type Attention = 'free' | 'stage' | 'effigy' | 'sky'

export type MidnightState = {
  /**
   * Seconds relative to the moment, already folded onto the hourly replay.
   * Negative before, positive after. `IDLE_T` when nothing is scheduled.
   */
  t: number
  phase: MidnightPhase
  /** True from T-60 to T-0. The stage LED wall and the UI show the number. */
  countdownActive: boolean
  /**
   * Whole seconds left, 60 down to 1, while `countdownActive`. 0 otherwise.
   * Integer on purpose: this is the figure that gets rendered 12 m tall.
   */
  countdownSeconds: number
  /** 0..1 within the current second — for the digit's pop/scale animation. */
  countdownPulse: number
  /** True from T-10 to T-0. Music drops to just the crowd counting. */
  finalTen: boolean
  /** True at the instant the music should cut, so audio can duck on the edge. */
  musicDrop: boolean
  /** Sky greeting is up; render both `GREETING_MALAYALAM` and `GREETING_ENGLISH`. */
  greetingVisible: boolean
  /** 0..1 fade for the greeting, so it does not pop in or out. */
  greetingOpacity: number
  /** Church bells ringing across the peninsula. */
  bells: boolean
  /** 0..1 how hard every avatar should be cheering. Peaks right after T-0. */
  cheer: number
  /** True for the two minutes after T-0: proximity voice reaches further. */
  wideVoice: boolean
  /** Metres. Read this rather than branching on `wideVoice` yourself. */
  voiceRadius: number
  /**
   * Multiplier for the existing Fireworks component's `intensity`. 0 before the
   * moment; a long decaying show after it. Fireworks.tsx is owned elsewhere —
   * this is only a number for whoever drives it.
   */
  fireworkIntensity: number
  /** The effigy's burn at this instant. See burn.ts. */
  burn: BurnState
  /** Where the crowd's heads should be pointing. See `Attention`. */
  attention: Attention
  /**
   * 0..1 — how firmly. The crowd should ease into a turn over a few seconds,
   * not snap to it, and a few people never look at all; multiply your own
   * per-agent willingness by this.
   */
  attentionStrength: number
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/**
 * Fold real time onto the sequence, including the hourly replay.
 *
 * @param secondsToMidnight seconds until the moment, from the SERVER clock:
 *        positive before midnight, negative after.
 * @param replayHourly re-run the whole sequence at the top of every hour.
 *
 * Returns seconds relative to the nearest scheduled moment, or `IDLE_T` when
 * none is close enough to matter.
 */
export function sequenceSeconds(secondsToMidnight: number, replayHourly = true): number {
  if (!Number.isFinite(secondsToMidnight)) return IDLE_T

  const since = -secondsToMidnight

  // The real thing: from a minute before midnight until the show is over.
  if (since >= -COUNTDOWN_LEAD && since <= SEQUENCE_END) return since
  if (since < -COUNTDOWN_LEAD) return IDLE_T
  if (!replayHourly) return IDLE_T

  // Midnight falls exactly on the hour, so every replay does too: the offset
  // into the current hour IS the offset into the replay.
  const intoHour = ((since % 3600) + 3600) % 3600

  // Last minute of the hour — the run-up to the next replay.
  if (intoHour >= 3600 - COUNTDOWN_LEAD) return intoHour - 3600
  // First ten minutes of the hour — the replay itself.
  if (intoHour <= SEQUENCE_END) return intoHour

  return IDLE_T
}

/** Seconds until the next scheduled moment, for a "next show at 02:00" hint. */
export function secondsToNextMoment(secondsToMidnight: number, replayHourly = true): number {
  if (secondsToMidnight > 0) return secondsToMidnight
  if (!replayHourly) return Number.POSITIVE_INFINITY
  const intoHour = ((-secondsToMidnight % 3600) + 3600) % 3600
  return 3600 - intoHour
}

/**
 * The whole world state at `t` seconds relative to the moment. Pure: same `t`
 * in, same state out, forever.
 */
export function midnightStateAt(t: number): MidnightState {
  const burn = burnStateAt(t)

  const countdownActive = t >= -COUNTDOWN_LEAD && t < 0
  const finalTen = t >= -FINAL_TEN && t < 0

  // Count DOWN, so t = -10.4 reads "11" until it crosses -10. ceil of the
  // remaining time is the number a person would shout.
  const countdownSeconds = countdownActive ? Math.max(1, Math.ceil(-t)) : 0
  // 1 at the start of each second, decaying to 0 — the digit lands, then settles.
  const countdownPulse = countdownActive ? 1 - (((-t % 1) + 1) % 1) : 0

  const greetingOpacity = greetingFade(t)
  const wideVoice = t >= 0 && t < WIDE_VOICE_DURATION

  let phase: MidnightPhase = 'idle'
  if (t <= IDLE_T / 2) phase = 'idle'
  else if (finalTen) phase = 'final-ten'
  else if (countdownActive) phase = 'countdown'
  else if (t >= 0 && t < GREETING_DURATION) phase = 'celebration'
  else if (t >= GREETING_DURATION && t < SHOW_DURATION) phase = 'show'
  else if (t >= SHOW_DURATION) phase = 'afterglow'

  return {
    t,
    phase,
    countdownActive,
    countdownSeconds,
    countdownPulse,
    finalTen,
    // A single-frame edge: true only on the frame the tenth second begins.
    musicDrop: t >= -FINAL_TEN && t < -FINAL_TEN + 0.2,
    greetingVisible: greetingOpacity > 0.001,
    greetingOpacity,
    bells: t >= 0 && t < BELLS_DURATION,
    cheer: cheerAt(t),
    wideVoice,
    voiceRadius: wideVoice ? VOICE_RADIUS_WIDE : VOICE_RADIUS_NORMAL,
    fireworkIntensity: fireworkIntensityAt(t),
    burn,
    attention: attentionAt(t),
    attentionStrength: attentionStrengthAt(t),
  }
}

/* -------------------------------------------------------------------------- */
/* Where everyone is looking                                                   */
/* -------------------------------------------------------------------------- */

/**
 * The attention timeline. Exported as DATA so a test can prove it is
 * contiguous: every boundary below is the next segment's start, with no gap
 * where `attentionAt` would have to guess and no overlap where two answers are
 * defensible.
 */
export const ATTENTION_TIMELINE: readonly {
  attention: Attention
  from: number
  to: number
  why: string
}[] = [
  { attention: 'stage', from: -TURN_LEAD, to: -EFFIGY_LEAD,
    why: 'the countdown comes up on the LED wall; the crowd turns to it' },
  { attention: 'effigy', from: -EFFIGY_LEAD, to: 20,
    why: 'the last ten, the ignition, and the first flames catching' },
  { attention: 'sky', from: 20, to: 58,
    why: 'the greeting and the opening barrage' },
  { attention: 'effigy', from: 58, to: 96,
    why: 'engulfed, then the frame buckles and the figure folds' },
  { attention: 'sky', from: 96, to: SHOW_DURATION,
    why: 'the long show over the water' },
]

function attentionAt(t: number): Attention {
  for (const segment of ATTENTION_TIMELINE) {
    if (t >= segment.from && t < segment.to) return segment.attention
  }
  return 'free'
}

/**
 * How firmly to hold the turn. Eases in over three seconds at the start of the
 * sequence and back out at the end, and dips briefly at each handover so the
 * crowd looks away before looking somewhere else rather than teleporting its
 * collective gaze.
 */
function attentionStrengthAt(t: number): number {
  if (t < -TURN_LEAD || t >= SHOW_DURATION) return 0
  const inFade = clamp01((t + TURN_LEAD) / 3)
  const outFade = clamp01((SHOW_DURATION - t) / 8)
  // Distance to the nearest handover, so the dip is symmetric around it.
  let nearest = Infinity
  for (const segment of ATTENTION_TIMELINE) {
    nearest = Math.min(nearest, Math.abs(t - segment.from))
  }
  const handover = clamp01(nearest / 1.4)
  return inFade * outFade * (0.45 + 0.55 * handover)
}

/** Greeting fades up over a second and lingers, then fades out over four. */
function greetingFade(t: number): number {
  if (t < 0 || t > GREETING_DURATION) return 0
  const inFade = clamp01(t / 1.1)
  const outFade = clamp01((GREETING_DURATION - t) / 4)
  return inFade * outFade
}

/**
 * How hard the crowd is cheering. There is a small lift during the final ten —
 * people are already shouting the numbers — then it goes to full at T-0 and
 * decays over a couple of minutes to a festival hum.
 */
function cheerAt(t: number): number {
  if (t < -FINAL_TEN) return 0
  // Rising murmur through the count: 0 at T-10, 0.35 by T-0.
  if (t < 0) return clamp01(1 + t / FINAL_TEN) * 0.35
  if (t < 6) return 1
  if (t < 150) return lerp(1, 0.25, clamp01((t - 6) / 144))
  return 0.25 * clamp01((SHOW_DURATION + 120 - t) / 120)
}

/**
 * How busy the sky is, as one number, 0 .. ~4.
 *
 * ADVISORY, not authoritative. The actual show is a planned cue list in
 * `world/sky/show.ts` — which shell, from which barge, at which second — and
 * this is a smooth curve that follows its shape for everyone who needs "how
 * loud is the sky right now" without wanting the running order: the audio
 * layer's ducking, the LED wall's brightness, the dev overlay. The test suite
 * asserts the two stay in step; if you reshape one, reshape the other.
 *
 * The shape, in order:
 *
 *   * a sparse pre-roll from T-58 while the crowd is turning — three or four
 *     high shells out on the far water, the crew checking the wind;
 *   * nothing at all from T-25 to T-0, so the count is the only thing in the
 *     world. This silence is the most important twenty-five seconds in the file;
 *   * the wall, at T-0;
 *   * a barrage, then a pull-back while the greeting is up and the effigy is
 *     catching, because those two have to be readable;
 *   * a long body that dips through the burn itself — the fire should be the
 *     warmest thing in frame when the figure folds;
 *   * a build, a finale, and a full stop.
 */
function fireworkIntensityAt(t: number): number {
  // Pre-roll: a handful of singles while four hundred people turn round.
  if (t < -SKY_SILENCE) {
    if (t < -TURN_LEAD + 2) return 0
    return lerp(0.55, 0.2, clamp01((t + TURN_LEAD - 2) / (TURN_LEAD - SKY_SILENCE - 2)))
  }
  // The silence. Twenty-five seconds of empty sky.
  if (t < 0) return 0
  if (t > SHOW_DURATION + 60) return 0
  // The wall, then the opening barrage.
  if (t < 26) return lerp(4.2, 2.6, clamp01(t / 26))
  // Greeting and ignition: pull right back, and quickly, so both read.
  if (t < 34) return lerp(2.6, 1.2, clamp01((t - 26) / 8))
  // The climb up the trousers and into the jacket.
  if (t < 130) return lerp(1.15, 1.2, clamp01((t - 34) / 96))
  // Engulfed and folding. The sky steps out of the fire's way.
  if (t < 215) return lerp(1.2, 0.74, clamp01((t - 130) / 85))
  // The willow pass: curtains over the water, and not much else.
  if (t < 300) return 0.78
  // Colour pass, then the low near-water pass.
  if (t < 480) return lerp(0.98, 1.26, clamp01((t - 300) / 180))
  // The build.
  if (t < 540) return lerp(1.3, 2.9, clamp01((t - 480) / 60))
  // Finale.
  if (t < SHOW_DURATION) return lerp(2.9, 3.6, clamp01((t - 540) / 60))
  // The full stop. One willow at t = 600 and then the sky is EMPTY within two
  // seconds — not a sixty-second fade. A show that trails off has no ending.
  if (t < SHOW_DURATION + 2) return lerp(3.6, 0.3, clamp01((t - SHOW_DURATION) / 2))
  // The long exhale: a handful of willows over the drifting smoke.
  if (t < SHOW_DURATION + 62) return 0.25
  return 0
}

/** The resting state, for a late subscriber that needs something to render. */
export const IDLE_STATE: MidnightState = midnightStateAt(IDLE_T)

/* -------------------------------------------------------------------------- */
/* The bus                                                                     */
/* -------------------------------------------------------------------------- */

export type MidnightEventMap = {
  /**
   * Replayed to new subscribers. Fires only when a DISCRETE field changes
   * (phase, the countdown number, a flag) — not every frame. Continuous values
   * like `cheer` are on the state object for anyone who wants to poll
   * `midnightBus.state` in their own frame loop.
   */
  phase: MidnightState
  /** One per second through the final ten. `count` goes 10, 9, ... 1. */
  beat: { count: number; t: number }
  /** T-0. Light the effigy. */
  ignite: { t: number }
  /** T-0. Every avatar cheers, arms up. */
  cheer: { t: number }
  /** T-0. Church bells across the peninsula. */
  bells: { t: number }
  /**
   * The sequence jumped backwards — an hourly replay started, so anything
   * holding its own "we already did this" flag must clear it.
   */
  replay: { t: number }
}

type Listener<K extends keyof MidnightEventMap> = (value: MidnightEventMap[K]) => void

class MidnightBus {
  #state: MidnightState = IDLE_STATE
  readonly #listeners: { [K in keyof MidnightEventMap]: Set<Listener<K>> } = {
    phase: new Set(),
    beat: new Set(),
    ignite: new Set(),
    cheer: new Set(),
    bells: new Set(),
    replay: new Set(),
  }

  /** The last published state. Safe to read at any time, including in a frame loop. */
  get state(): MidnightState {
    return this.#state
  }

  /** Subscribe. Returns an unsubscribe function, usable as an effect cleanup. */
  on<K extends keyof MidnightEventMap>(event: K, listener: Listener<K>): () => void {
    const set = this.#listeners[event] as Set<Listener<K>>
    set.add(listener)
    // Only 'phase' is a state channel, so only 'phase' replays. See the header.
    if (event === 'phase') (listener as Listener<'phase'>)(this.#state)
    return () => {
      set.delete(listener)
    }
  }

  emit<K extends keyof MidnightEventMap>(event: K, value: MidnightEventMap[K]): void {
    for (const listener of this.#listeners[event] as Set<Listener<K>>) {
      // One bad consumer must not take down the frame loop that called us, nor
      // the other consumers.
      try {
        listener(value)
      } catch (error) {
        console.warn(`[midnightBus] listener for "${event}" threw`, error)
      }
    }
  }

  /** Called by the sequence driver only. Publishes when a discrete field changed. */
  publish(next: MidnightState): void {
    const prev = this.#state
    this.#state = next
    if (
      prev.phase === next.phase &&
      prev.countdownSeconds === next.countdownSeconds &&
      prev.countdownActive === next.countdownActive &&
      prev.finalTen === next.finalTen &&
      prev.greetingVisible === next.greetingVisible &&
      prev.bells === next.bells &&
      prev.wideVoice === next.wideVoice &&
      prev.burn.phase === next.burn.phase
    ) {
      return
    }
    this.emit('phase', next)
  }
}

export const midnightBus = new MidnightBus()

/* -------------------------------------------------------------------------- */
/* The driver                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Where the driver last heard from the server, and when (on the monotonic
 * clock) it heard it.
 *
 * WHY a module-level anchor: several systems with their own frame loops — the
 * effigy's shaders, the crowd, the stage wall — all need `t` at sub-frame
 * accuracy. Prop-drilling a number that changes 60 times a second through three
 * component trees is worse than one authoritative anchor that any frame loop
 * can sample. There is exactly one writer (the driver hook) and the value is
 * plain data, so there is nothing to get out of sync.
 */
type Anchor = {
  seconds: number
  at: number
  replayHourly: boolean
  /** Playback rate. 1 for the real night; `?rate=` for a rehearsal. */
  rate: number
  /** Seconds of sequence time one rehearsal loop covers. 0 = do not loop. */
  loopSpan: number
}

let anchor: Anchor | null = null

/**
 * How far the sequence clock must jump BACKWARDS in one frame before it counts
 * as an hourly replay rather than a server-clock correction. See the use site.
 */
export const REPLAY_JUMP_SECONDS = 30

/** How many drivers are mounted. More than one means double-fired beats. */
let driverCount = 0

/**
 * Monotonic milliseconds. `performance.now()` is NOT the wall clock: it cannot
 * be changed by the user, by NTP or by a timezone, and it only ever goes
 * forward. We use it exclusively to measure the gap SINCE the last server
 * reading — never as a source of the time itself.
 */
const monotonicNow = (): number =>
  typeof performance !== 'undefined' ? performance.now() : 0

/**
 * Seconds relative to the moment, right now, folded onto the hourly replay.
 * Safe to call from any frame loop. Returns `IDLE_T` when no driver is mounted.
 */
export function liveSequenceSeconds(): number {
  if (anchor === null) return IDLE_T
  let elapsed = ((monotonicNow() - anchor.at) / 1000) * anchor.rate
  // A looping rehearsal folds elapsed time onto one pass of the show. Modulo of
  // a non-negative number, so no branch is needed for the first loop.
  if (anchor.loopSpan > 0) elapsed %= anchor.loopSpan
  return sequenceSeconds(anchor.seconds - elapsed, anchor.replayHourly)
}

export type MidnightSequenceOptions = {
  /** Re-run the whole sequence at the top of every hour. Default true. */
  replayHourly?: boolean
}

/**
 * Drive the sequence. Call this EXACTLY ONCE in the app — `<Pappanji>` does it
 * by default. Everything else subscribes to `midnightBus` or samples
 * `liveSequenceSeconds()`.
 *
 * @param secondsToMidnight seconds until the moment, from the SERVER clock.
 *        Positive before, negative after. Re-supply it whenever the server
 *        reading is refreshed; between readings the driver advances it on the
 *        monotonic clock, which keeps the animation smooth without ever
 *        trusting the device's idea of what time it is.
 *
 * Re-renders only when a discrete field changes (the countdown digit, a phase,
 * a flag) — roughly once a second at the busiest, not once a frame.
 */
export function useMidnightSequence(
  secondsToMidnight: number,
  options: MidnightSequenceOptions = {},
): MidnightState {
  const replayHourly = options.replayHourly ?? true
  const [state, setState] = useState<MidnightState>(() =>
    midnightStateAt(
      REHEARSAL !== null
        ? REHEARSAL.startT
        : sequenceSeconds(secondsToMidnight, replayHourly),
    ),
  )

  // Re-anchor on every new server reading. In an effect, not during render:
  // a render can be thrown away or replayed, and the anchor is the one piece of
  // state every other frame loop in the world reads. This effect is declared
  // before the frame loop below, so the anchor is always set before the first
  // tick samples it.
  useEffect(() => {
    if (REHEARSAL !== null) {
      // A rehearsal ignores the countdown entirely — including a server-corrected
      // one. It is still not a wall clock: `monotonicNow()` only measures the gap
      // since this anchor was set. See rehearsal.ts.
      anchor = {
        seconds: REHEARSAL.startSeconds,
        at: monotonicNow(),
        replayHourly: false,
        rate: REHEARSAL.rate,
        loopSpan: REHEARSAL.loop ? REHEARSAL.loopSpan : 0,
      }
      return
    }
    anchor = {
      seconds: secondsToMidnight,
      at: monotonicNow(),
      replayHourly,
      rate: 1,
      loopSpan: 0,
    }
  }, [secondsToMidnight, replayHourly])

  useEffect(() => {
    driverCount += 1
    if (driverCount > 1) {
      console.warn(
        '[midnightSequence] more than one driver is mounted — beats and the ' +
          'ignite event will fire twice. Call useMidnightSequence once and ' +
          'subscribe to midnightBus everywhere else.',
      )
    }
    return () => {
      driverCount -= 1
    }
  }, [])

  // One-shot bookkeeping. Refs, not state: changing them must not re-render.
  const lastT = useRef(IDLE_T)
  const lastBeat = useRef(0)
  const signature = useRef('')

  useEffect(() => {
    let frame = 0

    const tick = () => {
      frame = requestAnimationFrame(tick)

      const t = liveSequenceSeconds()
      const previous = lastT.current
      lastT.current = t

      /*
       * A jump backwards means a replay began — but only a BIG one.
       *
       * The countdown now runs on the server clock (src/net/serverClock.ts),
       * and that clock is allowed to step: a correction larger than 250 ms is
       * applied as a jump rather than a slew, so the first successful sync on a
       * drifted handset can move `secondsToMidnight` by seconds in one frame.
       * At the old one-second threshold a backwards correction of 1.2 s during
       * the countdown would have fired `replay`, and every listener would have
       * reset: the fireworks engine would have wiped the sky, the beat counter
       * would have restarted, and it would have happened to exactly the
       * handsets whose clocks were worst — in the last minute before midnight.
       *
       * A real replay is the top of an hour arriving: `sequenceSeconds` folds
       * t from +600 or more down to -60, a jump of at least 660 s. Nothing
       * between 1 s and 30 s is ever a replay, so 30 s separates the two cases
       * with two orders of magnitude of margin on each side.
       */
      if (t < previous - REPLAY_JUMP_SECONDS) {
        lastBeat.current = 0
        midnightBus.emit('replay', { t })
      }

      const next = midnightStateAt(t)
      midnightBus.publish(next)

      // The crowd counting aloud: one beat per second through the final ten.
      if (next.finalTen && next.countdownSeconds !== lastBeat.current) {
        lastBeat.current = next.countdownSeconds
        midnightBus.emit('beat', { count: next.countdownSeconds, t })
      }

      // T-0. Crossing detection rather than `t === 0`, which never happens.
      if (previous < 0 && t >= 0 && t < 2) {
        midnightBus.emit('ignite', { t })
        midnightBus.emit('cheer', { t })
        midnightBus.emit('bells', { t })
      }

      // Re-render only on a discrete change.
      const nextSignature = `${next.phase}|${next.countdownSeconds}|${next.burn.phase}|${
        next.greetingVisible ? 1 : 0
      }${next.wideVoice ? 1 : 0}${next.bells ? 1 : 0}`
      if (nextSignature !== signature.current) {
        signature.current = nextSignature
        setState(next)
      }
    }

    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [])

  return state
}
