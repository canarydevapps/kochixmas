import {
  SPRINT_SPEED,
  cadenceFor,
  createGaitRig,
  updateGaitRig,
  type FootPlant,
  type GaitRig,
} from '../world/avatar/body/gait'
import { BASE_HEIGHT } from '../world/avatar/body/skeleton'
import type { AudioEngine } from './AudioEngine'
import { FOOTSTEP_SCUFF_FIRST, FOOTSTEP_VARIANTS } from './footstepSynth'
import { FOOTSTEP_BY_STEP_SURFACE, type StepSurface } from './sources'
import { clamp } from './spatial'

/**
 * THE FEET.
 *
 * Footsteps are the biggest "am I really here" cue a third-person world has,
 * and the one players notice instantly when it is wrong. Three things make it
 * wrong, and this module exists to avoid all three:
 *
 *  1. A TIMER. A step every 400 ms while the speed ramps from a stroll to a
 *     sprint reads as a machine, not a body.
 *  2. THE WRONG MOMENT. A step that is nearly in time with the drawn foot is
 *     worse than one that is obviously out, because nobody can say what is
 *     wrong with it — it just reads as a limp.
 *  3. ONE SOUND. A single buffer with a random rate is the classic machine-gun
 *     footstep.
 *
 * -------------------------------------------------------------------------
 * HOW THE TIMING IS KEPT HONEST, and what changed.
 *
 * This module USED TO RE-DERIVE THE GAIT PHASE. It ran its own copy of the
 * solver's `speed / (2 * stride)` with its own eased `stride`, its own settle
 * rule and its own start phase, importing the curve and the damping constant so
 * that the two "could not" disagree. They disagreed anyway, by 1.3 % to 2.0 %
 * at a steady speed and 7.0 % through a walk-to-sprint ramp, because agreeing
 * on the INPUTS to an integration is not the same as agreeing on the
 * integration: `gait.ts` divides by last frame's eased stride and then eases,
 * this divided by the new stride first, and neither order is wrong — they are
 * just different, and the difference accumulates. That is the same defect class
 * as the three copies of SPRINT_SPEED and the hand-copied terrain radius.
 *
 * It is gone. `gait.ts` now publishes a FOOT PLANT (`FootPlant`): which foot, at
 * what phase, where in the world, how hard, and — the part that matters most —
 * `age`, how long before the end of the frame contact actually happened. This
 * module consumes those and derives nothing. There is no phase arithmetic left
 * in this file to drift.
 *
 * THREE WAYS IN, ONE PLANT HANDLER:
 *
 *   plant(event, pose, surfaceAt)         one plant, from whoever owns the gait
 *   consumePlants(rig, pose, surfaceAt)   drain a rig somebody else is stepping
 *   update(dt, pose, surfaceAt)           stand-alone: step gait.ts's OWN solver
 *
 * `update` is what `useSpatialAudio` calls today, because the audio layer is
 * handed a position and a speed and not the avatar's rig. It is NOT a second
 * implementation: it calls `updateGaitRig` — the renderer's function, not a
 * copy of it — on a rig of its own and then drains that rig. Same code, same
 * inputs, same plants. When the controller is wired to forward the avatar's own
 * rig, `consumePlants` replaces it and even the duplicate integration goes.
 *
 * -------------------------------------------------------------------------
 * SUB-FRAME SCHEDULING. A plant that happened `age` seconds ago cannot be
 * played `age` seconds ago, so every step is scheduled a fixed
 * `FOOTSTEP_LOOKAHEAD` into
 * the future and `age` is subtracted from it. The absolute latency that adds is
 * one thirtieth of a second and inaudible; what it removes is the JITTER, which
 * is not — without it a step is between 0 and one frame late depending on where
 * in the frame the foot happened to land, and a cadence whose error wanders
 * over a 17 ms range is exactly what a limp sounds like.
 *
 * -------------------------------------------------------------------------
 * LANDINGS, AND WHY THEY LIVE HERE RATHER THAN IN A SOUND OF THEIR OWN.
 *
 * The body now has gravity, so it can arrive. Walking off the jetty head is
 * 2.40 m of freeboard, which is sqrt(2 g h) = 6.86 m/s at the water; stepping
 * off the fixed deck onto the floating pontoon is 1.55 m and 5.51 m/s; a kerb
 * is about 2.2. None of those is a footstep, and a footstep is what they used
 * to sound like, because the only thing the audio layer knew about a foot was
 * how fast the body was moving ALONG the ground.
 *
 * `land(event, ...)` takes the physics layer's own IMPACT VELOCITY in m/s and
 * scales off that. Not off speed — a fall is the case where horizontal speed
 * and arrival energy have nothing to do with each other, which is the whole
 * reason a lookup cannot express it.
 *
 * It is an EXTENSION OF THE FOOTSTEP SYSTEM, not a new sound, and that is a
 * deliberate call:
 *
 *   - What makes a landing sound like a landing ON SOMETHING is the surface.
 *     Rubber safety matting absorbs a 6 m/s arrival almost silently; the
 *     bridge's hollow box deck answers it for half a second; the pontoon is a
 *     drum with water against its skin. Those differences are LARGER than the
 *     difference between a step and a drop, and the eight per-surface
 *     renderings in footstepSynth.ts are the only surface-identified material
 *     in the project. A single `land_thud` source would land identically on
 *     rubber and on a hollow deck, which is wrong in the one dimension the
 *     player can actually hear.
 *   - Eight new per-surface landing sources would be eight more `url: null`
 *     entries waiting on recordings that do not exist, in a project that
 *     already has twelve silent placeholders.
 *
 * So the surface's own rendering is struck HARDER, LONGER and LOWER (a rate
 * below 1 stretches the buffer, which is what a bigger mass does to the same
 * structure), the trailing foot is laid in behind it as a second voice because
 * two feet never arrive together, and the hollow surfaces get an echo send.
 * What is NOT claimed: 20*log10(6.86/1.1) is 16 dB, and 16 dB above a walking
 * step is not available — the master limiter sits at -6 dBFS and would simply
 * duck the rest of the mix to pay for it. The gain law is proportional in
 * velocity with a 0.7 knee and a ceiling, and the rest of the weight is carried
 * by duration, pitch and the double strike. See LANDING_GAIN_MAX.
 *
 * -------------------------------------------------------------------------
 * AND NOTHING SOUNDS WHILE THERE IS NO GROUND UNDER YOU. `setAirborne(true)`
 * stops plants dead. Without it the first thing gravity bought was six
 * footsteps on the way down, because `update` steps the gait from the ground
 * speed and the gait does not know the ground has gone.
 *
 * -------------------------------------------------------------------------
 * THE MIX SHIPS MUTED. Nothing here tries to start or unmute anything: a step
 * fired before the visitor presses "Turn on sound" is refused by the engine,
 * counted in `stats().dropped`, and that is correct behaviour, not a bug to
 * work around. See the header of AudioEngine.ts.
 */

