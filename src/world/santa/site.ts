/**
 * THE SANTA SLEIGH DISPLAY: where it stands, which way it faces, and what of
 * it is solid. No three.js, no React.
 *
 * The owner, 2026-12-25, with two photos of a Kochi street display (a giant
 * seated Santa in a cream-and-gold sleigh, a tall reindeer harnessed in front,
 * a low white picket fence on the grass) and a pin on the aerial map at
 * "E9 x -72.0 · z -132.2": "put this static decor in the area here, facing to
 * this view, visible". "This view" is the opening camera (`openingView.ts`).
 *
 * WHERE. The pin, nudged 5.2 m east-south-east to (-67, -134), still in E9 on
 * Tree Side (land 1), on the grass between the rain tree's stall ring
 * (z ~ -125, x -82 and west) and the canal's south bank (z -145), across the
 * water from the Pappanji. On the pin itself Santa sat 29.6 m from the rain
 * tree's trunk, right under the rim of its 31 m crown (`raintree/crown.ts`,
 * rim 9 m up): his hat in the leaves, and the crown's edge cutting his left
 * side out of the opening shot. Here he is 33.8 m out, clear of it; only the
 * low front of the sleigh runs under the rim, 9 m up. The sleigh's back is
 * 4 m off the wish box (-67, -141.6), the reindeer well clear of the Pappanji
 * photo spot's frame posts (-56, -139), and 7 m of grass is left along the
 * bank. `tests/unit/santaSleigh.test.ts` holds all of that.
 *
 * NO FENCE, NO PLINTH (the owner on the aerial map, 2026-12-25: "not need this
 * boundary, and the ground white, I want put in ground grass"). The sleigh's
 * runners and the reindeer's hooves stand straight on the grass at y 0, with a
 * few darker trampled tufts round them; only the sleigh and the reindeer are
 * solid.
 *
 * WHICH WAY. The model is built facing +z (Santa's front) and turned by
 * `bearingToOpeningCamera`, so Santa looks straight down the opening shot.
 * The reindeer stands ahead and to Santa's left -- the viewer's RIGHT -- turned
 * 45 degrees to show its side and antlers, as in the photo, and so it never
 * stands in front of him. From the opening camera that puts the display just
 * left of the Pappanji's island, with the reindeer between the two.
 *
 * MODEL FRAME (what `geometry.ts` builds in): metres, y up, +z toward the
 * opening camera, +x the viewer's right. World = model rotated by `yaw` about
 * +y and moved to (x, z). World metres: +x east, +z south.
 */

import { bearingToOpeningCamera } from '../openingView'
import type { Solid } from '../navigation/festivalSolids'

type Vec2 = readonly [number, number]

/** The owner's pin was (-72, -132.2); see WHERE above for the nudge. */
export const SANTA_PIN: Vec2 = [-72, -132.2]
const X = -67
const Z = -134

export const SANTA_DISPLAY = {
  id: 'santaSleigh',
  /** Centre of the sleigh's footprint, world metres. */
  x: X,
  z: Z,
  /** Rotation about +y of a model built facing +z (`stage/site.ts` convention). */
  yaw: bearingToOpeningCamera(X, Z),
  /** Map cell (see `map/grid.ts`). */
  cell: 'E9',
} as const

export const SANTA_LABEL = 'Santa & sleigh'

/* ------------------------------------------------------------ the parts --- */
// Model-frame layout. `geometry.ts` builds to these; the solids are read off
// them, so the two cannot disagree.

/** The sleigh's plan box, runners and curls included: centre and half sizes. */
export const SLEIGH_BOX = { x: 0, z: -0.25, hx: 2.75, hz: 3.75 } as const

/** Santa's seat line (the front of his torso is at about z = 0.2). */
export const SANTA_Z = -1.0

/** Height of the top of Santa's hat, metres, as built. */
export const SANTA_HEIGHT = 8.0

/** The reindeer: where its body centre stands, and its own yaw in the model frame. */
export const REINDEER = {
  x: 5.4,
  z: 2.2,
  /** Facing (sin, cos) = front-right: side-on to the camera, head toward it. */
  yaw: Math.PI / 4,
  /** Leg stance in its own frame: half spacing across, half spacing along. */
  legHalfX: 0.45,
  legHalfZ: 1.25,
  /** Plan box round the four legs and the barrel above them. */
  hx: 0.75,
  hz: 1.75,
} as const

/** Antler tips, metres above ground, as built. */
export const REINDEER_HEIGHT = 6.0

/**
 * The whole display's plan in the model frame -- sleigh, reindeer, antlers and
 * the grass tufts round them -- for keep-outs and tests.
 */
export const SANTA_FOOTPRINT = { minX: -3.4, maxX: 8.8, minZ: -4.5, maxZ: 6.2 } as const

/* --------------------------------------------------------------- frames --- */

const COS = Math.cos(SANTA_DISPLAY.yaw)
const SIN = Math.sin(SANTA_DISPLAY.yaw)

/** A model-frame point, in world metres. Same as three's rotation.y = yaw. */
export function santaToWorld(x: number, z: number): Vec2 {
  return [SANTA_DISPLAY.x + x * COS + z * SIN, SANTA_DISPLAY.z - x * SIN + z * COS]
}

/** A world point, in the model frame. The exact inverse of `santaToWorld`. */
export function worldToSanta(x: number, z: number): Vec2 {
  const dx = x - SANTA_DISPLAY.x
  const dz = z - SANTA_DISPLAY.z
  return [dx * COS - dz * SIN, dx * SIN + dz * COS]
}

/** Is a world point on the display's plan (grown by `pad` metres)? */
export function inSantaDisplay(x: number, z: number, pad = 0): boolean {
  const [u, v] = worldToSanta(x, z)
  const f = SANTA_FOOTPRINT
  return u >= f.minX - pad && u <= f.maxX + pad && v >= f.minZ - pad && v <= f.maxZ + pad
}

/* --------------------------------------------------------------- solids --- */

/** A model-frame box as a `festivalSolids` oriented box. */
function box(tag: Solid['tag'], x: number, z: number, hx: number, hz: number, turn = 0): Solid {
  const [wx, wz] = santaToWorld(x, z)
  // Model +x in world is (cos yaw, -sin yaw); a box turned `turn` more within
  // the model is turned yaw + turn in the world.
  const a = SANTA_DISPLAY.yaw + turn
  return { kind: 'box', tag, x: wx, z: wz, hu: hx, hv: hz, cu: Math.cos(a), su: -Math.sin(a) }
}

/**
 * What of the display stops a player, in `festivalSolids`' convention: the
 * sleigh's whole plan and the reindeer's legs and barrel. Santa sits inside
 * the sleigh's box; the reins are overhead.
 */
export function santaDisplaySolids(): Solid[] {
  return [
    box('effigy', SLEIGH_BOX.x, SLEIGH_BOX.z, SLEIGH_BOX.hx, SLEIGH_BOX.hz),
    box('effigy', REINDEER.x, REINDEER.z, REINDEER.hx, REINDEER.hz, REINDEER.yaw),
  ]
}
