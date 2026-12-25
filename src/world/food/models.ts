/**
 * The little things people hold: a glass of chai, fritters in newspaper, a
 * scoop of ice cream in a cone. A handful of HELD MODELS (menu.ts maps every
 * menu item to one), each in TWO merged parts:
 *
 *   base  what stays: the glass, the cone, the stick, the plate;
 *   food  what gets eaten: the tea, the scoop, the kulfi, the heap of rice.
 *
 * The food part shrinks as it is eaten (heldLayer.ts), about its own ANCHOR —
 * the rim of the cone, the top of the stick, the bottom of the glass — so a
 * scoop sinks into its cone and a glass empties from the top. It is modelled in
 * near-white and tinted per item with an instance colour (the flavour), so a
 * strawberry and a chocolate scoop share every vertex.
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
import { FOOD_IDS, type FoodId } from '../../net/protocol'
import { heldModelOf, type HeldModel } from './menu'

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

/** A cone with its point UP, its base at y. */
function peak(r: number, h: number, hex: string, y: number) {
  return tint(new ConeGeometry(r, h, SEG).translate(0, y + h / 2, 0), hex)
}

const GLASS = '#dcebee'
const PAPER = '#e7e1d3'
const PLATE = '#f3f0e6'
const WAFER = '#cf9a55'
const STICK = '#e2cd9c'
/** Modelled white: the instance colour (the item's flavour) shows as it is. */
const W = '#ffffff'
/** A shade darker, for a top surface or a second scoop. */
const W2 = '#ece6dc'

/** How the edible part goes down as it is eaten. */
export type ShrinkMode =
  /** Smaller all over, towards its anchor (a scoop, a kulfi, a heap). */
  | 'uniform'
  /** Lower, at the same width (a drink in a glass). */
  | 'level'

type ModelSpec = {
  base: () => BufferGeometry[]
  /** Built about its ANCHOR at the origin. */
  food: () => BufferGeometry[]
  /** Where the food's anchor sits in the model, metres from the grip. */
  anchor: readonly [number, number, number]
  shrink: ShrinkMode
  /** Palm to grip, metres. */
  grip: number
  /** Carried flat: pinched this far out at the side when the arm hangs. */
  flat?: number
}