/**
 * Seconds every footstep is scheduled into the future, so that `age` can be
 * subtracted from it without asking for a time that has already gone.
 * Exported so the test can assert the correction rather than restate it.
 *
 * Must exceed the longest frame the gait will report a plant from. 1/30 s
 * covers a 30 fps frame outright; a longer hitch than that loses the de-jitter
 * on that one step (the delay clamps at zero) and nothing else.
 */
export const FOOTSTEP_LOOKAHEAD = 1 / 30

/**
 * Up to this many seconds of random timing taken off each step's delay. Real
 * footfalls wander by a few ms either side of the beat; a step exactly on the
 * gait's grid every time is half of what makes synthetic feet sound mechanical.
 * Never more than the lookahead, so a step is never asked for in the past.
 */
export const FOOTSTEP_HUMAN_TIMING = 0.004

/**
 * Gain for a step of `impact` (0..1, the gait's own reading: speed / 5.4 m/s).
 *
 * 0.36 at a standstill to 0.86 at a sprint, eased (^0.8). That is about 4 dB
 * between the player's walk and jog and about 2 dB more to a sprint: running is
 * a LITTLE louder, not a different instrument. The old law was 0.34 -> 1.16
 * (11 dB) and hit its ceiling at 5.4 m/s, so every pace above a jog — which is
 * most of the player's arcade range — was played at full weight.
 */
export function footstepGainFor(impact: number): number {
  return 0.36 + 0.5 * Math.pow(clamp(impact, 0, 1), 0.8)
}

/** Steps per second above which each step is trimmed so the total does not keep climbing. */
export const CADENCE_TRIM_FROM = 3.4

