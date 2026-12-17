import { GAIT_PARAM_DAMP, WALK_SPEED, strideLengthFor } from '../world/avatar/body/gait'
import type { AudioEngine } from './AudioEngine'
import { FOOTSTEP_BY_SURFACE, type Surface } from './sources'
import { clamp } from './spatial'

/**
 * THE FEET.
 *
 * Footsteps are the biggest "am I really here" cue a third-person world has,
 * and the one players notice instantly when it is wrong. Two things make it
 * wrong, and this module exists to avoid both:
 *
 *  1. A TIMER. A step every 400 ms while the speed ramps from a stroll to a
 *     sprint reads as a machine, not a body. Steps here are fired on foot
 *     PLANT, from a gait phase advanced by the distance actually travelled.
 *  2. ONE SOUND. A single buffer with a random rate is the classic machine-gun
 *     footstep. Each surface has six independent renderings and the engine
 *     picks one per step (see footstepSynth.ts).
 *
 * HOW THE CADENCE IS KEPT HONEST. The renderer's gait solver
 * (world/avatar/body/gait.ts) advances its cycle by `speed / (2 * stride)`
 * with `stride` eased toward `strideLengthFor(speed)` at `GAIT_PARAM_DAMP`,
 * and plants the right foot as the cycle wraps through 0 and the left as it
 * passes 0.5. This module runs that same arithmetic, with the stride curve and
 * the damping IMPORTED from that module rather than copied, so the step rate
 * is the renderer's step rate by construction at every speed — including
 * through the walk -> jog -> sprint ramp, and including whatever the stride
 * curve is retuned to next.
 *
 * WHAT IT STILL CANNOT DO. It does not know the renderer's *phase*, only its
 * rate: the controller reports position and speed, not heel strikes. So the
 * audio foot and the drawn foot keep the same cadence but may sit a fraction
 * of a step apart, and will drift by a few percent for a very short or very
 * tall avatar unless `setAvatarHeight` is called. Closing that gap takes one
 * line in the controller — see the report.
 */

/* ---- the renderer's gait constants, which this must agree with ---- */

/** Below this the body counts as stopping, and takes one settling step. */
const SETTLE_SPEED = 0.25
/** Cycles per second the gait creeps at while settling. Matches the solver. */
const SETTLE_RATE = 1.05
/** Top speed the controller will ever report, for normalising effort. */
// Imported, not copied: there used to be three literals of this in the tree.
import { SPRINT_SPEED } from '../world/avatar/body/gait'
/** The avatar height the rig is drawn at 1:1. */
const BASE_HEIGHT = 1.7

export interface FootPose {
  readonly x: number
  readonly z: number
  /** Radians. Forward is (-sin heading, 0, -cos heading). */
  readonly heading: number
  /** Ground speed in m/s. */
  readonly speed: number
}

export interface FootstepStats {
  /** Total plants since the page loaded. */
  readonly steps: number
  /** Steps the engine refused (no buffer, or the one-shot budget was full). */
  readonly dropped: number
  readonly phase: number
  readonly stride: number
  readonly lastSurface: Surface
}

export interface Footsteps {
  /**
   * Advance the gait. Call every frame with the avatar's live pose; `dt` is
   * seconds since the last call. Fires zero, one or (after a long frame) two
   * plants. Returns how many it fired.
   */
  readonly update: (dt: number, pose: FootPose, surfaceAt: (x: number, z: number) => Surface) => number
  /** Short or tall avatars take shorter or longer strides. Metres. */
  readonly setAvatarHeight: (metres: number) => void
  /** Start the next stride from a standstill. */
  readonly reset: () => void
  readonly stats: () => FootstepStats
}

