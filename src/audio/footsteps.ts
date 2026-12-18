import {
  SPRINT_SPEED,
  createGaitRig,
  updateGaitRig,
  type FootPlant,
  type GaitRig,
} from '../world/avatar/body/gait'
import { BASE_HEIGHT } from '../world/avatar/body/skeleton'
import type { AudioEngine } from './AudioEngine'
import { FOOTSTEP_SCUFF_FIRST, FOOTSTEP_VARIANTS } from './footstepSynth'
import { FOOTSTEP_BY_SURFACE, type Surface } from './sources'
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

export interface FootPose {
  readonly x: number
  readonly z: number
  /** Radians. Forward is (-sin heading, 0, -cos heading). */
  readonly heading: number
  /** Ground speed in m/s. */
  readonly speed: number
}

/** All this module needs of the engine, so a test can stand in for it. */
export type FootstepSink = Pick<AudioEngine, 'playOneShot'>

/** What is underfoot at a world point. `site.surfaceAt` is the one in use. */
export type SurfaceProbe = (x: number, z: number) => Surface

export interface FootstepStats {
  /** Total plants since the page loaded. */
  readonly steps: number
  /** Steps the engine refused (muted, no buffer, or the one-shot budget). */
  readonly dropped: number
  /** Cycle phase of the stand-alone rig, or of the last plant consumed. */
  readonly phase: number
  readonly stride: number
  readonly lastSurface: Surface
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
  let lastSurface: Surface = 'grass'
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

    // A stroll puts a fraction of the body weight through the heel; a sprint
    // puts all of it and then some. 0.34 -> 1.16 is about 11 dB, which is
    // roughly the real range between walking and running past a microphone.
    // The left foot is a touch lighter than the right, as almost everybody's
    // is, and the per-step jitter keeps two steps from matching exactly.
    const gain =
      (0.34 + 0.82 * impact) * (right ? 1 : 0.97) * (0.95 + Math.random() * 0.1)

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

    const ok = engine.playOneShot(FOOTSTEP_BY_SURFACE[surface], {
      x,
      z,
      gain,
      rate,
      variant,
      // Sub-frame correction: see FOOTSTEP_LOOKAHEAD. `age` is how long BEFORE the end
      // of the frame the foot landed, so a late plant waits less.
      delay: Math.max(0, FOOTSTEP_LOOKAHEAD - (event.age > 0 ? event.age : 0)),
      // Your own feet are not a distant sound source: they are placed, but
      // only just. ±0.1 is audible on headphones and invisible on a phone.
      pan: side * 0.1,
    })
    if (ok) steps++
    else dropped++
    return ok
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

    update(dt, pose, surfaceAt) {
      if (!(dt > 0) || !Number.isFinite(dt)) return 0
      // A GC hitch must not fire six steps. The gait's own plant buffer caps
      // at four for the same reason; this stops it ever being asked for more.
      const step = Math.min(dt, 0.1)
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
    },

    stats: () => ({
      steps,
      dropped,
      phase: lastPhase,
      stride: rig.params.stride,
      lastSurface,
      lastFoot,
      lastVariant,
    }),
  }
}