/**
 * Constant POWER above `CADENCE_TRIM_FROM` steps a second: each step scaled by
 * sqrt(from / cadence). At the 13.5 m/s sprint the gait runs about five steps a
 * second; without this, five full-weight transients a second is a machine-gun.
 */
export function cadenceTrim(speed: number): number {
  const cadence = cadenceFor(Number.isFinite(speed) ? speed : 0)
  return cadence > CADENCE_TRIM_FROM ? Math.sqrt(CADENCE_TRIM_FROM / cadence) : 1
}

/**
 * Impact velocity, m/s, below which an arrival is just a footstep.
 *
 * A running stride's own flight phase ends at around 1.0 - 1.4 m/s, so the
 * threshold has to sit above that or every stride at speed would fire a landing
 * on top of its own footstep. 1.8 m/s is a 0.17 m drop — a deep kerb — and is
 * the point at which the two systems hand over.
 *
 * Deliberately NOT shared with the camera's `landingMinVelocity`, which is
 * higher (2.2): one is "is this audibly more than a step", the other is "is this
 * worth moving the lens for", and they are allowed to differ. What would be a
 * bug is two copies of a constant that have to AGREE; these do not.
 */
export const LANDING_MIN_VELOCITY = 1.8

/** Impact velocity, m/s, at which the landing is at its full weight. A 3.3 m
 *  fall; the 2.40 m jetty head arrives at 6.86, i.e. 78 % of the way. */
export const LANDING_FULL_VELOCITY = 8

/**
 * Gain at exactly `LANDING_MIN_VELOCITY`, where the landing takes over from the
 * footstep. Chosen to MATCH a brisk walking step (`footstepGainFor(0.45)` is
 * 0.36 + 0.5 * 0.45^0.8 = 0.62) so the hand-over is not a step in loudness:
 * hopping off a kerb must not be louder than running, and must not be quieter
 * than walking.
 */
export const LANDING_GAIN_AT_THRESHOLD = 0.64

/**
 * Exponent on VELOCITY — and it is velocity on purpose, not energy.
 *
 * `avatar/physics` publishes `impactEnergyScale(v) = (v / 6.86)^2`, with the
 * note that footstep gain should use it because "the work goes as v^2". That is
 * right about the WORK, which is what the legs absorb and what stance
 * compression is a function of, and it is the wrong currency for this number:
 *
 *   `gain` here is a linear AMPLITUDE multiplier on a GainNode, and acoustic
 *   energy goes as amplitude SQUARED. So amplitude proportional to impact
 *   velocity already IS energy proportional to v^2 — the square is in the
 *   mapping from amplitude to energy, not in the gain. Writing gain = v^2 would
 *   be energy proportional to v^4, which between the 1.8 m/s hand-over and the
 *   6.86 m/s bridge freeboard is +46 dB.
 *
 * What that costs is not theoretical. Normalised to hand over correctly at
 * 1.8 m/s, a squared law reaches LANDING_GAIN_MAX at 2.95 m/s — a 0.44 m drop —
 * so every arrival the world will ever contain above a low kerb saturates at
 * the same value: the 1.55 m step onto the pontoon and the 2.40 m fall off the
 * bridge come out at exactly the same loudness. The test `is an energy law
 * already` measures that and pins it.
 *
 * WHY 0.7 AND NOT A FLAT 1.0, which is the honest amplitude law: the ceiling.
 * Holding the hand-over at 0.64, the largest exponent that still keeps the
 * 2.40 m fall off LANDING_GAIN_MAX is ln(1.9 / 0.64) / ln(6.86 / 1.8) = 0.81;
 * above that the biggest fall in the world clamps and stops being
 * distinguishable from the 1.55 m one, which is the single comparison a landing
 * sound exists to make. 0.7 sits under that bound (it leaves the two falls
 * 1.3 dB apart) and is a number a person can read. At a flat 1.0 the clamp arrives at 4.8 m/s and both falls are clamped.
 *
 * No reference speed is duplicated from the physics layer here: this curve is
 * referenced to its own hand-over point, which is an audio threshold, not a
 * copy of IMPACT_REFERENCE_SPEED.
 */
export const LANDING_GAIN_EXP = 0.7

