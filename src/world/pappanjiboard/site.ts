/**
 * THE PAPPANJI COUNTDOWN BOARD: where it stands, which way it faces, how big
 * it is, and what of it is solid. No React, no three.js.
 *
 * The owner, 2026-12-25, on a screenshot of the Pappanji's blue-and-gold robe:
 * "show a board here under the standing big figure, illuminated, and on the
 * board show the countdown to firing the Santa for the New Year." It first
 * stood on the Party Side land at the bay's east mouth, 22 m from his feet,
 * 4.92 m wide.
 *
 * The owner, 2026-12-26, on a screenshot taken from right under the robe (the
 * gold-trimmed hem and the two big brown shoes filling the frame): "Pappanji
 * burns in [countdown] here, touching the Pappanji, under here, this much big"
 * -- the countdown as a BIG screen AT HIS FEET, touching him, about as wide as
 * the bottom of the robe, so that standing in front of him the view is full of
 * countdown. So it moved, and grew:
 *
 * WHERE. Square in front of him, on his own axis, its back against the toes
 * of his boots (the front-most thing he has at ground level: the toe caps and
 * the toe boards they stand on, `PAPPANJI_TOE_REACH`). That is the island's
 * front waterline: the soil runs out 5.5 m in front of his feet, so the
 * board's two legs are piles driven into the bay bed, and the island stays as
 * it was (footing, pole frame, guy stakes, pyre, floodlights and lamp ring
 * are all behind it). Nothing can walk there -- the island and the bay are
 * water to `playerNav` -- so it is seen, not reached: from the opening shot,
 * the bay's east railing, the landing at F7 and the Tree Side promenade.
 *
 * WHICH WAY. He faces the opening camera turned 24 degrees toward the bridge
 * (`PAPPANJI_SOIL_TURN`, for the soil under his frame); the board faces
 * exactly where HE faces, parallel to his hem, so it reads as part of him.
 * From the opening camera it is 24 degrees off square: still 91% of its width.
 *
 * HOW BIG. `BOARD_W` is 89% of the blue robe's hem (`ROBE_HEM_WIDTH`, 13.8 m
 * across his front), so a band of hem and the red cloak's fur edges still
 * frame it either side, as they frame the shoes now.
 *
 * MODEL FRAME (what `geometry.ts` builds in): metres, y up, face toward +z,
 * +x the viewer's right, y = 0 the soil at his feet, x = 0 the middle of the
 * board, z = 0 the panel's mid-depth. World = model rotated by `yaw` about +y,
 * then moved to (x, y, z). World: +x east, +z south.
 */

import { EFFIGY_SITE } from '../pappanji/islandBurnSite'
import { WATER_Y } from '../marine/island/islandSite'
import { PAPPANJI_SITE_YAW } from '../stage/site'
import type { Solid } from '../navigation/festivalSolids'

/* ---------------------------------------------------- what it touches --- */

/**
 * How far in front of his feet his toes reach, metres: the front of the boot
 * toe caps (5.4 m) and of the toe boards under them (5.5 m), at 1.6-2.5 m
 * above his feet. Measured off the mesh `pappanji/Pappanji.buildEffigy` makes;
 * `tests/unit/pappanjiBoard.test.ts` re-measures it, so a rebuilt figure that
 * puts his toes through the board fails there and not in a screenshot.
 */
export const PAPPANJI_TOE_REACH = 5.5
/**
 * The blue robe's width at the hem, metres: 2 x 3.45 unit-m x `EFFIGY_SCALE`.
 * Re-measured off the mesh by the test, like the toes.
 */
export const ROBE_HEM_WIDTH = 13.8
/** Air between the toes and the board's back: "touching", not intersecting. */
export const TOE_GAP = 0.06

/* ------------------------------------------------------------- sizes --- */

/** The text panel (the canvas face), metres. Same aspect as the canvas face, 1024 x 544. */
export const PANEL_W = 11.6
export const PANEL_H = (PANEL_W * 544) / 1024
/**
 * Underside of the panel above the soil at his feet. Low enough to hide the
 * shoes behind it ("under here"), and still 2.2 m clear of the water.
 */
