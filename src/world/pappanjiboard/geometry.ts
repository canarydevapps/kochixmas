/**
 * The Pappanji countdown board's geometry, in its model frame (`site.ts`):
 * face toward +z, y up, y = 0 the soil at the Pappanji's feet (the piles run
 * on down past it into the bay).
 *
 * ONE merged geometry for the panel, the gold frame, the two posts and their
 * footings, all sampling one canvas (`draw.ts`): the panel's front face maps
 * to the painted face; the frame to the gold strip; everything else to the dark
 * timber strip. One material, one draw call. The bulbs are a second draw call:
 * one InstancedMesh at the positions `bulbPositions()` returns.
 */

import { BoxGeometry, type BufferAttribute, BufferGeometry } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

import { DARK_V, FACE_V0, GOLD_V } from './draw'
import {
  BOARD_H,
  BOARD_W,
  BULB_SPACING,
  BULB_Z,
  FOOT_H,
  FOOT_SIZE,
  FOOT_Y,
  FRAME_BAR,
  FRAME_DEPTH,
  FRAME_Z,
  PANEL_BOTTOM,
  PANEL_DEPTH,
  PANEL_H,
  PANEL_W,
  POST_FOOT_Y,
  POST_SIZE,
  POST_X,
  POST_Z,
} from './site'

/** Every uv of a box onto one point of the canvas (a flat strip colour). */
function flat(geometry: BoxGeometry, v: number): BoxGeometry {
  const uv = geometry.getAttribute('uv') as BufferAttribute
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5, v)
  uv.needsUpdate = true
  return geometry
}

function box(w: number, h: number, d: number, x: number, y: number, z: number): BoxGeometry {
  const g = new BoxGeometry(w, h, d)
  g.translate(x, y, z)
  return g
}

/**
 * The panel: its +z face shows the painted face, the rest dark timber.
 * BoxGeometry's faces are +x, -x, +y, -y, +z, -z, four vertices each.
 */
function panel(): BoxGeometry {
  const g = box(PANEL_W, PANEL_H, PANEL_DEPTH, 0, PANEL_BOTTOM + PANEL_H / 2, 0)
  const uv = g.getAttribute('uv') as BufferAttribute
  for (let i = 0; i < uv.count; i++) {
    const face = Math.floor(i / 4)
    if (face === 4) uv.setXY(i, uv.getX(i), FACE_V0 + uv.getY(i) * (1 - FACE_V0))
    else uv.setXY(i, 0.5, DARK_V)
  }
  uv.needsUpdate = true
  return g
}

/** The merged board: panel, frame, posts, footings. */
export function buildBoardGeometry(): BufferGeometry {
  const bottom = PANEL_BOTTOM - FRAME_BAR / 2
  const top = PANEL_BOTTOM + PANEL_H + FRAME_BAR / 2
  const side = PANEL_W / 2 + FRAME_BAR / 2
  const midY = PANEL_BOTTOM + PANEL_H / 2
  const parts: BufferGeometry[] = [
    panel(),
    // Frame: top and bottom bars run the full width, the sides between them.
    flat(box(BOARD_W, FRAME_BAR, FRAME_DEPTH, 0, top, FRAME_Z), GOLD_V),
    flat(box(BOARD_W, FRAME_BAR, FRAME_DEPTH, 0, bottom, FRAME_Z), GOLD_V),
    flat(box(FRAME_BAR, PANEL_H, FRAME_DEPTH, -side, midY, FRAME_Z), GOLD_V),
    flat(box(FRAME_BAR, PANEL_H, FRAME_DEPTH, side, midY, FRAME_Z), GOLD_V),
    // A gold crest over the middle of the top bar.
    flat(box(BOARD_W * 0.22, FRAME_BAR * 0.9, FRAME_DEPTH * 0.8, 0, top + FRAME_BAR * 0.95, FRAME_Z), GOLD_V),
  ]
  // Two piles from the bay bed to the top bar, each with a collar at the waterline.
  const postTop = top
  const postLength = postTop - POST_FOOT_Y
  for (const x of [-POST_X, POST_X]) {
    parts.push(flat(box(POST_SIZE, postLength, POST_SIZE, x, POST_FOOT_Y + postLength / 2, POST_Z), DARK_V))
    parts.push(flat(box(FOOT_SIZE, FOOT_H, FOOT_SIZE, x, FOOT_Y, POST_Z), DARK_V))
  }
  const merged = mergeGeometries(parts, false)
  for (const p of parts) p.dispose()
  if (!merged) throw new Error('pappanji board: geometries did not merge')
  merged.computeBoundingSphere()
  return merged
}

/**
 * The marquee bulbs: evenly round the frame's centre line, a bulb on every
 * corner, about `BULB_SPACING` apart. Model frame, metres.
 */
export function bulbPositions(): [number, number, number][] {
  const w = BOARD_W - FRAME_BAR
  const h = BOARD_H - FRAME_BAR
  const x0 = -w / 2
  const y0 = PANEL_BOTTOM - FRAME_BAR / 2
  const nx = Math.max(1, Math.round(w / BULB_SPACING))
  const ny = Math.max(1, Math.round(h / BULB_SPACING))
  const out: [number, number, number][] = []
  // Clockwise from the bottom-left corner; each edge owns its start corner.
  for (let i = 0; i < nx; i++) out.push([x0 + (w * i) / nx, y0, BULB_Z])
  for (let i = 0; i < ny; i++) out.push([x0 + w, y0 + (h * i) / ny, BULB_Z])
  for (let i = 0; i < nx; i++) out.push([x0 + w - (w * i) / nx, y0 + h, BULB_Z])
  for (let i = 0; i < ny; i++) out.push([x0, y0 + h - (h * i) / ny, BULB_Z])
  return out
}
