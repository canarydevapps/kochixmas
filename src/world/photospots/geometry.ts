/**
 * The frame stands and floor markers, baked into four merged geometries for
 * every spot at once: wood, bulbs, the "KOCHI 2027" board face and the floor
 * paint. Four draw calls for the whole feature, however many spots there are.
 *
 * ONE STAND, in its own frame (x to the camera's right, y up, z towards the
 * camera), origin on the ground under the middle of the opening:
 *
 *        ┌──────[ KOCHI 2027 ]──────┐   header board, 3.5 m to the top
 *        ●══════════════════════════●   beam, with a row of bulbs under it
 *        ║ •                      • ║
 *        ║ •    the group stands  • ║   teak posts with gold trim and bulbs
 *        ║ •    1.3 m behind      • ║
 *       ═╩═                      ═╩═  feet
 *
 * Open at the bottom, so it is a gate anyone can walk through; the only
 * collision is the two posts (see `photoSpotSolids`).
 */

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  Matrix4,
  PlaneGeometry,
  SphereGeometry,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

import {
  FRAME_HALF_WIDTH,
  FRAME_OFFSET,
  FRAME_POST_HEIGHT,
  FRAME_TOP,
  MARKER_RADIUS,
  type PhotoSpot,
} from './sites'

export const FRAME_COLORS = {
  teak: '#7b4a27',
  teakDark: '#5a3419',
  gold: '#d6a63a',
  maroon: '#6e1420',
} as const

const POST = 0.14
const BEAM_Y = FRAME_POST_HEIGHT - 0.1
const BOARD_HEIGHT = 0.62
const BOARD_Y = FRAME_TOP - BOARD_HEIGHT / 2
const BULB_RADIUS = 0.042
/** Lift off the paving, so the paint never fights the ground for depth. */
export const MARKER_LIFT = 0.025

function colored(geometry: BufferGeometry, hex: string): BufferGeometry {
  const color = new Color(hex)
  const count = geometry.getAttribute('position').count
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    colors[i * 3] = color.r
    colors[i * 3 + 1] = color.g
    colors[i * 3 + 2] = color.b
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3))
  return geometry
}

function box(w: number, h: number, d: number, x: number, y: number, z: number, hex: string) {
  const g = new BoxGeometry(w, h, d)
  g.translate(x, y, z)
  return colored(g, hex)
}

/** One stand's wood, in the stand's own frame. */
function standWood(): BufferGeometry[] {
  const parts: BufferGeometry[] = []
  const inner = FRAME_HALF_WIDTH - POST / 2 - 0.03
  for (const side of [-1, 1]) {
    const x = side * FRAME_HALF_WIDTH
    parts.push(box(POST, FRAME_POST_HEIGHT, POST, x, FRAME_POST_HEIGHT / 2, 0, FRAME_COLORS.teak))
    parts.push(box(0.18, 0.1, 0.9, x, 0.05, 0, FRAME_COLORS.teakDark))
    // Gold trim down the inside edge of each post, on the camera face.
    parts.push(box(0.035, BEAM_Y - 0.2, 0.03, side * inner, (BEAM_Y - 0.2) / 2 + 0.1, POST / 2, FRAME_COLORS.gold))
    const finial = new SphereGeometry(0.085, 10, 8)
    finial.translate(x, FRAME_POST_HEIGHT + 0.05, 0)
    parts.push(colored(finial, FRAME_COLORS.gold))
  }
  parts.push(box(FRAME_HALF_WIDTH * 2 + 0.16, 0.2, 0.16, 0, BEAM_Y, 0, FRAME_COLORS.teak))
  parts.push(box(inner * 2, 0.035, 0.03, 0, BEAM_Y - 0.12, POST / 2, FRAME_COLORS.gold))
  // The header board: maroon, with a gold edge. Its face is the texture plane.
  parts.push(box(2.78, BOARD_HEIGHT + 0.06, 0.06, 0, BOARD_Y, -0.01, FRAME_COLORS.gold))
  parts.push(box(2.7, BOARD_HEIGHT, 0.08, 0, BOARD_Y, -0.01, FRAME_COLORS.maroon))
  return parts
}

/** Positions of one stand's bulbs: up each post and along under the beam. */
export function standBulbPositions(): [number, number, number][] {
  const out: [number, number, number][] = []
  const inner = FRAME_HALF_WIDTH - POST / 2 - 0.03
  const z = POST / 2 + 0.05
  for (const side of [-1, 1]) {
    for (let i = 0; i < 8; i++) out.push([side * inner, 0.4 + i * 0.31, z])
  }
  const span = inner * 2 - 0.3
  for (let i = 0; i < 11; i++) out.push([-span / 2 + (span * i) / 10, BEAM_Y - 0.2, z])
  return out
}

function standMatrix(spot: PhotoSpot, groundY: number): Matrix4 {
  const cx = spot.x + spot.fx * FRAME_OFFSET
  const cz = spot.z + spot.fz * FRAME_OFFSET
  return new Matrix4().makeRotationY(spot.yaw).setPosition(cx, groundY, cz)
}

export type PhotoSpotGeometries = {
  wood: BufferGeometry
  bulbs: BufferGeometry
  board: BufferGeometry
  marker: BufferGeometry
}

/**
 * Every stand and marker, in world metres. `groundAt` gives the paving height
 * under a spot (0 on all four today).
 */
export function buildPhotoSpotGeometries(
  spots: readonly PhotoSpot[],
  groundAt: (x: number, z: number) => number = () => 0,
): PhotoSpotGeometries {
  const wood: BufferGeometry[] = []
  const bulbs: BufferGeometry[] = []
  const boards: BufferGeometry[] = []
  const markers: BufferGeometry[] = []
  const bulbAt = standBulbPositions()

  for (const spot of spots) {
    const ground = groundAt(spot.x, spot.z)
    const m = standMatrix(spot, ground)

    for (const part of standWood()) {
      part.applyMatrix4(m)
      wood.push(part)
    }
    for (const [x, y, z] of bulbAt) {
      const bulb = new SphereGeometry(BULB_RADIUS, 8, 6)
      bulb.translate(x, y, z)
      bulb.applyMatrix4(m)
      bulbs.push(bulb)
    }
    const board = new PlaneGeometry(2.6, BOARD_HEIGHT - 0.08)
    board.translate(0, BOARD_Y, 0.035)
    board.applyMatrix4(m)
    boards.push(board)

    // Flat on the ground, with the texture's "up" pointing at the camera, so
    // the lettering reads upright to someone walking on facing the frame.
    const marker = new PlaneGeometry(MARKER_RADIUS * 2, MARKER_RADIUS * 2)
    marker.rotateX(-Math.PI / 2)
    marker.rotateY(spot.yaw + Math.PI)
    marker.translate(spot.x, ground + MARKER_LIFT, spot.z)
    markers.push(marker)
  }

  const merged = {
    wood: mergeOrEmpty(wood),
    bulbs: mergeOrEmpty(bulbs),
    board: mergeOrEmpty(boards),
    marker: mergeOrEmpty(markers),
  }
  for (const g of [...wood, ...bulbs, ...boards, ...markers]) g.dispose()
  return merged
}

function mergeOrEmpty(parts: BufferGeometry[]): BufferGeometry {
  if (parts.length === 0) return new BufferGeometry()
  const merged = mergeGeometries(parts, false)
  if (merged === null) throw new Error('photospots: could not merge geometry')
  merged.computeBoundingSphere()
  return merged
}
