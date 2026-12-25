/**
 * The group photo spots: where they are, which way they face, and what a
 * player bumps into there.
 *
 * Plain data with no three.js and no navigation import, so the solver (or a
 * test) can read the frame stands' footprints without pulling in a renderer
 * and without an import cycle back into `navigation/festivalSolids`.
 *
 * Every spot is DERIVED from the landmark it photographs, never typed in, so a
 * landmark that moves takes its photo spot with it:
 *
 *   - bridge    9.5 m south of the Rainbow Bridge's south approach foot, on
 *               the promenade's centreline, looking back half way between the
 *               arch and the I ❤ KOCHI letters on the plaza to its west
 *               (2026-12-25), so the shot has both behind the group. Well
 *               clear of the approach stair. Only the aim moved, not the
 *               standing place, so server/photospots.mjs is unchanged.
 *   - pappanji  on the south bank across the water from the island, a little
 *               east of the figure's axis so the wish box (x = -21) stays out
 *               of the way.
 *   - tree      9.5 m east of the rain tree's trunk, where the line out to
 *               the camera is clear of the stall ring.
 *   - stage     in front of and to the side of the main stage's deck.
 *
 * Measured with `canStand` on 2026-12-24 and held by tests/unit/photospots:
 * every standing area, frame post and camera line is open ground.
 *
 * LAYOUT OF ONE SPOT, looking down, with F the unit vector from the people
 * towards the camera:
 *
 *      landmark  ...  people (x, z)  ->  frame stand (+F * FRAME_OFFSET)  ->  camera
 *
 * The frame is a gate: two posts and a header, open at the bottom, so anyone
 * just walking past goes straight through it.
 */

import { BRIDGE, CHANNEL_SOUTH_BANK_Z, ISLAND_CENTRE, RAIN_TREE as TREE } from '../marine/composition'
import { DEFAULT_SPAN, approachFootX } from '../marine/bridge/bridgeGeometry'
import { STAGE_SITE, siteWorldPosition, stageSiteToWorld } from '../stage/site'
import { KOCHI_SIGN } from '../kochisign/site'

export type PhotoSpotId = 'bridge' | 'pappanji' | 'tree' | 'stage'

export type PhotoSpot = {
  id: PhotoSpotId
  /** Position in PHOTO_SPOTS; this is what travels on the wire. */
  index: number
  /** Short place name for the toast and the caption. */
  name: string
  /** Where the group stands, world metres. */
  x: number
  z: number
  /** Unit vector from the people towards the camera (and the frame). */
  fx: number
  fz: number
  /** Yaw that turns a model built facing +z to face +F. */
  yaw: number
  /** Vertical field of view for the shot, degrees. Wider where the landmark
   *  is tall and close (the Pappanji), tighter where it is far (the bridge). */
  fov: number
  /** Metres above the ground the camera stands at. */
  cameraHeight: number
}

/** Metres from where people stand to the frame stand, towards the camera. */
export const FRAME_OFFSET = 1.3
/** Half the distance between the frame's two posts, centre to centre. */
export const FRAME_HALF_WIDTH = 1.75
/** Height of the post tops; the header board sits above. */
export const FRAME_POST_HEIGHT = 2.95
/** Top of the header board. */
export const FRAME_TOP = 3.5
/** Radius of the painted "Stand here" circle. */
export const MARKER_RADIUS = 1.6
/** The prompt shows inside this distance of the spot. */
export const SPOT_RADIUS = 2.4
/**
 * Slack on top of SPOT_RADIUS for "still in the photo" at the shutter. People
 * shuffle while they pose and a friend's countdown should not drop them for
 * stepping half a metre to make room.
 */
export const SPOT_KEEP_RADIUS = SPOT_RADIUS + 1.4
/** Post collision radius. The posts are 0.14 m square. */
export const POST_RADIUS = 0.14

function spot(
  id: PhotoSpotId,
  index: number,
  name: string,
  x: number,
  z: number,
  landmarkX: number,
  landmarkZ: number,
  fov: number,
  cameraHeight: number,
): PhotoSpot {
  const dx = x - landmarkX
  const dz = z - landmarkZ
  const length = Math.hypot(dx, dz) || 1
  const fx = dx / length
  const fz = dz / length
  return { id, index, name, x, z, fx, fz, yaw: Math.atan2(fx, fz), fov, cameraHeight }
}

const BRIDGE_SOUTH_FOOT_Z = BRIDGE[1] + approachFootX(DEFAULT_SPAN)
const BRIDGE_PEOPLE_Z = BRIDGE_SOUTH_FOOT_Z + 9.5

/**
 * A point to "photograph" from (x, z) that splits the angle between two
 * landmarks: the bisector of the two directions, 10 m out. The camera then
 * looks between them and both sit in the frame.
 */