/**
 * Ceiling on landing gain.
 *
 * The honest number for a 6.86 m/s arrival against a 1.1 m/s walking contact is
 * about +16 dB, and it is not available: `AudioEngine` ends in a safety limiter
 * at -6 dBFS with a 20:1 ratio, so a one-shot that asks for six times the level
 * of a footstep does not get six times the level — it gets the limiter, and the
 * limiter takes the DJ set, the crowd and the sea down with it for a quarter of
 * a second. Which is audibly worse than a landing that is 8 dB up instead of 16.
 *
 * 1.9 against the 0.64 hand-over is +9.4 dB, and against the loudest sprint
 * footstep (0.86) is +6.9 dB. The remaining weight is bought with duration and
 * pitch (`rate` down to 0.70, which is 39 % longer and 6 semitones lower) and
 * with the second voice, neither of which costs headroom.
 */
export const LANDING_GAIN_MAX = 1.9

/** Above this impact, m/s, the trailing foot is laid in as a second voice. */
export const LANDING_DOUBLE_VELOCITY = 3.2

/**
 * Seconds of gait plants swallowed after a landing.
 *
 * The frame a landing happens, the gait plants a foot too — correctly; a foot
 * really did just hit the ground. Sounding both is a flam, and a flam under a
 * landing reads as a stumble. One stride at a sprint is 0.34 s, so 0.18 s eats
 * the colliding step and never the one after it.
 */
export const LANDING_STEP_MUTE = 0.18

/**
 * Surfaces that are a hollow structure over water, and therefore ring. The
 * three the jetty and the bridge are made of; the ground does not ring, and
 * rubber matting positively refuses to.
 */
const RINGING_SURFACES: ReadonlySet<StepSurface> = new Set<StepSurface>(['wood', 'pontoon', 'deck', 'bridge'])

export interface FootPose {
  readonly x: number
  readonly z: number
  /** Radians. Forward is (-sin heading, 0, -cos heading). */
  readonly heading: number
  /** Ground speed in m/s. */
  readonly speed: number
}

/**
 * THE BODY ARRIVED. The audio half of the physics layer's landing contract.
 *
 * `velocity` is the only field that must be supplied, and it is the only one
 * that carries the weight: everything the landing does is a function of it.
 */
export interface LandingEvent {
  /**
   * Downward speed of the body at contact, m/s. Sign is ignored — an arrival is
   * an arrival — but it is published positive-down by convention.
   */
  readonly velocity: number
  /** Where the body landed, WORLD metres. Defaults to the pose's own position. */
  readonly x?: number
  readonly z?: number
  /** Ground speed at contact, m/s. Unused today; carried so the contract is
   *  complete and a forward scrape can be added without changing the shape. */
  readonly speed?: number
  /**
   * Seconds BEFORE the end of this frame that contact happened, exactly as
   * `FootPlant.age`. Same sub-frame correction, same reason.
   */
  readonly age?: number
}

/** All this module needs of the engine, so a test can stand in for it. */
export type FootstepSink = Pick<AudioEngine, 'playOneShot'>

/** What is underfoot at a world point. `site.surfaceAt` is the one in use. */
export type SurfaceProbe = (x: number, z: number) => StepSurface

export interface FootstepStats {
  /** Total plants since the page loaded. */
  readonly steps: number
  /** Steps the engine refused (muted, no buffer, or the one-shot budget). */
  readonly dropped: number
  /** Landings sounded. */
  readonly landings: number
  /**
   * Plants deliberately NOT sounded: the body was in the air, or a landing had
   * just taken the same contact. Counted separately from `dropped` because
   * `dropped` means the engine said no and this means we did.
   */
  readonly suppressed: number
  /** Impact velocity of the last landing, m/s. 0 until one happens. */
  readonly lastImpact: number
  /** Whether the body currently has no ground under it. */
  readonly airborne: boolean
  /** Cycle phase of the stand-alone rig, or of the last plant consumed. */
  readonly phase: number
  readonly stride: number
  readonly lastSurface: StepSurface
  /** Which foot last landed. */
  readonly lastFoot: 'left' | 'right'
  /** Which rendering last sounded. Never twice in a row — that is the point. */
  readonly lastVariant: number
}

