/**
 * THE "I ❤ KOCHI" SIGN: where it stands, which way it faces, how big each
 * letter is, and what of it is solid. No React; the only three.js reached is
 * through `bridgeGeometry`'s constants.
 *
 * The owner, 2026-12-25, with three photos of the city's "I ❤ KOCHI" sign
 * (big chunky red letters, "I" and a red heart on the top row, "KOCHI"
 * below, glowing pink at night) and then a screenshot taken standing on the
 * Rainbow Bridge's Tree Side plaza, looking north, the stair flight on the
 * right and the two planter boxes in the middle: "here place I love Kochi".
 *
 * WHERE. On that plaza: the south-west overlook apron (`marine/overlook`,
 * apron "sw", x 35.2..43.3, z -144.8..-130.4 with the 5.4 m stairs), between
 * the planters' line and the bench that faces the water. Everything is read
 * off the bridge, never typed in:
 *
 *   - east end  1.3 m west of the bridgehead's whole footprint
 *               (`BRIDGEHEAD_FOOTPRINT.south.whole`: the arch's west footing
 *               and the kiosk beside the flight), and never nearer than 2.0 m
 *               to the stair flight's wall (`.walk`). The 1.3 m is a walking
 *               gap: it is the way from the forecourt to the bench that faces
 *               the water, which the sign would otherwise wall off. Today the
 *               footing decides: east end x 39.35, 3.75 m off the 5.4 m
 *               stairs' wall.
 *   - z         6.2 m north of the bridge's south approach foot (z -130.4).
 *               That keeps 2 m of paving in front of the letters before the
 *               park gate's railing returns (z -134.3), and 2.6 m behind
 *               them to the lamp that stands at the bench.
 *
 * The apron is 8.1 m wide and the arch footing and the walking gap take the
 * east 4 m of it, so the sign is sized to stay readable rather than to fill
 * the brief's 2.5-3 m: KOCHI letters 1.55 m tall, the top-row "I" and the
 * heart 1.86 m, 3.5 m to the top of the heart, 6.3 m end to end. Its west
 * 2.2 m runs past the apron's edge onto the park's paved entry at its
 * north-east corner, 0.7 m clear of the hedge behind it and leaving 2.5 m of
 * that entry path open in front of it.
 *
 * The west planter that stood in front of it (`sw-p0`) is dropped by
 * `overlook/site.ts` through `KOCHI_SIGN_CLEAR` below, and its solid with it
 * (both are read from the same list). The east one (`sw-p1`) is clear of the
 * sign and stays.
 *
 * WHICH WAY. It faces SOUTH (+z), straight back down the owner's view: a
 * visitor walking up the promenade to the bridge sees it face on, and the
 * stair and the arch rise behind its right-hand end.
 *
 * NO PLINTH. The letters stand straight on the plaza's paving (the owner
 * dislikes white bases).
 *
 * MODEL FRAME (what `geometry.ts` builds in): metres, y up, the letters' front
 * faces toward +z, +x the viewer's right, y = 0 the ground, x = 0 the middle
 * of the KOCHI row, z = 0 the middle of the letters' depth. World = model
 * rotated by `yaw` about +y and moved to (x, z). World: +x east, +z south.
 */

import { BRIDGE } from '../marine/composition'
import { BRIDGEHEAD_FOOTPRINT, DEFAULT_SPAN, approachFootX } from '../marine/bridge/bridgeGeometry'
import type { Solid } from '../navigation/festivalSolids'

type Vec2 = readonly [number, number]

/* ---------------------------------------------------------- the letters --- */

/** Cap height of the KOCHI row, metres. */
export const ROW_HEIGHT = 1.55
/** Height of the top row: the "I" and the heart. */
export const TOP_HEIGHT = 1.86
/** Space between the KOCHI row's top and the top row's foot. */
export const ROW_GAP = 0.12
/** Space between letters in a row. */
export const LETTER_GAP = 0.14
/** Stroke width of the KOCHI letters (stems, bowls, arms). */
export const STROKE = 0.43
/** Extrusion depth of the letters, before the bevel. */
export const DEPTH = 0.42
/** Bevel, all round each face. */
export const BEVEL = 0.05

