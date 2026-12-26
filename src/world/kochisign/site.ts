/**
 * THE "I ❤ KOCHI" SIGNS: where they stand, which way they face, how big each
 * letter is, and what of them is solid. No React; the only three.js reached is
 * through `bridgeGeometry`'s constants.
 *
 * TWO SIGNS, ONE MODEL. `KOCHI_SIGN` on the Tree Side plaza (below) and its
 * twin `KOCHI_SIGN_NORTH` on the north bank's plaza across the channel, the
 * same letters at a second transform (`KOCHI_SIGNS`). Everything below that is
 * about the model frame holds for both.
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
import {
  BRIDGEHEAD_FOOTPRINT,
  DECK_WORLD_Y,
  DEFAULT_SPAN,
  WALKWAY_EDGE_CLEARANCE,
  approachFootX,
  deckRailZ,
  postStations,
} from '../marine/bridge/bridgeGeometry'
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
/** The bridge's north approach foot, where the far bank's plaza meets its paving. */
const NORTH_FOOT_Z = BRIDGE[1] - approachFootX(DEFAULT_SPAN)

/** How far in from its approach foot each sign stands, toward the water. */
export const FOOT_SETBACK = 6.2

/** Outer face of the stair flight's west wall, world x. */
export const STAIR_WEST_FACE_X = BRIDGEHEAD_FOOTPRINT.south.walk.minX
/** West face of everything the bridge stands on at its south end, world x. */
export const BRIDGEHEAD_WEST_X = BRIDGEHEAD_FOOTPRINT.south.whole.minX

/** The sign's east end, world x. */
export const SIGN_EAST_X = Math.min(STAIR_WEST_FACE_X - STAIR_CLEARANCE, BRIDGEHEAD_WEST_X - FOOTING_GAP)

/** Where one sign stands: centre of the KOCHI row's footprint, world metres, and its turn. */
export type KochiSignPlace = {
  readonly id: string
  readonly x: number
  readonly z: number
  /** Rotation about +y of a model built facing +z. */
  readonly yaw: number
  /** Map cell (`map/grid.ts`). */
  readonly cell: string
  /** World y of the letters' foot. Omitted: the ground, 0. */
  readonly y?: number
  /** Uniform scale of the model. Omitted: 1, full size. */
  readonly scale?: number
}

export const KOCHI_SIGN = {
  id: 'iLoveKochi',
  /** Centre of the KOCHI row's footprint, world metres. */
  x: SIGN_EAST_X - SIGN_WIDTH / 2,
  z: SOUTH_FOOT_Z - FOOT_SETBACK,
  /** Rotation about +y of a model built facing +z. 0: it faces south, down the promenade. */
  yaw: 0,
  /** Map cell (`map/grid.ts`): x 20..40 is J, z -140..-120 is row 9. */
  cell: 'J9',
} as const satisfies KochiSignPlace

/**
 * THE SECOND SIGN, on the far bank (the owner, 2026-12-25, with a night
 * screenshot of the north bridgehead's west plaza, the stair on the left, the
 * three bollard lamps along the water parapet and the canal beyond: "show I
 * love Kochi, the same exact one, here also, in front, clearly visible").
 *
 * The same letters, the same size, drawn from the same merged geometry: the
 * first sign mirrored across the channel. The north bridgehead is the south
 * one turned about the deck centre (`BRIDGEHEAD_FOOTPRINT.north` has the same
 * x faces; only the kiosk is south-only), so every clearance the first sign
 * keeps it keeps here too:
 *
 *   - east end  the same x: 2.0 m+ off the stair flight's west wall and the
 *               same 1.3 m walking gap to the arch's west footing, the way
 *               from the north forecourt to the bench that faces the water.
 *   - z         FOOT_SETBACK in from the north approach foot (z -185.6), so
 *               the side opening of the north flight (z -184.6..-187.8) is
 *               5 m in front of it and wide open.
 *
 * WHICH WAY. It faces NORTH (yaw PI), toward the plaza's approach: a visitor
 * coming off the north stair and round onto the plaza, or walking out to the
 * water from the north bank, reads it head-on, with the canal, the bollard
 * lamps and the bridge's arch behind it.
 */
