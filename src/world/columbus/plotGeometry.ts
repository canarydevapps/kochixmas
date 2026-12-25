/**
 * The Columbus ride plot's ground marking, as plain arrays: survey paint on
 * the grass for a ride that is not built. Two layers, so two draw calls:
 *
 *   - LINES (opaque, vertex-coloured): the plot outline in chalk, the safety
 *     fence line in amber, the swing arc's clearance in red with a dashed
 *     swing axis and an arrowhead at each end (which way the boat will
 *     swing), the dashed axle line across it, the boat's resting outline, and
 *     the A-frame's four footings.
 *   - TINT (translucent, vertex-coloured): the swing clearance washed red, the
 *     loading/queue apron washed gold.
 *
 * Pure: no three.js, so a test can count and bound it. See `./plot.ts`.
 */

import { COLUMBUS_PLOT, fromColumbusFrame } from './plot'

export type PlotLayer = { readonly positions: Float32Array; readonly colors: Float32Array }

/** Width of a painted line, metres. */
export const LINE = 0.3
/** Heights above the ground, metres: tint under the paint. */
export const TINT_Y = 0.03
export const LINE_Y = 0.045

type Rgb = readonly [number, number, number]
const hex = (h: number): Rgb => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]

const CHALK = hex(0xece6d2)
const FENCE = hex(0xf4b63c)
const SWING = hex(0xe8553a)
const BOAT = hex(0xffffff)
const TINT_SWING = hex(0xe0573a)
const TINT_APRON = hex(0xf2c14e)

class Layer {
  readonly p: number[] = []
  readonly c: number[] = []
  private readonly y: number
  constructor(y: number) {
    this.y = y
  }

  /** A flat quad given by four plot-frame corners, in order round it. */
  quad(a: readonly [number, number], b: readonly [number, number], c: readonly [number, number], d: readonly [number, number], col: Rgb): void {
    const w = [a, b, c, d].map(([u, v]) => fromColumbusFrame(u, v))
    for (const i of [0, 1, 2, 0, 2, 3]) {
      this.p.push(w[i][0], this.y, w[i][1])
      this.c.push(col[0], col[1], col[2])
    }
  }

  rect(u0: number, v0: number, u1: number, v1: number, col: Rgb): void {
    this.quad([u0, v0], [u1, v0], [u1, v1], [u0, v1], col)
  }

  /** A painted stroke from (u0, v0) to (u1, v1). */
  stroke(u0: number, v0: number, u1: number, v1: number, col: Rgb, width = LINE): void {
    const du = u1 - u0
    const dv = v1 - v0
    const len = Math.hypot(du, dv) || 1
    const nu = (-dv / len) * (width / 2)
    const nv = (du / len) * (width / 2)
    this.quad([u0 + nu, v0 + nv], [u1 + nu, v1 + nv], [u1 - nu, v1 - nv], [u0 - nu, v0 - nv], col)
  }

  /** The outline of a rectangle, `hl` x `hw` about (cu, cv), the line inside it. */
  outline(cu: number, cv: number, hl: number, hw: number, col: Rgb): void {
    this.rect(cu - hl, cv - hw, cu + hl, cv - hw + LINE, col)
    this.rect(cu - hl, cv + hw - LINE, cu + hl, cv + hw, col)
    this.rect(cu - hl, cv - hw + LINE, cu - hl + LINE, cv + hw - LINE, col)
    this.rect(cu + hl - LINE, cv - hw + LINE, cu + hl, cv + hw - LINE, col)
  }

  dashes(u0: number, v0: number, u1: number, v1: number, col: Rgb, dash = 1.2, gap = 0.8): void {
    const len = Math.hypot(u1 - u0, v1 - v0)
    for (let s = 0; s < len; s += dash + gap) {
      const e = Math.min(len, s + dash)
      this.stroke(u0 + ((u1 - u0) * s) / len, v0 + ((v1 - v0) * s) / len, u0 + ((u1 - u0) * e) / len, v0 + ((v1 - v0) * e) / len, col)
    }
  }

  done(): PlotLayer {
    return { positions: new Float32Array(this.p), colors: new Float32Array(this.c) }
  }
}

export function buildColumbusPlotLayers(): { lines: PlotLayer; tint: PlotLayer } {
  const P = COLUMBUS_PLOT
  const lines = new Layer(LINE_Y)
  const tint = new Layer(TINT_Y)
  const hl = P.length / 2
  const hw = P.width / 2

  // The reserved plot, and the fence round the swing.
  lines.outline(0, 0, hl, hw, CHALK)
  lines.outline(0, 0, P.fenceHalfLength, P.fenceHalfWidth, FENCE)

  // The swing's clearance, its axis with an arrowhead at each end, and the axle.
  const R = P.swingReach
  const W = P.swingHalfWidth
  lines.outline(0, 0, R, W, SWING)
  tint.rect(-R, -W, R, W, TINT_SWING)
  lines.dashes(-R + 2.2, 0, R - 2.2, 0, SWING)
  for (const end of [-1, 1]) {
    const tip = end * (R - 0.6)
    const back = end * (R - 2.6)
    lines.stroke(back, -1.3, tip, 0, SWING)
    lines.stroke(back, 1.3, tip, 0, SWING)
  }
  lines.dashes(0, -P.fenceHalfWidth + 0.6, 0, P.fenceHalfWidth - 0.6, CHALK, 0.8, 0.6)

  // The boat at rest: a long hexagon, pointed at bow and stern.
  const bl = P.ride.boatLength / 2
  const bb = P.ride.boatBeam / 2
  const hull: [number, number][] = [
    [-bl, 0], [-bl + 3, -bb], [bl - 3, -bb], [bl, 0], [bl - 3, bb], [-bl + 3, bb],
  ]
  for (let i = 0; i < hull.length; i += 1) {
    const a = hull[i]
    const b = hull[(i + 1) % hull.length]
    lines.stroke(a[0], a[1], b[0], b[1], BOAT, 0.22)
  }

  // The A-frame's footings, 1.4 m pads.
  for (const [u, v] of P.footings) lines.outline(u, v, 0.7, 0.7, CHALK)

  // The loading platform and queue apron, grass side (-v), between fence and plot edge.
  const a = P.apronHalfLength
  tint.rect(-a, -hw + LINE, a, -P.fenceHalfWidth, TINT_APRON)
  lines.outline(0, -(hw + P.fenceHalfWidth) / 2, a, (hw - P.fenceHalfWidth) / 2, FENCE)

  return { lines: lines.done(), tint: tint.done() }
}
