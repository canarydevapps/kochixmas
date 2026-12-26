/**
 * The "I ❤ KOCHI" sign's geometry: ONE merged, vertex-coloured mesh of
 * extruded, bevelled letters, plus a flat ground-glow disc for the night.
 *
 *   letters  K O C H I and the top-row "I" in glossy coral red, the heart in
 *            a deeper red. Hand-drawn outlines (no font file to load), each
 *            extruded with a rounded bevel and merged: one draw call.
 *   glow     a soft pink pool on the paving in front of and under the sign,
 *            for the night (the owner's third photo). One additive, unlit
 *            disc; the component only shows it after dark.
 *
 * Built in the MODEL FRAME of `site.ts`: metres, y up, the faces toward +z.
 * No React, so tests can build and measure it.
 */

import {
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Matrix4,
  Color,
  ExtrudeGeometry,
  Path,
  Shape,
  Vector2,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

import { BEVEL, DEPTH, GLYPHS, SIGN_WIDTH, STROKE, type KochiSignPlace, type PlacedGlyph } from './site'

/* ------------------------------------------------------------- palette --- */

/** The letters: the photo's glossy orange-red. */
export const LETTER_RED = '#ee4434'
/** The heart: a deeper, bluer red, as in the photo. */
export const HEART_RED = '#d3122a'

/* --------------------------------------------------------------- shapes --- */

/** A point on a superellipse: a rounded rectangle with chunky, soft corners. */
function superPoint(cx: number, cy: number, a: number, b: number, t: number, n = 2.7): Vector2 {
  const c = Math.cos(t)
  const s = Math.sin(t)
  const e = 2 / n
  return new Vector2(cx + a * Math.sign(c) * Math.abs(c) ** e, cy + b * Math.sign(s) * Math.abs(s) ** e)
}

const RING_STEPS = 56

function shapeO(g: PlacedGlyph): Shape {
  const cx = g.x + g.width / 2
  const cy = g.y + g.height / 2
  const a = g.width / 2
  const b = g.height / 2
  const outer: Vector2[] = []
  const inner: Vector2[] = []
  for (let i = 0; i < RING_STEPS; i += 1) {
    const t = (i / RING_STEPS) * Math.PI * 2
    outer.push(superPoint(cx, cy, a, b, t))
    inner.push(superPoint(cx, cy, a - STROKE * 0.92, b - STROKE * 0.82, t))
  }
  const shape = new Shape(outer)
  shape.holes.push(new Path(inner.reverse()))
  return shape
}

function shapeC(g: PlacedGlyph): Shape {
  const cx = g.x + g.width / 2
  const cy = g.y + g.height / 2
  const a = g.width / 2
  const b = g.height / 2
  // The mouth on the right: the band runs from 40 degrees round to 320.
  const t0 = (40 * Math.PI) / 180
  const t1 = Math.PI * 2 - t0
  const steps = 44
  const points: Vector2[] = []
  for (let i = 0; i <= steps; i += 1) points.push(superPoint(cx, cy, a, b, t0 + ((t1 - t0) * i) / steps))
  for (let i = steps; i >= 0; i -= 1) {
    points.push(superPoint(cx, cy, a - STROKE * 0.92, b - STROKE * 0.82, t0 + ((t1 - t0) * i) / steps))
  }
  return new Shape(points)
}

function shapeK(g: PlacedGlyph): Shape {
  const { x, y, width: w, height: h } = g
  const s = STROKE
  const leg = 0.31 * h
  const p = (px: number, py: number) => new Vector2(x + px, y + py)
  return new Shape([
    p(0, 0),
    p(s, 0),
    p(s, 0.34 * h),
    p(w - leg, 0),
    p(w, 0),
    p(s + 0.2 * h, 0.5 * h),
    p(w, h),
    p(w - leg, h),
    p(s, 0.64 * h),
    p(s, h),
    p(0, h),
  ])
}

function shapeH(g: PlacedGlyph): Shape {
  const { x, y, width: w, height: h } = g
  const s = STROKE
  const p = (px: number, py: number) => new Vector2(x + px, y + py)
  return new Shape([
    p(0, 0),
    p(s, 0),
    p(s, 0.4 * h),
    p(w - s, 0.4 * h),
    p(w - s, 0),
    p(w, 0),
    p(w, h),
    p(w - s, h),
    p(w - s, 0.62 * h),
    p(s, 0.62 * h),
    p(s, h),
    p(0, h),
  ])
}

function shapeI(g: PlacedGlyph): Shape {
  const { x, y, width: w, height: h } = g
  const p = (px: number, py: number) => new Vector2(x + px, y + py)
  return new Shape([p(0, 0), p(w, 0), p(w, h), p(0, h)])
}

/* ---------------------------------------------------------------- heart --- */

/*
 * THE HEART, built from arcs and straight lines rather than the textbook
 * parametric curve. That curve has a true cusp at the cleft and a dead-sharp
 * point at the tip; the bevel's inset folds over itself at both and leaves a
 * notch and a spike. Here every corner is a fillet, so the outline is smooth
 * (tangent-continuous) all the way round and the 5 cm bevel never meets a
 * radius smaller than itself:
 *
 *   two lobes     circles of radius 1 centred at (+-LOBE_X, 0)
 *   the cleft     a fillet of radius CLEFT_R tangent to both lobes, so they
 *                 meet in a soft dip, not a crack
 *   the sides     straight lines from the tip, tangent to each lobe
 *   the point     a fillet of radius TIP_R tangent to both sides
 *
 * Units: lobe radii; `heartOutline` scales the result into the glyph's box.
 */
const LOBE_X = 0.72
const TIP_Y = -1.9
const CLEFT_R = 0.22
const TIP_R = 0.2
/** Arc sampling, radians per point. */
const ARC_STEP = (5 * Math.PI) / 180

function arc(out: Vector2[], cx: number, cy: number, r: number, from: number, to: number): void {
  const steps = Math.max(2, Math.ceil(Math.abs(to - from) / ARC_STEP))
  for (let i = 0; i <= steps; i += 1) {
    const t = from + ((to - from) * i) / steps
    out.push(new Vector2(cx + r * Math.cos(t), cy + r * Math.sin(t)))
  }
}

/** The heart's outline in lobe units, counter-clockwise, tip at the bottom. */
function heartUnitOutline(): Vector2[] {
  // Right side: the tangent from the tip to the right lobe.
  const dx = 0 - LOBE_X
  const dy = TIP_Y
  const d = Math.hypot(dx, dy)
  const phi = Math.atan2(dy, dx)
  const outerAngle = phi + Math.acos(1 / d)
  const pr = new Vector2(LOBE_X + Math.cos(outerAngle), Math.sin(outerAngle))
  // The tip fillet: centred on the axis, tangent to both sides.
  const side = new Vector2(pr.x, pr.y - TIP_Y).normalize()
  const halfAngle = Math.atan2(side.x, side.y)
  const tipCy = TIP_Y + TIP_R / Math.sin(halfAngle)
  const tipRight = new Vector2(side.x * (TIP_R / Math.tan(halfAngle)), TIP_Y + side.y * (TIP_R / Math.tan(halfAngle)))
  const tipRightAngle = Math.atan2(tipRight.y - tipCy, tipRight.x)
  // The cleft fillet: centred on the axis, outside both lobes, touching each.
  const cleftCy = Math.sqrt((1 + CLEFT_R) ** 2 - LOBE_X ** 2)
  const rightLobeToCleft = Math.atan2(cleftCy, -LOBE_X)
  const cleftToRightLobe = Math.atan2(-cleftCy, LOBE_X)

  const out: Vector2[] = []
  // Tip, from its left contact round the bottom to its right contact.
  arc(out, 0, tipCy, TIP_R, Math.PI - tipRightAngle, 2 * Math.PI + tipRightAngle)
  // Right side line (its far end is the lobe arc's first point), then the right lobe.
  arc(out, LOBE_X, 0, 1, outerAngle, rightLobeToCleft)
  // The cleft, clockwise under its centre, from the right lobe to the left.
  arc(out, 0, cleftCy, CLEFT_R, cleftToRightLobe, -Math.PI - cleftToRightLobe)
  // The left lobe, the mirror of the right, round to its tangent point.
  arc(out, -LOBE_X, 0, 1, Math.PI - rightLobeToCleft, Math.PI - outerAngle)
  // Drop the points the joins share (each arc starts where the last ended).
  const clean: Vector2[] = []
  for (const v of out) {
    const last = clean[clean.length - 1]
    if (!last || last.distanceTo(v) > 1e-6) clean.push(v)
  }
  if (clean[0].distanceTo(clean[clean.length - 1]) < 1e-6) clean.pop()
  return clean
}

/** The heart's outline scaled into a glyph's box (model metres), counter-clockwise. */
export function heartOutline(g: PlacedGlyph): Vector2[] {
  const unit = heartUnitOutline()
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const v of unit) {
    minX = Math.min(minX, v.x)
    maxX = Math.max(maxX, v.x)
    minY = Math.min(minY, v.y)
    maxY = Math.max(maxY, v.y)
  }
  const sx = g.width / (maxX - minX)
  const sy = g.height / (maxY - minY)
  return unit.map((v) => new Vector2(g.x + (v.x - minX) * sx, g.y + (v.y - minY) * sy))
}

