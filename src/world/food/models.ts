/**
 * The little things people hold: a glass of chai, fritters in newspaper, a
 * cone of ice cream. Each is a handful of primitives merged into ONE geometry
 * with its colours in a vertex attribute, so every item type is one instanced
 * draw call however many people hold it.
 *
 * Frame: metres, +y up, +z the way the holder faces. The origin is the GRIP —
 * the point that sits in the palm — so placing an item is placing its origin.
 * `GRIP` says how far from the middle of the palm that point is: a glass sits
 * its radius out of the palm, a stick sits in the fist.
 */

import {
  BoxGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  SphereGeometry,
  type BufferGeometry,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { FoodId } from '../../net/protocol'

const SEG = 10

function tint(geometry: BufferGeometry, hex: string): BufferGeometry {
  geometry.deleteAttribute('uv')
  const color = new Color(hex)
  const count = geometry.getAttribute('position').count
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    colors[i * 3] = color.r
    colors[i * 3 + 1] = color.g
    colors[i * 3 + 2] = color.b
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  return geometry
}

function cylinder(rTop: number, rBottom: number, h: number, hex: string, x = 0, y = 0, z = 0, open = false) {
  return tint(new CylinderGeometry(rTop, rBottom, h, SEG, 1, open).translate(x, y, z), hex)
}

function blob(r: number, hex: string, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) {
  return tint(new SphereGeometry(r, 8, 6).scale(sx, sy, sz).translate(x, y, z), hex)
}

function box(w: number, h: number, d: number, hex: string, x = 0, y = 0, z = 0) {
  return tint(new BoxGeometry(w, h, d).translate(x, y, z), hex)
}

/** A cone with its point DOWN, centred at y. */
function cup(r: number, h: number, hex: string, y: number) {
  return tint(new ConeGeometry(r, h, SEG).rotateX(Math.PI).translate(0, y, 0), hex)
}

const GLASS = '#dcebee'
const PAPER = '#e7e1d3'
const PLATE = '#f3f0e6'

function teaGlass(tea: string, top: string, lemon: boolean): BufferGeometry[] {
  const parts = [
    cylinder(0.025, 0.021, 0.068, tea),
    cylinder(0.0252, 0.0252, 0.003, top, 0, 0.0355),
    // The glass shows above the tea and as a thick base.
    cylinder(0.0275, 0.0265, 0.012, GLASS, 0, 0.0405, 0, true),
    cylinder(0.022, 0.022, 0.006, GLASS, 0, -0.037),
  ]
  if (lemon) parts.push(cylinder(0.011, 0.011, 0.003, '#f2df4a', 0.009, 0.039, 0.004))
  return parts
}

const BUILDERS: Record<FoodId, () => BufferGeometry[]> = {
  chai: () => teaGlass('#c08a55', '#ead9b8', false),
  sulaimani: () => teaGlass('#8a3b10', '#a24d18', true),
  'parippu-vada': () => [
    box(0.11, 0.003, 0.09, PAPER, 0, -0.008, 0),
    blob(0.034, '#b0702e', -0.006, 0.0, 0.008, 1, 0.38, 1),
    blob(0.034, '#a8662a', 0.01, 0.013, -0.006, 1, 0.38, 1),
  ],
  'pazham-pori': () => [
    box(0.12, 0.003, 0.075, PAPER, 0, -0.008, 0),
    blob(1, '#d99a32', 0, 0.004, 0.017, 0.066, 0.017, 0.027),
    blob(1, '#cf8e2a', 0.004, 0.01, -0.016, 0.064, 0.017, 0.026),
  ],
  unniyappam: () => [
    cup(0.045, 0.1, '#efe6cf', -0.02),
    blob(0.02, '#6e3a17', 0, 0.042, 0),
    blob(0.019, '#7a4019', 0.022, 0.033, 0.008),
    blob(0.019, '#68351a', -0.02, 0.033, 0.01),
    blob(0.019, '#733c18', 0, 0.032, -0.022),
  ],
  'kappa-meen': () => [
    cylinder(0.075, 0.07, 0.006, PLATE, 0, -0.003),
    blob(0.045, '#ecd06a', -0.022, 0.004, 0, 1, 0.45, 1),
    cylinder(0.032, 0.032, 0.008, '#b83a1c', 0.032, 0.004, 0),
    box(0.035, 0.014, 0.022, '#c9772f', 0.032, 0.013, 0),
  ],
  biryani: () => [
    cylinder(0.08, 0.075, 0.006, PLATE, 0, -0.003),
    box(0.15, 0.003, 0.11, '#3f8f30', 0, 0.002, 0),
    blob(0.05, '#f2dd94', 0, 0.01, 0, 1, 0.5, 0.9),
    blob(0.022, '#8b4a1e', 0.016, 0.034, 0.008, 1.2, 0.8, 1),
    blob(0.011, '#f6eb6a', -0.042, 0.01, 0.03),
  ],
  corn: () => [
    cylinder(0.004, 0.004, 0.09, '#d9bf8f', 0, -0.005),
    cylinder(0.021, 0.018, 0.13, '#e6b23a', 0, 0.105),
    box(0.012, 0.03, 0.006, '#5a3a14', 0, 0.09, 0.019),
    box(0.006, 0.03, 0.012, '#5a3a14', 0.019, 0.125, 0),
    box(0.005, 0.07, 0.004, '#c8361d', -0.012, 0.11, 0.016),
  ],
  icecream: () => [
    cup(0.027, 0.1, '#cf9a55', 0),
    blob(0.031, '#f2a7bd', 0, 0.06, 0),
    blob(0.009, '#f2a7bd', 0.022, 0.048, 0.012),
  ],
  kulfi: () => [
    cylinder(0.004, 0.004, 0.06, '#e2cd9c', 0, -0.012),
    cylinder(0.013, 0.022, 0.085, '#f2d9a2', 0, 0.06),
    blob(0.012, '#7fae4c', 0, 0.103, 0, 1, 0.4, 1),
  ],
  cottoncandy: () => [
    cylinder(0.005, 0.005, 0.3, '#f8f4ea', 0, 0.1),
    blob(0.075, '#f6a5c9', 0, 0.27, 0),
    blob(0.06, '#f9b8d5', 0.045, 0.24, 0.02),
    blob(0.055, '#f39cc2', -0.04, 0.3, -0.02),
  ],
}

/**
 * Metres from the middle of the palm to the grip point, along the way the
 * palm faces. A glass is its radius out; a stick or a cone is in the fist.
 */
export const GRIP: Readonly<Record<FoodId, number>> = {
  chai: 0.032,
  sulaimani: 0.032,
  'parippu-vada': 0.012,
  'pazham-pori': 0.012,
  unniyappam: 0.02,
  'kappa-meen': 0.012,
  biryani: 0.012,
  corn: 0.016,
  icecream: 0.018,
  kulfi: 0.016,
  cottoncandy: 0.016,
}

/**
 * Carried flat (a plate, a paper of fritters). Held on the palm when it faces
 * up; pinched at the edge, out to the side, when the arm hangs — so a plate is
 * not pushed into the holder's leg. `FLAT_REACH` is how far out, metres.
 */
export const FLAT: Readonly<Partial<Record<FoodId, number>>> = {
  'parippu-vada': 0.04,
  'pazham-pori': 0.045,
  'kappa-meen': 0.06,
  biryani: 0.065,
}

/** The merged geometry for one item. Built on demand; the caller owns it. */
export function buildFoodGeometry(id: FoodId): BufferGeometry {
  const parts = BUILDERS[id]()
  const merged = mergeGeometries(parts, false)
  for (const part of parts) part.dispose()
  if (merged === null) throw new Error(`food: could not merge ${id}`)
  merged.computeBoundingSphere()
  return merged
}
