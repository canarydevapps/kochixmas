/**
 * THE WATCHERS: people who come to the route edge to see the parade, and go
 * again when it has passed.
 *
 * TWENTY, which is modest on purpose: the walking crowd is 88 people for the
 * whole land (`crowd/index.DEFAULT_COUNT`) and gives seven of them real bodies
 * at once (`people/crowdBridge.REAL_BUDGET`). The watchers are real people
 * too (`people/standIns`, the same GPU-skinned figures and clips), drawn only
 * within `WATCHER_DRAW_RADIUS` of the camera and only from three figure types,
 * so they cost at most four draw calls and nothing at all between parades.
 *
 * EVERYTHING IS A FUNCTION OF THE CLOCK, like the parade: each watcher walks
 * in from six metres back during the gathering minute, stands at the edge
 * (idle, chatting, on the phone) and cheers, claps or waves while the column
 * is passing them, then drifts off after the tail has gone. Two players
 * standing side by side see the same person clapping at the same moment.
 *
 * Spots are on both sides of the loop: outside it, and in its middle (the
 * infield), at 3.4 m from the centreline, which leaves 1.8 m between a
 * watcher and the side of the widest float.
 */

import { COLUMN_LENGTH, PARADE_SCHEDULE, WATCHER_COUNT } from './config'
import { headDistance } from './column'
import { createPathSample, samplePath } from './route'
import { PARADE_DURATION_S, type ParadeState } from './schedule'

/** Metres from the route's centreline to where a watcher stands. */
export const WATCHER_OFFSET = 3.4
/** How far back from their spot a watcher walks in from (and back out to), metres. */
export const WATCHER_APPROACH = 6
const WALK_SPEED = 1.1

export type WatcherSpot = {
  /** Where they stand, world. */
  x: number
  z: number
  /** Facing the route. */
  yaw: number
  /** Metres along the path of the point they are watching. */
  s: number
  /** Where they walk in from and back out to, world. */
  fromX: number
  fromZ: number
  /** Seconds after the gathering starts that this one sets off. */
  setOff: number
  /** Seconds after the parade ends that this one leaves. */
  leaveAfter: number
}

/**
 * [s along the path, side]: +1 is the infield (the marchers' left, all the way
 * round), -1 outside. Chosen against the frontage: the east side's outside
 * spots are only in the gap between the first and second stall runs.
 */
const SPOTS: readonly (readonly [number, number])[] = [
  // East side, outside: the gap between stall runs (z -95 .. -83).
  [64, -1], [70, -1], [76, -1],
  // East side, infield.
  [50, 1], [59, 1], [68, 1], [79, 1],
  // North end, outside (towards the canopies).
  [95, -1], [100, -1],
  // West side, outside (towards the carnival, which is 10 m further on).
  [110, -1], [117, -1], [124, -1], [131, -1], [138, -1], [145, -1], [152, -1], [158, -1],
  // West side, infield.
  [120, 1], [134, 1], [148, 1],
]

function hash01(i: number, salt: number): number {
  const v = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453
  return v - Math.floor(v)
}

function build(): WatcherSpot[] {
  const p = createPathSample()
  return SPOTS.slice(0, WATCHER_COUNT).map(([s, side], i) => {
    samplePath(s, p)
    // The marchers' left is (tz, -tx).
    const lx = p.tz * side
    const lz = -p.tx * side
    const x = p.x + lx * WATCHER_OFFSET
    const z = p.z + lz * WATCHER_OFFSET
    return {
      x,
      z,
      // Face back towards the route: the model's +z onto (-lx, -lz).
      yaw: Math.atan2(-lx, -lz),
      s,
      fromX: x + lx * WATCHER_APPROACH,
      fromZ: z + lz * WATCHER_APPROACH,
      setOff: 4 + hash01(i, 1) * (PARADE_SCHEDULE.gatherS - 20),
      leaveAfter: 2 + hash01(i, 2) * 25,
    }
  })
}

export const WATCHER_SPOTS: readonly WatcherSpot[] = build()

const CALM = ['idle', 'talk', 'idle2', 'phone', 'idle', 'photo'] as const
const EXCITED = ['cheer', 'clap', 'wave', 'cheer2', 'clap', 'photo'] as const

export type WatcherPose = {
  visible: boolean
  x: number
  z: number
  yaw: number
  clip: string
}

export function createWatcherPose(): WatcherPose {
  return { visible: false, x: 0, z: 0, yaw: 0, clip: 'idle' }
}

/**
 * Where watcher `i` is and what they are doing, for the parade `state` is
 * about. Allocates nothing.
 */
export function poseWatcher(i: number, state: ParadeState, out: WatcherPose): WatcherPose {
  const w = WATCHER_SPOTS[i]
  // Seconds relative to the parade this is about: the one on, or the next.
  const sinceStart = state.active ? state.elapsedS : -state.untilNextS
  const sinceEnd = sinceStart - PARADE_DURATION_S
  // A watcher still drifting off after the last parade.
  const leaving = !state.active ? state.elapsedS - PARADE_DURATION_S : sinceEnd
  const walk = WATCHER_APPROACH / WALK_SPEED
  out.visible = false

  if (!state.active && leaving >= w.leaveAfter && leaving < w.leaveAfter + walk) {
    // Walking away.
    const u = (leaving - w.leaveAfter) / walk
    out.visible = true
    out.x = w.x + (w.fromX - w.x) * u
    out.z = w.z + (w.fromZ - w.z) * u
    out.yaw = Math.atan2(w.fromX - w.x, w.fromZ - w.z)
    out.clip = 'walk'
    return out
  }
  if (!state.active && leaving >= 0 && leaving < w.leaveAfter) {
    // Lingering a moment after the tail has gone.
    out.visible = true
    out.x = w.x
    out.z = w.z
    out.yaw = w.yaw
    out.clip = CALM[i % CALM.length]
    return out
  }

  const gather = sinceStart + PARADE_SCHEDULE.gatherS
  if (!state.active && gather < w.setOff) return out
  if (!state.active && gather < w.setOff + walk) {
    // Walking in.
    const u = (gather - w.setOff) / walk
    out.visible = true
    out.x = w.fromX + (w.x - w.fromX) * u
    out.z = w.fromZ + (w.z - w.fromZ) * u
    out.yaw = Math.atan2(w.x - w.fromX, w.z - w.fromZ)
    out.clip = 'walk'
    return out
  }
  if (!state.active && gather < 0) return out

  out.visible = true
  out.x = w.x
  out.z = w.z
  out.yaw = w.yaw
  // Excited while any of the column is within a few metres of their point.
  const head = state.active ? headDistance(state.elapsedS) : -1
  const passing = state.active && w.s <= head + 10 && w.s >= head - COLUMN_LENGTH - 4
  // A different reaction every ~7 s, so a row of watchers is not in unison.
  const beat = Math.floor((sinceStart + hash01(i, 3) * 7) / 7)
  const pick = Math.floor(hash01(i, 4 + beat) * 6)
  out.clip = passing ? EXCITED[pick] : CALM[(i + beat) % CALM.length]
  return out
}