function shapeHeart(g: PlacedGlyph): Shape {
  return new Shape(heartOutline(g))
}

function shapeOf(g: PlacedGlyph): Shape {
  switch (g.glyph) {
    case 'K':
      return shapeK(g)
    case 'O':
      return shapeO(g)
    case 'C':
      return shapeC(g)
    case 'H':
      return shapeH(g)
    case 'I':
      return shapeI(g)
    case 'heart':
      return shapeHeart(g)
  }
}

/* ------------------------------------------------------------- building --- */

function paint(geometry: BufferGeometry, hex: string): BufferGeometry {
  const colour = new Color(hex)
  const count = geometry.getAttribute('position').count
  const colours = new Float32Array(count * 3)
  for (let i = 0; i < count; i += 1) {
    colours[i * 3] = colour.r
    colours[i * 3 + 1] = colour.g
    colours[i * 3 + 2] = colour.b
  }
  geometry.setAttribute('color', new BufferAttribute(colours, 3))
  return geometry
}

/** The letters, merged into one geometry. Faces toward +z, centred on z = 0. */
export function buildKochiLetters(): BufferGeometry {
  const parts: BufferGeometry[] = []
  for (const g of GLYPHS) {
    const extruded = new ExtrudeGeometry(shapeOf(g), {
      depth: DEPTH,
      bevelEnabled: true,
      bevelThickness: BEVEL,
      bevelSize: BEVEL * 0.9,
      bevelOffset: -BEVEL * 0.9,
      bevelSegments: 2,
      curveSegments: 4,
    })
    extruded.deleteAttribute('uv')
    // Extruded from z = 0 to DEPTH (plus the bevel either side): centre it.
    extruded.translate(0, 0, -DEPTH / 2)
    parts.push(paint(extruded.toNonIndexed(), g.glyph === 'heart' ? HEART_RED : LETTER_RED))
    extruded.dispose()
  }
  const merged = mergeGeometries(parts, false)
  for (const part of parts) part.dispose()
  if (!merged) throw new Error('kochi sign: letters did not merge')
  merged.computeBoundingBox()
  merged.computeBoundingSphere()
  return merged
}