export const KOCHI_SIGN_NORTH = {
  id: 'iLoveKochiNorth',
  x: SIGN_EAST_X - SIGN_WIDTH / 2,
  z: NORTH_FOOT_Z + FOOT_SETBACK,
  yaw: Math.PI,
  /** x 20..40 is J; z -180..-160 is row 7. */
  cell: 'J7',
} as const satisfies KochiSignPlace

/** Every I ❤ KOCHI sign, in draw order. Both are the same model at two transforms. */
export const KOCHI_SIGNS: readonly KochiSignPlace[] = [KOCHI_SIGN, KOCHI_SIGN_NORTH]

/* ------------------------------------------------- the one on the bridge --- */

/**
 * THE THIRD SIGN: a very small one on the Rainbow Bridge's railing (the owner,
 * 2026-12-26, with a view from the deck looking west down the canal, Santa on
 * the left and the Pappanji on the right, and a crop of one railing bay right
 * of the middle, the bay a scarecrow on the far bank shows through: "I want
 * small, very small I love Kochi here too, in bridge, this shared exact area").
 *
 * WHICH BAY. The WEST rail (the view looks west), in the third bay north of
 * the mid-span bay: posts 3 and 4 north of the deck centre, local x about
 * 3.1..4.4, world z about -161.1..-162.4. Read off the screenshot: the post
 * pitch there is 195 px, the view's centre falls in the mid-span bay, and the
 * cropped bay is the third one right of it. Taken from `postStations`, never
 * typed in, so it follows the posts if the deck changes.
 *
 * HOW SMALL. The same model at `BRIDGE_SIGN_SCALE`: 1.01 m end to end, 0.56 m
 * to the top of the heart, the KOCHI letters 25 cm. That is what fits one bay:
 * the posts stand 1.25 m apart and leave 1.13 m clear between their fins.
 *
 * WHERE IN THE BAY. Its foot on the line of the lowest rail tube (0.42 m up
 * off the deck), its top under the hand rail (1.05 m); centred between the two
 * posts; its BACK against the rail tubes and its FRONT flush with the edge of
 * the clear walkway (`deckClearHalfWidthAt`, which is also the inner face of
 * the deck rail's solid). So it never narrows the walkway, needs no solid of
 * its own (the railing's own capsule already covers its whole footprint),
 * and sits above the deck, nowhere near the boats' clearance under it.
 *
 * WHICH WAY. Square to the rail, facing in across the deck (about east): read
 * head-on by people walking on the bridge and by the owner's view from the
 * deck. Not at the aerial opening camera: from the bridge that bearing runs
 * along the rail, which would show the letters edge-on.
 */
export const BRIDGE_SIGN_SCALE = 0.16

/** Which side of the deck the bridge sign is on: -1, the west rail (bridge-local -z). */
const BRIDGE_SIGN_SIDE = -1 as const
/** Which bay north of the mid-span bay: the third. */
const BRIDGE_SIGN_BAY = 3

/** Bridge-local (x along the deck, z across it) to world (x, z). The bridge is turned PI/2. */
function bridgeToWorld(x: number, z: number): Vec2 {
  return [BRIDGE[0] + z, BRIDGE[1] - x]
}

/** The two posts either side of the bay, bridge-local x, south one first. */
export const BRIDGE_SIGN_POSTS: readonly [number, number] = (() => {
  const xs = postStations(DEFAULT_SPAN)
    .filter(([, side]) => side === BRIDGE_SIGN_SIDE)
    .map(([x]) => x)
    .sort((a, b) => a - b)
  const firstNorth = xs.findIndex((x) => x > 0)
  return [xs[firstNorth + BRIDGE_SIGN_BAY - 1], xs[firstNorth + BRIDGE_SIGN_BAY]]
})()