export const MODELS: Readonly<Record<HeldModel, ModelSpec>> = {
  // A small chaya glass: tea fills it to 4 mm under the rim.
  glass: {
    base: () => [
      cylinder(0.0275, 0.0235, 0.08, GLASS, 0, 0.004, 0, true),
      cylinder(0.022, 0.022, 0.006, GLASS, 0, -0.037),
    ],
    food: () => [cylinder(0.025, 0.021, 0.068, W, 0, 0.034), cylinder(0.0252, 0.0252, 0.003, W2, 0, 0.0685)],
    anchor: [0, -0.034, 0],
    shrink: 'level',
    grip: 0.032,
  },
  // Falooda: a tall glass with a striped straw.
  'tall-glass': {
    base: () => [
      cylinder(0.031, 0.025, 0.15, GLASS, 0, 0.03, 0, true),
      cylinder(0.024, 0.024, 0.008, GLASS, 0, -0.046),
      cylinder(0.0035, 0.0035, 0.19, '#e0453a', 0.012, 0.07, 0.004),
      cylinder(0.0036, 0.0036, 0.02, '#ffffff', 0.012, 0.12, 0.004),
      cylinder(0.0036, 0.0036, 0.02, '#ffffff', 0.012, 0.08, 0.004),
    ],
    food: () => [
      cylinder(0.028, 0.023, 0.13, W, 0, 0.065),
      // Vermicelli and basil seeds through the middle, a scoop on top.
      cylinder(0.0285, 0.0285, 0.03, '#f6efe0', 0, 0.06),
      blob(0.024, '#fffaf0', 0, 0.136, 0, 1, 0.7, 1),
    ],
    anchor: [0, -0.042, 0],
    shrink: 'level',
    grip: 0.034,
  },
  // Fritters or appam in a sheet of newspaper.
  paper: {
    base: () => [box(0.12, 0.003, 0.09, PAPER, 0, -0.008, 0)],
    food: () => [
      blob(0.033, W, -0.008, 0.0, 0.014, 1, 0.4, 1),
      blob(0.032, W2, 0.012, 0.006, -0.012, 1, 0.4, 1),
      blob(0.02, W, 0.03, 0.004, 0.022, 1, 0.8, 1),
    ],
    anchor: [0, -0.004, 0],
    shrink: 'uniform',
    grip: 0.012,
    flat: 0.045,
  },
  // A steel plate with a banana leaf, and the meal heaped on it.
  plate: {
    base: () => [
      cylinder(0.08, 0.075, 0.006, PLATE, 0, -0.003),
      box(0.14, 0.003, 0.1, '#3f8f30', 0, 0.0015, 0),
    ],
    food: () => [
      blob(0.05, W, 0, 0.0, 0, 1, 0.5, 0.9),
      blob(0.024, '#c0603a', 0.03, 0.006, 0.01, 1.1, 0.6, 1),
      blob(0.011, '#f6eb6a', -0.04, 0.004, 0.028),
    ],
    anchor: [0, 0.006, 0],
    shrink: 'uniform',
    grip: 0.012,
    flat: 0.065,
  },
  // A cob on a skewer, charred, with a streak of chilli.
  corn: {
    base: () => [cylinder(0.004, 0.004, 0.09, '#d9bf8f', 0, -0.005)],
    food: () => [
      cylinder(0.021, 0.018, 0.13, '#e6b23a', 0, 0.065),
      box(0.012, 0.03, 0.006, '#5a3a14', 0, 0.05, 0.019),
      box(0.006, 0.03, 0.012, '#5a3a14', 0.019, 0.085, 0),
      box(0.005, 0.07, 0.004, '#c8361d', -0.012, 0.07, 0.016),
    ],
    anchor: [0, 0.04, 0],
    shrink: 'uniform',
    grip: 0.016,
  },
  // One scoop on a wafer cone.
  cone: {
    base: () => [cup(0.027, 0.1, WAFER, 0), cylinder(0.0285, 0.027, 0.008, '#b88445', 0, 0.048)],
    food: () => [blob(0.031, W, 0, 0.016, 0), blob(0.01, W, 0.02, -0.002, 0.016), blob(0.008, W2, -0.022, 0.0, -0.01)],
    anchor: [0, 0.05, 0],
    shrink: 'uniform',
    grip: 0.018,
  },
  // Soft serve: a swirl three turns high on a flat-bottomed cone.
  softy: {
    base: () => [cup(0.026, 0.1, '#dcae68', 0), cylinder(0.027, 0.026, 0.01, '#c89552', 0, 0.048)],
    food: () => [
      cylinder(0.027, 0.03, 0.022, W, 0, 0.011),
      cylinder(0.021, 0.027, 0.02, W2, 0, 0.032),
      cylinder(0.013, 0.021, 0.018, W, 0, 0.051),
      peak(0.013, 0.026, W2, 0.06),
    ],
    anchor: [0, 0.052, 0],
    shrink: 'uniform',
    grip: 0.018,
  },
  // Kulfi on a stick: eaten from the top down, towards the stick.
  stick: {
    base: () => [cylinder(0.004, 0.004, 0.06, STICK, 0, -0.012)],
    food: () => [cylinder(0.013, 0.022, 0.085, W, 0, 0.0425), blob(0.012, '#9fc46a', 0, 0.086, 0, 1, 0.4, 1)],
    anchor: [0, 0.016, 0],
    shrink: 'uniform',
    grip: 0.016,
  },
  // A sundae cup: two scoops, a drizzle of chocolate and a cherry.
  cup: {
    base: () => [
      cylinder(0.04, 0.026, 0.06, '#f7f3ea', 0, 0, 0, true),
      cylinder(0.026, 0.026, 0.004, '#f7f3ea', 0, -0.029),
      box(0.006, 0.1, 0.003, '#b9bcc0', 0.03, 0.05, 0.01),
    ],
    food: () => [
      blob(0.03, W, -0.012, 0.012, 0.004),
      blob(0.028, '#f2a7bd', 0.016, 0.016, -0.006),
      blob(0.03, '#5a2d16', 0, 0.034, 0, 1, 0.25, 1),
      blob(0.009, '#c8102e', 0.002, 0.044, 0.002),
    ],
    anchor: [0, 0.03, 0],
    shrink: 'uniform',
    grip: 0.03,
  },
  // Cotton candy on a long paper stick.
  candy: {
    base: () => [cylinder(0.005, 0.005, 0.3, '#f8f4ea', 0, 0.1)],
    food: () => [blob(0.075, W, 0, 0.05, 0), blob(0.06, W2, 0.045, 0.02, 0.02), blob(0.055, W, -0.04, 0.08, -0.02)],
    anchor: [0, 0.22, 0],
    shrink: 'uniform',
    grip: 0.016,
  },
}

/**
 * Metres from the middle of the palm to the grip point, along the way the
 * palm faces, per item. A glass is its radius out; a stick or a cone is in
 * the fist.
 */
export const GRIP: Readonly<Record<FoodId, number>> = Object.fromEntries(
  FOOD_IDS.map((id) => [id, MODELS[heldModelOf(id)].grip]),
) as Record<FoodId, number>

function merge(parts: BufferGeometry[], label: string): BufferGeometry {
  const merged = mergeGeometries(parts, false)
  for (const part of parts) part.dispose()
  if (merged === null) throw new Error(`food: could not merge ${label}`)
  merged.computeBoundingSphere()
  return merged
}

/** The two merged parts of a held model. Built on demand; the caller owns them. */
export function buildModelGeometry(model: HeldModel): { base: BufferGeometry; food: BufferGeometry } {
  const spec = MODELS[model]
  return { base: merge(spec.base(), `${model}:base`), food: merge(spec.food(), `${model}:food`) }
}

/**
 * The whole item as one geometry, food in its place and at full size, untinted.
 * For tests and previews; the scene draws the two parts separately.
 */
export function buildFoodGeometry(id: FoodId): BufferGeometry {
  const spec = MODELS[heldModelOf(id)]
  const [ax, ay, az] = spec.anchor
  const food = spec.food().map((part) => part.translate(ax, ay, az))
  return merge([...spec.base(), ...food], id)
}