/** Pink night glow on the paving: bright at the middle, nothing at the rim. */
export const GLOW_PINK = new Color('#ff3d7a')

/**
 * The ground-glow disc: a flat ellipse lying on the paving, a little in front
 * of the letters, pink at its centre fading to black (which adds nothing under
 * additive blending) at its rim.
 */
export function buildKochiGlow(): BufferGeometry {
  const disc = new CircleGeometry(1, 48)
  disc.deleteAttribute('uv')
  disc.deleteAttribute('normal')
  const count = disc.getAttribute('position').count
  const colours = new Float32Array(count * 3)
  // Vertex 0 is the centre; every other vertex is on the rim.
  colours[0] = GLOW_PINK.r
  colours[1] = GLOW_PINK.g
  colours[2] = GLOW_PINK.b
  disc.setAttribute('color', new BufferAttribute(colours, 3))
  disc.rotateX(-Math.PI / 2)
  disc.scale(SIGN_WIDTH / 2 + 1.6, 1, 2.6)
  disc.translate(0, 0.035, 0.9)
  disc.computeBoundingSphere()
  return disc
}

/**
 * One model-frame geometry, copied to every sign's place and merged, in WORLD
 * metres: every sign is drawn by the one mesh, so a second sign costs
 * vertices, not a draw call. Each copy is the model rotated by its `yaw`
 * about +y and moved to its (x, z), exactly as `site.ts`' `signToWorld`.
 * Disposes `model`.
 */
function placeAll(model: BufferGeometry, signs: readonly KochiSignPlace[]): BufferGeometry {
  const matrix = new Matrix4()
  const scale = new Matrix4()
  const copies = signs.map((sign) => {
    const copy = model.clone()
    const k = sign.scale ?? 1
    matrix.makeRotationY(sign.yaw).multiply(scale.makeScale(k, k, k)).setPosition(sign.x, sign.y ?? 0, sign.z)
    copy.applyMatrix4(matrix)
    return copy
  })
  model.dispose()
  const merged = mergeGeometries(copies, false)
  for (const copy of copies) copy.dispose()
  if (!merged) throw new Error('kochi sign: signs did not merge')
  merged.computeBoundingBox()
  merged.computeBoundingSphere()
  return merged
}

/** Every sign's letters, in world metres, as ONE geometry: one draw call for all of them. */
export function buildKochiLettersWorld(signs: readonly KochiSignPlace[]): BufferGeometry {
  return placeAll(buildKochiLetters(), signs)
}

/** Every sign's ground glow, in world metres, as ONE geometry: one draw call for all of them. */
export function buildKochiGlowWorld(signs: readonly KochiSignPlace[]): BufferGeometry {
  return placeAll(buildKochiGlow(), signs)
}