/** Height of the bridge sign's foot above the deck's walking surface: the lowest rail tube. */
export const BRIDGE_SIGN_FOOT = 0.42

export const KOCHI_SIGN_BRIDGE = (() => {
  const [a, b] = BRIDGE_SIGN_POSTS
  const mid = (a + b) / 2
  // The rail line at the bay's two posts and its middle, world.
  const pa = bridgeToWorld(a, BRIDGE_SIGN_SIDE * deckRailZ(a))
  const pb = bridgeToWorld(b, BRIDGE_SIGN_SIDE * deckRailZ(b))
  const pm = bridgeToWorld(mid, BRIDGE_SIGN_SIDE * deckRailZ(mid))
  // Inward normal: square to the chord between the posts, toward the deck's axis.
  const tx = pb[0] - pa[0]
  const tz = pb[1] - pa[1]
  const tl = Math.hypot(tx, tz)
  let nx = -tz / tl
  let nz = tx / tl
  if (nx * (BRIDGE[0] - pm[0]) + nz * (BRIDGE[1] - pm[1]) < 0) {
    nx = -nx
    nz = -nz
  }
  // Front face on the clear walkway's edge, half a rail clearance in from the
  // rail line; the centre is half the letters' depth behind that.
  const inset = WALKWAY_EDGE_CLEARANCE / 2 - (SIGN_DEPTH * BRIDGE_SIGN_SCALE) / 2
  return {
    id: 'iLoveKochiBridge',
    x: pm[0] + nx * inset,
    z: pm[1] + nz * inset,
    y: DECK_WORLD_Y + BRIDGE_SIGN_FOOT,
    yaw: Math.atan2(nx, nz),
    scale: BRIDGE_SIGN_SCALE,
    /** x 40..60 is K; z -180..-160 is row 7. */
    cell: 'K7',
  } as const satisfies KochiSignPlace
})()

/**
 * Every sign the letters mesh draws: the two full-size ones and the small one
 * on the bridge rail. Only the two on the ground get a glow pool and a solid.
 */
export const KOCHI_SIGNS_DRAWN: readonly KochiSignPlace[] = [...KOCHI_SIGNS, KOCHI_SIGN_BRIDGE]

export const KOCHI_SIGN_LABEL = 'I ❤ KOCHI'

/** Unit vector a sign's letters face, world (x, z). */
export function kochiSignFacing(sign: KochiSignPlace): Vec2 {
  return [Math.sin(sign.yaw), Math.cos(sign.yaw)]
}

/** Unit vector the (first) sign's letters face, world (x, z). */
export const KOCHI_SIGN_FACING: Vec2 = kochiSignFacing(KOCHI_SIGN)

/* --------------------------------------------------------------- frames --- */

/** A model-frame point of `sign`, in world metres. Same as three's rotation.y = yaw. */
export function signToWorld(sign: KochiSignPlace, x: number, z: number): Vec2 {
  const c = Math.cos(sign.yaw)
  const n = Math.sin(sign.yaw)
  return [sign.x + x * c + z * n, sign.z - x * n + z * c]
}

/** A world point, in `sign`'s model frame. The exact inverse of `signToWorld`. */
export function worldToSign(sign: KochiSignPlace, x: number, z: number): Vec2 {
  const c = Math.cos(sign.yaw)
  const n = Math.sin(sign.yaw)
  const dx = x - sign.x
  const dz = z - sign.z
  return [dx * c - dz * n, dx * n + dz * c]
}

/** A model-frame point of the first sign, in world metres. */
export function kochiSignToWorld(x: number, z: number): Vec2 {
  return signToWorld(KOCHI_SIGN, x, z)
}