export interface Footsteps {
  /**
   * Sound ONE foot plant. The sink for `gait.ts`'s published contract: hand it
   * an entry from `rig.plants` and it does the rest. Returns whether the engine
   * took it.
   */
  readonly plant: (event: FootPlant, world: FootPose, surfaceAt: SurfaceProbe) => boolean
  /**
   * Sound every plant the last `updateGaitRig` emitted into this rig. Use this
   * when somebody else — the avatar's animator — owns the gait.
   */
  readonly consumePlants: (rig: GaitRig, world: FootPose, surfaceAt: SurfaceProbe) => number
  /**
   * Stand-alone: step a gait of our own with the avatar's live pose and sound
   * what it plants. `dt` is seconds since the last call. Returns how many
   * plants it fired.
   */
  readonly update: (dt: number, pose: FootPose, surfaceAt: SurfaceProbe) => number
  /**
   * Sound a LANDING: the body arrived at `event.velocity` m/s. Returns the
   * number of voices fired — 0 when the arrival was softer than
   * `LANDING_MIN_VELOCITY`, in which case the gait's own footstep is the right
   * sound and is left to do its job.
   *
   * Clears the airborne flag, because a landing IS ground contact. That is not
   * a convenience: it makes the wiring order-independent. Call `update` first
   * on the landing frame and the plant is swallowed because the body is still
   * flagged airborne; call `land` first and it is swallowed by the mute window.
   * Either way the landing is heard once and the footstep under it is not.
   */
  readonly land: (event: LandingEvent, world: FootPose, surfaceAt: SurfaceProbe) => number
  /**
   * The body has no ground under it (or has it again). While airborne nothing
   * plants: the gait keeps being integrated so its phase stays in lockstep with
   * the renderer's, but its plants are counted into `suppressed` and dropped.
   */
  readonly setAirborne: (airborne: boolean) => void
  /** Short or tall avatars take shorter or longer strides. Metres. */
  readonly setAvatarHeight: (metres: number) => void
  /** Start the next stride from a standstill. */
  readonly reset: () => void
  readonly stats: () => FootstepStats
}

