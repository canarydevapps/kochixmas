/**
 * Where the water is see-through: the fish pen in the Pappanji's bay.
 *
 * The pen's own footprint (`FISH_PEN_WINDOW`, the fence ring) is read
 * straight from its plan file -- not its index, so this compiles while the
 * pen's component is still being built -- and wrapped in its bounding circle
 * (centroid, furthest point, plus a metre), which is the shape the shader
 * cuts. If that export is ever missing or not a polygon, the fallback is the
 * bay round the island. The island's own land needs no cutting out: it is
 * drawn above the water and hides the patch under it.
 */

import { CHANNEL_NORTH_BANK_Z, ISLAND_CENTRE } from '../composition'
import { FISH_PEN_WINDOW } from '../fishpen/fishPenPlan'

/**
 * A circle (x, z, r), clipped to z <= maxZ. The clip is the fish pen's
 * FENCE line, just inside the bay mouth: the pen's bounding circle spills well
 * into the canal, which is a boat lane and stays opaque.
 */
export type WaterWindow = { x: number; z: number; r: number; maxZ: number }

/** Extra metres round the polygon's furthest point. */
export const WINDOW_MARGIN = 1

export const FALLBACK_WINDOW: WaterWindow = {
  x: ISLAND_CENTRE[0],
  z: ISLAND_CENTRE[1],
  r: 16,
  maxZ: CHANNEL_NORTH_BANK_Z,
}

/** Bounding circle of a polygon: centroid of its points, furthest point, + margin. */
export function windowAround(
  points: readonly (readonly [number, number])[],
  margin = WINDOW_MARGIN,
): WaterWindow | null {
  if (points.length < 3) return null
  let sx = 0
  let sz = 0
  for (const p of points) {
    sx += p[0]
    sz += p[1]
  }
  const x = sx / points.length
  const z = sz / points.length
  let r = 0
  for (const p of points) r = Math.max(r, Math.hypot(p[0] - x, p[1] - z))
  if (!Number.isFinite(x) || !Number.isFinite(z) || !(r > 0)) return null
  // Never past the canal's bank: the polygon's own southmost edge is the
  // fence across the bay mouth, and the canal starts at most at the bank.
  let maxZ = -Infinity
  for (const p of points) maxZ = Math.max(maxZ, p[1])
  return { x, z, r: r + margin, maxZ: Math.min(maxZ, CHANNEL_NORTH_BANK_Z) }
}

function fromPen(): WaterWindow {
  const pen = FISH_PEN_WINDOW as { kind?: string; points?: readonly (readonly [number, number])[] } | undefined
  if (pen?.kind === 'polygon' && Array.isArray(pen.points)) {
    return windowAround(pen.points) ?? FALLBACK_WINDOW
  }
  return FALLBACK_WINDOW
}

export const WATER_WINDOW: WaterWindow = fromPen()

/** How far the patch runs past the clip line, so no crack opens there. */
export const WINDOW_OVERLAP = 0.03

/**
 * The see-through patch's vertices: a ringed disc over the window, every
 * vertex past the clip line pulled back onto it (the triangles beyond
 * collapse to nothing), so the patch ends exactly at the bay mouth.
 * `shoreAt` gives each vertex its aShore. Pure, for the tests.
 */
export function windowPatch(
  win: WaterWindow,
  shoreAt: (x: number, z: number) => number,
  rings = 14,
  segments = 64,
): { positions: Float32Array; shore: Float32Array; index: number[] } {
  const count = 1 + rings * segments
  const positions = new Float32Array(count * 3)
  const shore = new Float32Array(count)
  const limit = win.maxZ + WINDOW_OVERLAP
  const put = (i: number, x: number, z: number) => {
    const cz = Math.min(z, limit)
    positions[i * 3] = x
    positions[i * 3 + 1] = 0
    positions[i * 3 + 2] = cz
    const d = shoreAt(x, cz)
    shore[i] = Number.isFinite(d) ? Math.min(d, 1e4) : 1e4
  }
  put(0, win.x, win.z)
  const radius = win.r + WINDOW_OVERLAP
  for (let ring = 1; ring <= rings; ring++) {
    const r = (radius * ring) / rings
    for (let k = 0; k < segments; k++) {
      const a = (k / segments) * Math.PI * 2
      put(1 + (ring - 1) * segments + k, win.x + Math.cos(a) * r, win.z + Math.sin(a) * r)
    }
  }
  const index: number[] = []
  for (let k = 0; k < segments; k++) index.push(0, 1 + ((k + 1) % segments), 1 + k)
  for (let ring = 1; ring < rings; ring++) {
    const a0 = 1 + (ring - 1) * segments
    const b0 = 1 + ring * segments
    for (let k = 0; k < segments; k++) {
      const k1 = (k + 1) % segments
      index.push(a0 + k, a0 + k1, b0 + k, a0 + k1, b0 + k1, b0 + k)
    }
  }
  return { positions, shore, index }
}