export const PANEL_BOTTOM = 1.0
export const PANEL_DEPTH = 0.24
/** The gold frame round the panel: bar width and depth. */
export const FRAME_BAR = 0.36
export const FRAME_DEPTH = 0.4
/** The frame stands proud of the panel's face: its mid-depth, model z. */
export const FRAME_Z = 0.05
/** Frame outer size: the board's whole width and height above PANEL_BOTTOM. */
export const BOARD_W = PANEL_W + 2 * FRAME_BAR
export const BOARD_H = PANEL_H + 2 * FRAME_BAR
/** Top of the frame above the soil at his feet. */
export const BOARD_TOP = PANEL_BOTTOM - FRAME_BAR + BOARD_H
/** The two piles, behind the panel. */
export const POST_X = 4.3
export const POST_SIZE = 0.34
export const POST_Z = -(PANEL_DEPTH / 2 + POST_SIZE / 2)
/** Where the piles go into the bay bed, model y: well under the still water. */
export const POST_FOOT_Y = WATER_Y - 0.8 - EFFIGY_SITE.groundY
/** A collar round each pile at the waterline (what used to be the concrete footing). */
export const FOOT_SIZE = 0.6
export const FOOT_H = 0.3
export const FOOT_Y = WATER_Y - EFFIGY_SITE.groundY

/** Marquee bulbs: spacing along the frame's centre line, and their radius. */
export const BULB_SPACING = 0.72
export const BULB_RADIUS = 0.13
/** Bulb centres sit on the frame's front face. */
export const BULB_Z = FRAME_Z + FRAME_DEPTH / 2 + BULB_RADIUS * 0.4

/** The board's depth extent in its model frame: pile collars at the back, bulbs at the front. */
export const BOARD_Z_MIN = POST_Z - FOOT_SIZE / 2
export const BOARD_Z_MAX = BULB_Z + BULB_RADIUS
/** The panel's back face, model z: the part that meets his toes. */
export const PANEL_BACK_Z = Math.min(-PANEL_DEPTH / 2, FRAME_Z - FRAME_DEPTH / 2)

/* ------------------------------------------------------------- place --- */

/** The board's yaw, +z-forward: his facing (`PAPPANJI_SITE_YAW` is -z-forward, hence the half turn). */
const YAW = PAPPANJI_SITE_YAW - Math.PI
/** His forward, world (x, z). */
const FWD: readonly [number, number] = [Math.sin(YAW), Math.cos(YAW)]
/** Feet to the board's origin along his forward: panel back on his toes. */
const AHEAD = PAPPANJI_TOE_REACH + TOE_GAP - PANEL_BACK_Z

export const PAPPANJI_BOARD = {
  x: EFFIGY_SITE.x + FWD[0] * AHEAD,
  /** The soil at his feet: the board's model y = 0 (its piles reach on down into the bay). */
  y: EFFIGY_SITE.groundY,
  z: EFFIGY_SITE.z + FWD[1] * AHEAD,
  /** +z-forward yaw: the face looks where he looks. */
  yaw: YAW,
} as const

/** Metres from his feet to the board's origin, along his forward. */
export const BOARD_AHEAD = AHEAD

/** Unit vector the face looks along, world (x, z). */
export function boardForward(): readonly [number, number] {
  return [Math.sin(PAPPANJI_BOARD.yaw), Math.cos(PAPPANJI_BOARD.yaw)]
}

/** A point in the board's model frame (x right, z toward the viewer), in world (x, z). */
export function boardToWorld(lx: number, lz: number): readonly [number, number] {
  const c = Math.cos(PAPPANJI_BOARD.yaw)
  const s = Math.sin(PAPPANJI_BOARD.yaw)
  // Rotation about +y by yaw: x' = x cos + z sin, z' = -x sin + z cos.
  return [PAPPANJI_BOARD.x + lx * c + lz * s, PAPPANJI_BOARD.z - lx * s + lz * c]
}

/* ------------------------------------------------------------ solids --- */

/**
 * What a body meets: one oriented box round the piles, collars, panel and
 * frame, from the collars at the back to the bulbs at the front. It stands in
 * the bay, where the water already keeps a walker out; the box is there for
 * anything that reads the solids table (the camera, a boat's clearance check).
 */
export function pappanjiBoardSolids(): Solid[] {
  const c = Math.cos(PAPPANJI_BOARD.yaw)
  const s = Math.sin(PAPPANJI_BOARD.yaw)
  // Box local +u is the board's +x, in world: (cos yaw, -sin yaw).
  const [cx, cz] = boardToWorld(0, (BOARD_Z_MIN + BOARD_Z_MAX) / 2)
  return [
    {
      kind: 'box',
      tag: 'wall',
      x: cx,
      z: cz,
      hu: BOARD_W / 2 + 0.05,
      hv: (BOARD_Z_MAX - BOARD_Z_MIN) / 2 + 0.05,
      cu: c,
      su: -s,
    },
  ]
}

/** Draw calls the board costs: the merged board (canvas face, frame, piles) and the instanced bulbs. */
export const PAPPANJI_BOARD_DRAW_CALLS = 2