function between(x: number, z: number, a: readonly [number, number], b: readonly [number, number]): [number, number] {
  const ax = a[0] - x
  const az = a[1] - z
  const bx = b[0] - x
  const bz = b[1] - z
  const la = Math.hypot(ax, az) || 1
  const lb = Math.hypot(bx, bz) || 1
  const mx = ax / la + bx / lb
  const mz = az / la + bz / lb
  const lm = Math.hypot(mx, mz) || 1
  return [x + (mx / lm) * 10, z + (mz / lm) * 10]
}

/** The bridge shot's aim: between the arch and the I ❤ KOCHI letters. */
const BRIDGE_AIM = between(BRIDGE[0], BRIDGE_PEOPLE_Z, BRIDGE, [KOCHI_SIGN.x, KOCHI_SIGN.z])
const STAGE_WORLD = siteWorldPosition(STAGE_SITE)
/** 11 m downstage and 17 m off the centre line to the stage's local -x side:
 *  just outside the audience area (`STAGE_AUDIENCE`, 13 m either side), so the
 *  frame never stands in the crowd, and the shot takes the deck, the roof and
 *  the LED wall at three-quarters. In the stage's own frame, so it follows the
 *  stage if it moves or turns. */
const STAGE_PHOTO_AT = stageSiteToWorld(11, -17)

/** Order is the wire contract: index i on the wire is PHOTO_SPOTS[i].
 *  Append only; KEEP IN LOCKSTEP with PHOTO_SPOT_POSITIONS in server/photospots.mjs. */
export const PHOTO_SPOTS: readonly PhotoSpot[] = [
  spot('bridge', 0, 'Rainbow Bridge', BRIDGE[0], BRIDGE_PEOPLE_Z, BRIDGE_AIM[0], BRIDGE_AIM[1], 46, 1.55),
  spot(
    'pappanji',
    1,
    'Pappanji',
    // 15 m east of the island's axis on the Tree Side bank, 12 m east of the
    // wish box (3 m east of the axis). Moved with the island to E7
    // (2026-12-24); server/photospots.mjs pins it.
    ISLAND_CENTRE[0] + 15,
    CHANNEL_SOUTH_BANK_Z + 4.5,
    ISLAND_CENTRE[0],
    ISLAND_CENTRE[1],
    58,
    1.35,
  ),
  spot('tree', 2, 'Rain Tree', TREE[0] + 9.5, TREE[1], TREE[0], TREE[1], 54, 1.4),
  spot(
    'stage',
    3,
    'Main Stage',
    STAGE_PHOTO_AT[0],
    STAGE_PHOTO_AT[1],
    STAGE_WORLD[0],
    STAGE_WORLD[1],
    48,
    1.5,
  ),
]

export const PHOTO_SPOT_COUNT = PHOTO_SPOTS.length

/** The spot whose standing area holds (x, z), nearest first, or -1. */
export function spotIndexAt(x: number, z: number, radius = SPOT_RADIUS): number {
  let best = -1
  let bestDistance = radius
  for (let i = 0; i < PHOTO_SPOTS.length; i++) {
    const s = PHOTO_SPOTS[i]
    const d = Math.hypot(s.x - x, s.z - z)
    if (d <= bestDistance) {
      best = i
      bestDistance = d
    }
  }
  return best
}

export function distanceToSpot(index: number, x: number, z: number): number {
  const s = PHOTO_SPOTS[index]
  if (s === undefined) return Infinity
  return Math.hypot(s.x - x, s.z - z)
}

/** World position of one of a spot's frame posts; side -1 left, +1 right as
 *  seen from the camera. */
export function framePost(s: PhotoSpot, side: -1 | 1): { x: number; z: number } {
  // The camera looks along -F, so its right is (fz, -fx).
  const cx = s.x + s.fx * FRAME_OFFSET
  const cz = s.z + s.fz * FRAME_OFFSET
  return { x: cx + side * s.fz * FRAME_HALF_WIDTH, z: cz - side * s.fx * FRAME_HALF_WIDTH }
}

export type PhotoSpotSolid = { kind: 'circle'; tag: 'canopy-post'; x: number; z: number; r: number }

/**
 * The frame stands' collision, in `festivalSolids`' circle convention: the two
 * posts of each frame and nothing else. The gate is open at the bottom on
 * purpose, so it never blocks a path; the floor marker is paint.
 */
export function photoSpotSolids(): PhotoSpotSolid[] {
  const solids: PhotoSpotSolid[] = []
  for (const s of PHOTO_SPOTS) {
    for (const side of [-1, 1] as const) {
      const p = framePost(s, side)
      solids.push({ kind: 'circle', tag: 'canopy-post', x: p.x, z: p.z, r: POST_RADIUS })
    }
  }
  return solids
}