/** A world point, in the first sign's model frame. The exact inverse of `kochiSignToWorld`. */
export function worldToKochiSign(x: number, z: number): Vec2 {
  return worldToSign(KOCHI_SIGN, x, z)
}

/* ----------------------------------------------------------- keep-outs --- */

/** Paving kept clear in front of the letters, metres: room to stand for a photo. */
export const FRONT_CLEAR = 2.5

/** A world rectangle, axis-aligned. */
export type PlanRect = { readonly x0: number; readonly x1: number; readonly z0: number; readonly z1: number }

/**
 * World rectangle nothing else may furnish round one sign: the letters, 0.3 m
 * round them, and FRONT_CLEAR of standing room in front. `overlook/site.ts`
 * drops any planter that touches it. The box round the turned footprint, so
 * it holds at any yaw (both signs are square to the axes today).
 */
export function kochiSignClear(sign: KochiSignPlace): PlanRect {
  const corners = [
    signToWorld(sign, -SIGN_WIDTH / 2 - 0.3, -SIGN_DEPTH / 2 - 0.3),
    signToWorld(sign, SIGN_WIDTH / 2 + 0.3, -SIGN_DEPTH / 2 - 0.3),
    signToWorld(sign, -SIGN_WIDTH / 2 - 0.3, SIGN_DEPTH / 2 + FRONT_CLEAR),
    signToWorld(sign, SIGN_WIDTH / 2 + 0.3, SIGN_DEPTH / 2 + FRONT_CLEAR),
  ]
  return {
    x0: Math.min(...corners.map((c) => c[0])),
    x1: Math.max(...corners.map((c) => c[0])),
    z0: Math.min(...corners.map((c) => c[1])),
    z1: Math.max(...corners.map((c) => c[1])),
  }
}

/** The first sign's keep-out. */
export const KOCHI_SIGN_CLEAR: PlanRect = kochiSignClear(KOCHI_SIGN)
/** Every sign's keep-out, in `KOCHI_SIGNS` order. */
export const KOCHI_SIGN_CLEARS: readonly PlanRect[] = KOCHI_SIGNS.map(kochiSignClear)

/** Does a world rectangle touch any sign's keep-out? */
export function touchesKochiSign(rect: { x0: number; x1: number; z0: number; z1: number }): boolean {
  return KOCHI_SIGN_CLEARS.some((c) => rect.x1 > c.x0 && rect.x0 < c.x1 && rect.z1 > c.z0 && rect.z0 < c.z1)
}

/** Is a world point on one sign's letters' footprint (grown by `pad` metres)? */
export function onKochiSign(sign: KochiSignPlace, x: number, z: number, pad = 0): boolean {
  const [u, v] = worldToSign(sign, x, z)
  return Math.abs(u) <= SIGN_WIDTH / 2 + pad && Math.abs(v) <= SIGN_DEPTH / 2 + pad
}

/** Is a world point on any sign's letters' footprint (grown by `pad` metres)? */
export function inKochiSign(x: number, z: number, pad = 0): boolean {
  return KOCHI_SIGNS.some((sign) => onKochiSign(sign, x, z, pad))
}

/* --------------------------------------------------------------- solids --- */

/**
 * What of the signs stops a player, in `festivalSolids`' convention: one box
 * round each KOCHI row's footprint. The top row stands on the bottom row, so
 * it adds nothing to the plan; the 14 cm gaps between letters are too narrow
 * to walk through and are closed.
 */
export function kochiSignSolids(): Solid[] {
  return KOCHI_SIGNS.map((sign) => ({
    kind: 'box' as const,
    tag: 'wall' as const,
    x: sign.x,
    z: sign.z,
    hu: SIGN_WIDTH / 2 + 0.02,
    hv: SIGN_DEPTH / 2 + 0.02,
    cu: Math.cos(sign.yaw),
    su: -Math.sin(sign.yaw),
  }))
}