export function createFootsteps(engine: AudioEngine): Footsteps {
  // Start from the solver's own step-off phase so the first step of a walk
  // lands where the renderer's does.
  let phase = 0.27
  let stride = strideLengthFor(WALK_SPEED)
  let scale = 1
  let steps = 0
  let dropped = 0
  let lastSurface: Surface = 'grass'
  /** Alternates every plant: a real gait is not perfectly symmetric. */
  let right = true
  /**
   * Whether the one settling step is still owed. A body that stops mid-stride
   * puts the airborne foot down; it does not then keep stepping on the spot,
   * so this is spent on the next plant and only renewed by moving again.
   */
  let settleOwed = false

  const plant = (pose: FootPose, surfaceAt: (x: number, z: number) => Surface): void => {
    // Where the foot actually is: half a track width off the body's centre
    // line, on the side of the foot that is landing. It barely moves the pan
    // at this distance, but it is the difference between the two feet having
    // a position and the sound coming out of the middle of your chest.
    const side = right ? 1 : -1
    const sx = Math.cos(pose.heading) * side * 0.17
    const sz = -Math.sin(pose.heading) * side * 0.17
    const x = pose.x + sx
    const z = pose.z + sz
    const surface = surfaceAt(x, z)
    lastSurface = surface

    // Effort: a stroll puts a fraction of the body weight through the heel, a
    // sprint puts all of it plus some. Drives level and, through the rate, the
    // brightness of the impact.
    const effort = clamp(Math.abs(pose.speed) / SPRINT_SPEED, 0, 1)
    const gain = 0.4 + 0.75 * effort
    // Heavier steps read lower. The random part is small on purpose: the
    // variants already carry most of the variety, and a wide rate spread makes
    // the ground sound like it is changing under you.
    const rate = (right ? 1.0 : 0.965) * (1 - 0.07 * effort) * (0.97 + Math.random() * 0.06)

    const ok = engine.playOneShot(FOOTSTEP_BY_SURFACE[surface], {
      x,
      z,
      gain,
      rate,
      // Your own feet are not a distant sound source: they are placed, but
      // only just. ±0.1 is audible on headphones and invisible on a phone.
      pan: side * 0.1,
    })
    if (ok) steps++
    else dropped++
    right = !right
  }

  return {
    update(dt, pose, surfaceAt) {
      if (!(dt > 0) || !Number.isFinite(dt)) return 0
      const step = Math.min(dt, 0.1) // a GC hitch must not fire six steps
      const speed = Number.isFinite(pose.speed) ? Math.abs(pose.speed) : 0
      // The animator is fed rig-local speed, so a 1.62 m avatar covers less
      // ground per local stride. Same conversion, same cadence.
      const localSpeed = speed / scale

      const target = strideLengthFor(localSpeed)
      stride += (target - stride) * (1 - Math.exp(-GAIT_PARAM_DAMP * step))

      let cycles = (localSpeed / (2 * Math.max(0.05, stride))) * step
      if (localSpeed < SETTLE_SPEED) {
        // Stopping mid-stride leaves a foot in the air, which a person does
        // not do: they put it down, once. The solver creeps the cycle on to
        // get there; we creep with it to the next plant and then stop, rather
        // than ticking over on the spot forever.
        if (!settleOwed) return 0
        cycles = Math.max(cycles, SETTLE_RATE * step)
      } else {
        settleOwed = true
      }
      if (cycles <= 0) return 0

      let fired = 0
      // Walk the phase forward in plant-sized pieces so a long frame fires
      // every plant it contains, in order, instead of swallowing them.
      let remaining = cycles
      while (remaining > 0 && fired < 4) {
        const next = phase < 0.5 ? 0.5 : 1
        const toNext = next - phase
        if (remaining < toNext) {
          phase += remaining
          remaining = 0
          break
        }
        remaining -= toNext
        phase = next >= 1 ? 0 : 0.5
        // Crossing 0 plants the right foot, crossing 0.5 the left. Which one
        // is which is cosmetic; that they alternate is not.
        plant(pose, surfaceAt)
        fired++
        if (localSpeed < SETTLE_SPEED) {
          settleOwed = false
          break
        }
      }
      if (phase >= 1) phase -= Math.floor(phase)
      return fired
    },

    setAvatarHeight(metres) {
      if (!Number.isFinite(metres) || metres <= 0) return
      scale = Math.max(0.5, metres) / BASE_HEIGHT
    },

    reset() {
      phase = 0.27
      stride = strideLengthFor(WALK_SPEED)
      right = true
      settleOwed = false
    },

    stats: () => ({ steps, dropped, phase, stride, lastSurface }),
  }
}
