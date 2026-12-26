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
 * WHERE (AT THE OLD SIZE; see MOVED WHEN IT GREW below). The pin, nudged 5.2 m east-south-east to (-67, -134), still in E9 on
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
 * MOVED WHEN IT GREW (2026-12-25). At 2.7x the display's plan is about
 * 32 x 28 m. On the old spot (-67, -134) that ran into the rain tree's crown
 * (31 m round the trunk, rim 9 m up: Santa is now 21.7 m tall), the canal
 * railing, the wish box and the Pappanji photo spot's camera line. The
 * nearest place on the same Tree Side lawn where all of it is clear is 24 m
 * east-south-east, at (-48, -119): every tall part beyond the crown's rim, the
 * plan 1.3 m or more off every other solid and off the photo spot's line.
 * `tests/unit/santaSleigh.test.ts` holds that.
 *
 * SHRUNK AND MOVED LEFT (2026-12-26). The owner, on a ground view with Santa
 * in front and the blue Pappanji behind him: "reduce the red pappanji size
 * because the blue pappanji is not visible", then "red pappanji move some
 * left". At 2.7x Santa's hat (21.7 m) came up to the Pappanji's head (32.8 m,
 * 59 m further back), and Santa's shoulders hid his chest. At 2.0x Santa's hat
 * is 16.1 m, under half the Pappanji (`SANTA_PAPPANJI_RATIO`), and the display
 * moved 1.6 m to the viewer's left (model -x) to (-49.4, -118.3). Left here is
 * straight toward the rain tree, and the sleigh's left side then meets the
 * crown's light curtains, which hang from the lit rim (32-33 m out on this
 * bearing, not the nominal 31) almost to the ground. 1.6 m keeps the sleigh's
 * plan 0.7 m clear of that rim; the shrink takes its left edge in another
 * 2.1 m. Together Santa's right shoulder sits about 3.3 m further left than
 * before, so from the approach his head is left of the Pappanji's chest and
 * the Pappanji stands in the gap between Santa and the reindeer.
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
/** 1.6 m left of the 2.7x spot (-48, -119) as seen from the front; see SHRUNK AND MOVED LEFT. */
const X = -49.4
const Z = -118.3

export const SANTA_DISPLAY = {
  id: 'santaSleigh',
  /** Centre of the sleigh's footprint, world metres. */
  x: X,
  z: Z,
  /** Rotation about +y of a model built facing +z (`stage/site.ts` convention). */
  yaw: bearingToOpeningCamera(X, Z),
  /** Map cell (see `map/grid.ts`). */
  cell: 'F10',
} as const

export const SANTA_LABEL = 'Santa & sleigh'

/* ------------------------------------------------------------ the parts --- */
// Model-frame layout. `geometry.ts` builds to these; the solids are read off
// them, so the two cannot disagree.

/**
 * GROWN 2026-12-25 (the owner: "double its height, and more, very much more").
 * `geometry.ts` draws the display at its old size, Santa's hat about 8 m (the
 * DESIGN UNIT), and scales the whole by this. Everything below is in real
 * metres, already scaled.
 *
 * SHRUNK 2026-12-26 from 2.7 (hat 21.7 m) to 2.0 (hat 16.1 m): the owner,
 * "reduce the red pappanji size because the blue pappanji is not visible".
 * Still twice the old 8 m display. Must keep `SANTA_HEIGHT` at or under
 * `SANTA_PAPPANJI_RATIO` of the Pappanji's height (the tests hold that).
 */
export const SANTA_SCALE = 2.0

/**
 * The most Santa's hat may be, as a share of the Pappanji's full height
 * (`EFFIGY_HEIGHT`, 32.8 m), so the Pappanji reads as the taller figure.
 */
export const SANTA_PAPPANJI_RATIO = 0.55

/** The old display's height, for the record (and the tests): Santa's hat, metres. */
export const OLD_SANTA_HEIGHT = 8.0

const S = SANTA_SCALE

/** The sleigh's plan box, runners, scrolls and bulbs included: centre and half sizes. */
export const SLEIGH_BOX = { x: 0, z: 0.07 * S, hx: 3.0 * S, hz: 3.72 * S } as const

/** Santa's seat line (the front of his belly is about 1.8 design units ahead). */
export const SANTA_Z = -1.0 * S

/** Height of the top of Santa's hat (its pompom's bend), metres, as built. */
export const SANTA_HEIGHT = 8.03 * S

/**
 * The reindeer pair, Rudolph leading on the near side: the pair's centre and
 * its yaw in the model frame, and the plan box round both deer's legs and
 * barrels in the pair's own frame (heads, antlers and reins are overhead).
 */
export const REINDEER = {
  x: 5.3 * S,
  z: 2.4 * S,
  /** Facing (sin, cos) = front-right: side-on to the camera, heads toward it. */
  yaw: Math.PI / 4,
  box: { u: 0, v: -0.08 * S, hu: 1.85 * S, hv: 1.98 * S },
} as const

/** Antler tips, metres above ground, as built. */
export const REINDEER_HEIGHT = 6.5 * S

/**
 * The whole display's plan in the model frame -- sleigh, reindeer, antlers and
 * the grass tufts round them -- for keep-outs and tests.
 */
export const SANTA_FOOTPRINT = { minX: -3.45 * S, maxX: 8.4 * S, minZ: -3.95 * S, maxZ: 6.25 * S } as const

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
    (() => {
      // The pair's box centre, from its own frame into the model frame.
      const c = Math.cos(REINDEER.yaw)
      const s = Math.sin(REINDEER.yaw)
      const b = REINDEER.box
      return box('effigy', REINDEER.x + b.u * c + b.v * s, REINDEER.z - b.u * s + b.v * c, b.hu, b.hv, REINDEER.yaw)
    })(),
  ]
}