export type Glyph = 'K' | 'O' | 'C' | 'H' | 'I' | 'heart'

/** One letter, placed: left edge, foot, width, height (model metres). */
export type PlacedGlyph = {
  readonly glyph: Glyph
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** Letter widths as fractions of their own height: a chunky display face. */
const WIDTH_OF: Record<Glyph, number> = { K: 0.8, O: 0.95, C: 0.86, H: 0.84, I: 0.28, heart: 1.12 }

function layout(): PlacedGlyph[] {
  const bottom: Glyph[] = ['K', 'O', 'C', 'H', 'I']
  const widths = bottom.map((g) => WIDTH_OF[g] * ROW_HEIGHT)
  const total = widths.reduce((sum, w) => sum + w, 0) + LETTER_GAP * (bottom.length - 1)
  const placed: PlacedGlyph[] = []
  let x = -total / 2
  bottom.forEach((glyph, i) => {
    placed.push({ glyph, x, y: 0, width: widths[i], height: ROW_HEIGHT })
    x += widths[i] + LETTER_GAP
  })
  // The top row, left-aligned over the K as in the photo: "I", then the heart
  // over the O and C. The heart's point rests on the O.
  const left = -total / 2
  const topY = ROW_HEIGHT + ROW_GAP
  const iWidth = WIDTH_OF.I * TOP_HEIGHT
  placed.push({ glyph: 'I', x: left + 0.06, y: topY, width: iWidth, height: TOP_HEIGHT })
  const heartWidth = WIDTH_OF.heart * TOP_HEIGHT
  placed.push({ glyph: 'heart', x: left + 0.06 + iWidth + 0.24, y: topY, width: heartWidth, height: TOP_HEIGHT })
  return placed
}

/** Every letter of the sign, in the model frame. */
export const GLYPHS: readonly PlacedGlyph[] = layout()

/** The KOCHI row's width, end to end: the sign's footprint length. */
export const SIGN_WIDTH = (() => {
  const row = GLYPHS.filter((g) => g.y === 0)
  return row[row.length - 1].x + row[row.length - 1].width - row[0].x
})()

/** Full depth front to back, bevels included. */
export const SIGN_DEPTH = DEPTH + 2 * BEVEL

/** Top of the heart, metres above the ground. */
export const SIGN_HEIGHT = Math.max(...GLYPHS.map((g) => g.y + g.height))

/* ---------------------------------------------------------------- where --- */

/** Clear lane kept between the sign's east end and the stair flight's wall, at least. */
export const STAIR_CLEARANCE = 2.0
/** Walking gap between the sign's east end and the arch footing / kiosk. */
export const FOOTING_GAP = 1.3

/** The bridge's south approach foot, where the plaza meets the promenade. */
const SOUTH_FOOT_Z = BRIDGE[1] + approachFootX(DEFAULT_SPAN)

/** Outer face of the stair flight's west wall, world x. */
export const STAIR_WEST_FACE_X = BRIDGEHEAD_FOOTPRINT.south.walk.minX
/** West face of everything the bridge stands on at its south end, world x. */
export const BRIDGEHEAD_WEST_X = BRIDGEHEAD_FOOTPRINT.south.whole.minX

/** The sign's east end, world x. */
export const SIGN_EAST_X = Math.min(STAIR_WEST_FACE_X - STAIR_CLEARANCE, BRIDGEHEAD_WEST_X - FOOTING_GAP)

const X = SIGN_EAST_X - SIGN_WIDTH / 2
const Z = SOUTH_FOOT_Z - 6.2

export const KOCHI_SIGN = {
  id: 'iLoveKochi',
  /** Centre of the KOCHI row's footprint, world metres. */
  x: X,
  z: Z,
  /** Rotation about +y of a model built facing +z. 0: it faces south, down the promenade. */
  yaw: 0,
  /** Map cell (`map/grid.ts`): x 20..40 is J, z -140..-120 is row 9. */
  cell: 'J9',
} as const

export const KOCHI_SIGN_LABEL = 'I ❤ KOCHI'

/** Unit vector the letters face, world (x, z). */
export const KOCHI_SIGN_FACING: Vec2 = [Math.sin(KOCHI_SIGN.yaw), Math.cos(KOCHI_SIGN.yaw)]

/* --------------------------------------------------------------- frames --- */

const COS = Math.cos(KOCHI_SIGN.yaw)
const SIN = Math.sin(KOCHI_SIGN.yaw)

/** A model-frame point, in world metres. Same as three's rotation.y = yaw. */
export function kochiSignToWorld(x: number, z: number): Vec2 {
  return [KOCHI_SIGN.x + x * COS + z * SIN, KOCHI_SIGN.z - x * SIN + z * COS]
}

/** A world point, in the model frame. The exact inverse of `kochiSignToWorld`. */
export function worldToKochiSign(x: number, z: number): Vec2 {
  const dx = x - KOCHI_SIGN.x
  const dz = z - KOCHI_SIGN.z
  return [dx * COS - dz * SIN, dx * SIN + dz * COS]
}

/* ----------------------------------------------------------- keep-outs --- */

/** Paving kept clear in front of the letters, metres: room to stand for a photo. */
export const FRONT_CLEAR = 2.5

/**
 * World rectangle nothing else may furnish: the letters, 0.3 m round them, and
 * FRONT_CLEAR of standing room in front. `overlook/site.ts` drops any planter
 * that touches it. Axis-aligned because the sign is (yaw 0); if it is ever
 * turned, this is the box round the turned footprint.
 */
export const KOCHI_SIGN_CLEAR = (() => {
  const corners = [
    kochiSignToWorld(-SIGN_WIDTH / 2 - 0.3, -SIGN_DEPTH / 2 - 0.3),
    kochiSignToWorld(SIGN_WIDTH / 2 + 0.3, -SIGN_DEPTH / 2 - 0.3),
    kochiSignToWorld(-SIGN_WIDTH / 2 - 0.3, SIGN_DEPTH / 2 + FRONT_CLEAR),
    kochiSignToWorld(SIGN_WIDTH / 2 + 0.3, SIGN_DEPTH / 2 + FRONT_CLEAR),
  ]
  return {
    x0: Math.min(...corners.map((c) => c[0])),
    x1: Math.max(...corners.map((c) => c[0])),
    z0: Math.min(...corners.map((c) => c[1])),
    z1: Math.max(...corners.map((c) => c[1])),
  } as const
})()

/** Does a world rectangle touch `KOCHI_SIGN_CLEAR`? */
export function touchesKochiSign(rect: { x0: number; x1: number; z0: number; z1: number }): boolean {
  const c = KOCHI_SIGN_CLEAR
  return rect.x1 > c.x0 && rect.x0 < c.x1 && rect.z1 > c.z0 && rect.z0 < c.z1
}

/** Is a world point on the letters' footprint (grown by `pad` metres)? */
export function inKochiSign(x: number, z: number, pad = 0): boolean {
  const [u, v] = worldToKochiSign(x, z)
  return Math.abs(u) <= SIGN_WIDTH / 2 + pad && Math.abs(v) <= SIGN_DEPTH / 2 + pad
}

/* --------------------------------------------------------------- solids --- */

/**
 * What of the sign stops a player, in `festivalSolids`' convention: one box
 * round the KOCHI row's footprint. The top row stands on the bottom row, so
 * it adds nothing to the plan; the 14 cm gaps between letters are too narrow
 * to walk through and are closed.
 */
export function kochiSignSolids(): Solid[] {
  return [
    {
      kind: 'box',
      tag: 'wall',
      x: KOCHI_SIGN.x,
      z: KOCHI_SIGN.z,
      hu: SIGN_WIDTH / 2 + 0.02,
      hv: SIGN_DEPTH / 2 + 0.02,
      cu: Math.cos(KOCHI_SIGN.yaw),
      su: -Math.sin(KOCHI_SIGN.yaw),
    },
  ]
}