export function createFootsteps(engine: FootstepSink): Footsteps {
  /**
   * The stand-alone rig `update` steps. `gait.ts`'s own, from `createGaitRig`,
   * so there is no second solver anywhere in the audio layer.
   */
  let rig = createGaitRig(0)
  let scale = 1
  let steps = 0
  let dropped = 0
  let landings = 0
  let suppressed = 0
  let lastImpact = 0
  let airborne = false
  /** Seconds of gait plants still being swallowed after a landing. */
  let stepMute = 0
  let lastSurface: StepSurface = 'grass'
  let lastFoot: 'left' | 'right' = 'left'
  let lastPhase = rig.phase
  /**
   * The rendering that sounded last. Held so the next step can be guaranteed
   * not to be it: `Math.random()` inside the engine repeats one time in six,
   * which at a sprint is an audible double about every two seconds.
   */
  let lastVariant = -1

  /**
   * Pick a rendering: never the last one, and scuffier the faster you are
   * going. Both bands hold at least two variants, which is what makes "never
   * the last one" satisfiable without ever reaching for the other band.
   */
  const pickVariant = (impact: number): number => {
    // A stroll scuffs occasionally — everybody does — and a sprint mostly
    // does, because at that pace the foot is being thrown rather than placed.
    const scuffed = Math.random() < 0.12 + 0.6 * impact
    const lo = scuffed ? FOOTSTEP_SCUFF_FIRST : 0
    const span = (scuffed ? FOOTSTEP_VARIANTS : FOOTSTEP_SCUFF_FIRST) - lo
    const pick = lo + Math.floor(Math.random() * span)
    return pick === lastVariant ? lo + ((pick - lo + 1) % span) : pick
  }

  const fire = (event: FootPlant, world: FootPose, surfaceAt: SurfaceProbe): boolean => {
    // Nothing underfoot, or a landing already spoke for this contact. One gate,
    // on the one path all three entry points go through.
    if (airborne || stepMute > 0) {
      suppressed++
      return false
    }
    const right = event.foot === 'right'
    const side = right ? 1 : -1

    // WHERE THE FOOT IS, not where the body is. The gait reports the pinned
    // point itself; in world metres once a caller has given it a body origin,
    // and in rig-local metres until then — in which case the body's own pose is
    // what turns it into a position. It barely moves the pan at this distance,
    // but it is the difference between the two feet having a place and the
    // sound coming out of the middle of your chest.
    // The gait has ALREADY turned the pin by the body yaw it was given — see
    // `emitPlant` — so what is missing when it has not been given a body origin
    // is a translation and the avatar's scale, and nothing else. Rotating again
    // here would turn the feet twice.
    const x = rig.positioned ? event.x : world.x + event.x * scale
    const z = rig.positioned ? event.z : world.z + event.z * scale

    const surface = surfaceAt(x, z)
    lastSurface = surface
    lastFoot = event.foot
    lastPhase = event.phase

    // HOW HARD. `impact` is the gait's own 0..1 reading of how hard the foot
    // lands, so the loudness curve is the body's curve and not a second
    // opinion derived from speed. The speed fallback is for a caller that
    // builds a plant by hand and leaves it at zero.
    const impact = clamp(
      event.impact > 0 ? event.impact : Math.abs(event.speed || world.speed) / SPRINT_SPEED,
      0,
      1,
    )

    // Harder when faster, but only a LITTLE: see `footstepGainFor`. The left
    // foot is a touch lighter than the right, as almost everybody's is, the
    // per-step jitter (about +-1 dB) keeps two steps from matching, and the
    // cadence trim keeps the arcade sprint's five steps a second from adding
    // up to a machine-gun.
    const gain =
      footstepGainFor(impact) *
      cadenceTrim(Math.abs(event.speed || world.speed)) *
      (right ? 1 : 0.97) *
      (0.89 + Math.random() * 0.22)

    /*
     * SHARPER WHEN FAST, and the sole angle is why rather than the speed.
     *
     * `strike` is the sole angle at contact: positive is toe-up, so a walk
     * (+0.3 rad) lands on the heel and a sprint (-0.14) lands on the forefoot.
     * A forefoot strike is a shorter, brighter, snappier event than a heel
     * strike, which is a thud with a roll after it. Playing the buffer faster
     * compresses it in exactly that direction, so the brightness is driven off
     * the thing that physically causes it. The two feet differ slightly because
     * two real feet do.
     */
    const forefoot = clamp(0.5 - event.strike * 1.6, 0, 1)
    const rate =
      (right ? 1 : 0.965) * (0.95 + 0.13 * forefoot) * (0.98 + Math.random() * 0.04)

    const variant = pickVariant(impact)
    lastVariant = variant

    const ok = engine.playOneShot(FOOTSTEP_BY_STEP_SURFACE[surface], {
      x,
      z,
      gain,
      rate,
      variant,
      // Sub-frame correction: see FOOTSTEP_LOOKAHEAD. `age` is how long BEFORE the end
      // of the frame the foot landed, so a late plant waits less. Then a few
      // ms of HUMAN timing on top — uncorrelated with the frame, unlike the
      // jitter the correction removes — because nobody walks on a grid.
      delay: Math.max(
        0,
        FOOTSTEP_LOOKAHEAD - (event.age > 0 ? event.age : 0) - Math.random() * FOOTSTEP_HUMAN_TIMING,
      ),
      // Your own feet are not a distant sound source: they are placed, but
      // only just. ±0.1 is audible on headphones and invisible on a phone.
      pan: side * 0.1,
    })
    if (ok) steps++
    else dropped++
    return ok
  }

  /**
   * Sound an arrival. Two voices at most: the surface, struck hard, and the
   * trailing foot behind it.
   */
  const impact = (event: LandingEvent, world: FootPose, surfaceAt: SurfaceProbe): number => {
    airborne = false
    const v = Math.abs(event.velocity)
    if (!Number.isFinite(v) || v <= LANDING_MIN_VELOCITY) return 0

    lastImpact = v
    stepMute = LANDING_STEP_MUTE

    const x = Number.isFinite(event.x) ? (event.x as number) : world.x
    const z = Number.isFinite(event.z) ? (event.z as number) : world.z
    const surface = surfaceAt(x, z)
    lastSurface = surface

    /** 0 at the hand-over from a footstep, 1 at full weight. */
    const hard = clamp(
      (v - LANDING_MIN_VELOCITY) / (LANDING_FULL_VELOCITY - LANDING_MIN_VELOCITY),
      0,
      1,
    )

    const gain = Math.min(
      LANDING_GAIN_AT_THRESHOLD * Math.pow(v / LANDING_MIN_VELOCITY, LANDING_GAIN_EXP),
      LANDING_GAIN_MAX,
    )

    /*
     * LOWER AND LONGER, which is most of what makes it not a step. The same
     * structure struck by a bigger effective mass rings lower and decays
     * slower; stretching the buffer is exactly that transform. 1.00 at the
     * hand-over so there is no discontinuity there, down to 0.70 — six
     * semitones and 43 % longer — at full weight.
     */
    const rate = (1 - 0.3 * hard) * (0.99 + Math.random() * 0.02)

    // The hollow decks answer a hard arrival. The ground does not.
    const echo = RINGING_SURFACES.has(surface) ? 0.08 + 0.34 * hard : 0

    const delay = Math.max(0, FOOTSTEP_LOOKAHEAD - (event.age && event.age > 0 ? event.age : 0))

    // Scuffier than any footstep: an arrival is not a placed foot. The band
    // choice still goes through `pickVariant`, so "never the same rendering
    // twice in a row" holds across landings and footsteps together.
    const variant = pickVariant(0.55 + 0.45 * hard)
    lastVariant = variant

    let voices = 0
    if (
      engine.playOneShot(FOOTSTEP_BY_STEP_SURFACE[surface], {
        x,
        z,
        gain,
        rate,
        variant,
        delay,
        echo,
        // Both feet, under your own body: dead centre, unlike a step.
        pan: 0,
      })
    ) {
      voices++
      landings++
    } else {
      dropped++
    }

    /*
     * THE TRAILING FOOT. Nobody lands on two feet simultaneously; the gap is
     * tens of milliseconds and it is the single most recognisable thing about
     * the sound of a person arriving, as against an object being dropped. It
     * closes as the arrival gets harder, because a hard landing is a body
     * giving up on placing its feet at all.
     */
    if (v >= LANDING_DOUBLE_VELOCITY) {
      const second = pickVariant(0.55 + 0.45 * hard)
      lastVariant = second
      const side = Math.random() < 0.5 ? -1 : 1
      if (
        engine.playOneShot(FOOTSTEP_BY_STEP_SURFACE[surface], {
          x,
          z,
          gain: gain * (0.42 + 0.18 * hard),
          rate: rate * (1.02 + Math.random() * 0.05),
          variant: second,
          delay: delay + 0.014 + 0.03 * (1 - hard),
          echo: echo * 0.6,
          pan: side * 0.12,
        })
      ) {
        voices++
      } else {
        dropped++
      }
    }

    return voices
  }

  const drain = (source: GaitRig, world: FootPose, surfaceAt: SurfaceProbe): number => {
    const count = Math.min(source.plantCount, source.plants.length)
    for (let i = 0; i < count; i++) {
      const event = source.plants[i]
      if (event) fire(event, world, surfaceAt)
    }
    return count
  }

  return {
    plant(event, world, surfaceAt) {
      return fire(event, world, surfaceAt)
    },

    consumePlants(source, world, surfaceAt) {
      return drain(source, world, surfaceAt)
    },

    land(event, world, surfaceAt) {
      return impact(event, world, surfaceAt)
    },

    setAirborne(flag) {
      airborne = flag === true
    },

    update(dt, pose, surfaceAt) {
      if (!(dt > 0) || !Number.isFinite(dt)) return 0
      // A GC hitch must not fire six steps. The gait's own plant buffer caps
      // at four for the same reason; this stops it ever being asked for more.
      const step = Math.min(dt, 0.1)
      if (stepMute > 0) stepMute = Math.max(0, stepMute - step)
      const speed = Number.isFinite(pose.speed) ? Math.abs(pose.speed) : 0
      // The animator is fed RIG-LOCAL speed — `AvatarRig` divides ground speed
      // by the body's scale — so a 1.62 m avatar covers less ground per local
      // stride. Same conversion here, same cadence.
      updateGaitRig(rig, speed / scale, step, pose.heading)
      lastPhase = rig.phase
      return drain(rig, pose, surfaceAt)
    },

    setAvatarHeight(metres) {
      if (!Number.isFinite(metres) || metres <= 0) return
      scale = Math.max(0.5, metres) / BASE_HEIGHT
    },

    reset() {
      // A fresh rig rather than a reset one: `resetGaitRig` deliberately keeps
      // the phase and the pins where they are, which is right for a body that
      // is already standing somewhere and wrong for "start again from nothing".
      rig = createGaitRig(0)
      lastPhase = rig.phase
      lastVariant = -1
      stepMute = 0
      airborne = false
    },

    stats: () => ({
      steps,
      dropped,
      landings,
      suppressed,
      lastImpact,
      airborne,
      phase: lastPhase,
      stride: rig.params.stride,
      lastSurface,
      lastFoot,
      lastVariant,
    }),
  }
}
