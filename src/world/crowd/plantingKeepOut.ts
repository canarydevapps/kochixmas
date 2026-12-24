/**
 * Keeps the crowd out of the park's shrubs, the same way the fort keeps them
 * out of its towers.
 *
 * The planting is solid to the player since `park/planting.ts` became a plan
 * that both the renderer and `festivalSolids` read. Nobody in the crowd is
 * steered INTO a shrub — the park's walkways run on its paving and the
 * sampler keeps the lawn shrubs 0.8 m off every path — but play-zone slots
 * were laid out before the shrubs existed and know nothing about them, and a
 * person the player shoves can land anywhere. So the park's people get the
 * same treatment as for the fort: if they end a step inside a shrub, they are
 * put on its edge.
 *
 * COST. A 2 m bucket grid over ~90 discs, built once: one cell read and, in
 * the usual case, nothing in it. Only park agents are asked.
 *
 * FRAME: the Veli survey frame, like `distanceToFort`. Callers subtract the
 * crowd's world offset first, exactly as they do for the fort.
 */

import { plantingFootprints } from '../veli/park/planting'

type Vec2 = readonly [number, number]

/** A standing person's plan radius, as the crowd keeps it from a solid. */
export const CROWD_BODY_RADIUS = 0.25

const CELL = 2

type Grid = {
  minX: number
  minZ: number
  cols: number
  rows: number
  /** Start index into `items` per cell, plus one trailing end. */
  start: Int32Array
  items: Int32Array
  x: Float64Array
  z: Float64Array
  r: Float64Array
}

let grid: Grid | null = null

function build(): Grid {
  const discs = plantingFootprints()
  const n = discs.length
  const x = new Float64Array(n)
  const z = new Float64Array(n)
  const r = new Float64Array(n)
  let minX = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxZ = -Infinity
  for (let i = 0; i < n; i += 1) {
    x[i] = discs[i].x
    z[i] = discs[i].z
    r[i] = discs[i].r
    minX = Math.min(minX, x[i] - r[i])
    minZ = Math.min(minZ, z[i] - r[i])
    maxX = Math.max(maxX, x[i] + r[i])
    maxZ = Math.max(maxZ, z[i] + r[i])
  }
  if (n === 0) {
    minX = minZ = 0
    maxX = maxZ = 1
  }
  // Padded by a body so a query at the edge still finds its disc.
  minX -= CROWD_BODY_RADIUS + CELL
  minZ -= CROWD_BODY_RADIUS + CELL
  const cols = Math.max(1, Math.ceil((maxX + CROWD_BODY_RADIUS + CELL - minX) / CELL))
  const rows = Math.max(1, Math.ceil((maxZ + CROWD_BODY_RADIUS + CELL - minZ) / CELL))

  // Each disc goes in every cell its body-grown box touches, so a query reads
  // exactly one cell.
  const buckets: number[][] = Array.from({ length: cols * rows }, () => [])
  for (let i = 0; i < n; i += 1) {
    const reach = r[i] + CROWD_BODY_RADIUS
    const c0 = Math.floor((x[i] - reach - minX) / CELL)
    const c1 = Math.floor((x[i] + reach - minX) / CELL)
    const r0 = Math.floor((z[i] - reach - minZ) / CELL)
    const r1 = Math.floor((z[i] + reach - minZ) / CELL)
    for (let row = r0; row <= r1; row += 1) {
      for (let col = c0; col <= c1; col += 1) buckets[row * cols + col].push(i)
    }
  }
  const start = new Int32Array(cols * rows + 1)
  for (let i = 0; i < buckets.length; i += 1) start[i + 1] = start[i] + buckets[i].length
  const items = new Int32Array(start[cols * rows])
  for (let i = 0; i < buckets.length; i += 1) items.set(buckets[i], start[i])
  return { minX, minZ, cols, rows, start, items, x, z, r }
}

/**
 * If a person at (x, z) — Veli frame — is standing in a shrub, tree or palm,
 * the nearest point on its edge where they would not be. Otherwise null.
 *
 * Shrubs on the verge overlap their neighbours, so a push out of one can land
 * in the next: up to eight passes, each re-reading the cell it is now in.
 */
export function pushOutOfPlanting(x: number, z: number, body = CROWD_BODY_RADIUS): Vec2 | null {
  if (!grid) grid = build()
  const g = grid
  const reach = Math.min(body, CROWD_BODY_RADIUS)
  let px = x
  let pz = z
  let moved = false
  for (let pass = 0; pass < 8; pass += 1) {
    const col = Math.floor((px - g.minX) / CELL)
    const row = Math.floor((pz - g.minZ) / CELL)
    if (col < 0 || row < 0 || col >= g.cols || row >= g.rows) break
    const cell = row * g.cols + col
    let pushed = false
    for (let s = g.start[cell]; s < g.start[cell + 1]; s += 1) {
      const i = g.items[s]
      const dx = px - g.x[i]
      const dz = pz - g.z[i]
      const clear = g.r[i] + reach
      const d2 = dx * dx + dz * dz
      if (d2 >= clear * clear) continue
      const d = Math.sqrt(d2)
      if (d < 1e-6) {
        px = g.x[i] + clear + 0.01
      } else {
        const k = (clear + 0.01) / d
        px = g.x[i] + dx * k
        pz = g.z[i] + dz * k
      }
      pushed = true
      moved = true
    }
    if (!pushed) break
  }
  return moved ? [px, pz] : null
}
