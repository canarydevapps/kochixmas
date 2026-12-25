/**
 * The bank under every land edge: a stone retaining wall from the ground at
 * y = 0 down past the water.
 *
 * WHY. The land is one flat fill at y = 0 (`Terrain`) and the water is 2.4 m
 * below it (`SEA_WALL_DROP`), with the horizon sea at -3.0 under everything.
 * Nothing filled the 2.4 m between them, so every bank in the world was the
 * edge of a sheet of paper: from the canal you looked UNDER the land at the
 * horizon sea, which showed as a pale wedge between the water's edge and the
 * land's (the owner, 2026-12-25: "why the gaps, just a paper plane"). Kochi's
 * canals and backwater edges are walled in laterite and granite block, so
 * that is what goes in: a vertical wall laid in courses, with a pale coping,
 * a dark wet band above the waterline and weed below it.
 *
 * WHERE. Along every edge of the ground fill -- its shoreline ring and every
 * water hole cut in it -- wherever there is ground on one side and none on
 * the other. A hole edge lying exactly on the shoreline (open water running
 * off the land's rectangle) has no ground on either side and gets nothing,
 * so no wall stands out in open water. Edges a module builds its own shore on
 * (the beach's sand slope) are skipped through `skip`.
 *
 * BUDGET. One merged, vertex-coloured, flat-shaded geometry: one draw call.
 * Pure: no React, no renderer, so tests can build and measure it in Node.
 */

import { BufferAttribute, BufferGeometry, Color } from 'three'
import { inBeachFootprint } from '../beach/plan'
import { onLand } from './extent'

export type Vec2 = readonly [number, number]

export type BankWallOptions = {
  /** Is there ground (the y = 0 fill) at this point? */
  ground: (x: number, z: number) => boolean
  /** Is this point over the composed water (as opposed to the horizon sea)? */
  wet: (x: number, z: number) => boolean
  /** Optional: true where another module owns the shore (no wall). */
  skip?: (x: number, z: number) => boolean
  /** Still-water level of the composed water. Default -2.4. */
  waterY?: number
  /** Level of the horizon sea beyond the land. Default -3.0. */
  seaY?: number
}

export type BankWallResult = {
  geometry: BufferGeometry
  triangles: number
  /** Total length of wall laid, metres. */
  length: number
  /** The wall's runs, as segments [ax, az, bx, bz, ...]. For the tests. */
  segments: Float64Array
}

/** Longest block along the wall, metres. */
export const BLOCK_LENGTH = 1.25
/** Height of the coping course, metres. */
export const COPING = 0.3
/** Nominal course height, metres. */
export const COURSE = 0.45
/** How far the wall runs on below the waterline, metres. */
export const BELOW_WATER = 0.95
/** How far either side of an edge the classifier probes, metres. */
const PROBE = 0.3

/** Stone, by day. Close to the walkway's sea wall (#7f7a72) so they read as one build. */
const STONES = ['#8a8174', '#7e766a', '#958b7d', '#847a6d', '#8f8477', '#7a7266'] as const
const COPING_TONE = '#a59d90'
/** Weed and silt at and below the waterline. */
const WEED = '#2f3427'

function hash(i: number, salt: number): number {
  let h = Math.imul(i | 0, 374761393) ^ Math.imul(salt | 0, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** Course boundaries, top (0) to bottom, for a wall whose water stands at `waterY`. */
export function courses(waterY: number): number[] {
  const drop = -waterY
  const ys = [0, -COPING]
  const n = Math.max(1, Math.round((drop - COPING) / COURSE))
  for (let k = 1; k <= n; k += 1) ys.push(-COPING - ((drop - COPING) * k) / n)
  ys.push(waterY - BELOW_WATER)
  return ys
}

type Piece = { a: Vec2; b: Vec2; nx: number; nz: number; waterY: number }

/**
 * The wall's runs: every piece of `rings` with ground on exactly one side,
 * with its outward normal (pointing away from the ground) and its water level.
 */
export function bankPieces(rings: readonly (readonly Vec2[])[], options: BankWallOptions): Piece[][] {
  const waterY = options.waterY ?? -2.4
  const seaY = options.seaY ?? -3.0
  const runs: Piece[][] = []
  for (const ring of rings) {
    const n = ring.length
    if (n < 3) continue
    let run: Piece[] = []
    const flush = () => {
      if (run.length > 0) runs.push(run)
      run = []
    }
    for (let i = 0; i < n; i += 1) {
      const p = ring[i]
      const q = ring[(i + 1) % n]
      const dx = q[0] - p[0]
      const dz = q[1] - p[1]
      const len = Math.hypot(dx, dz)
      if (len < 1e-6) continue
      const ux = dx / len
      const uz = dz / len
      const steps = Math.max(1, Math.ceil(len / BLOCK_LENGTH))
      for (let k = 0; k < steps; k += 1) {
        const a: Vec2 = [p[0] + (dx * k) / steps, p[1] + (dz * k) / steps]
        const b: Vec2 = [p[0] + (dx * (k + 1)) / steps, p[1] + (dz * (k + 1)) / steps]
        const mx = (a[0] + b[0]) / 2
        const mz = (a[1] + b[1]) / 2
        // Left-hand normal; which side is ground decides the outward one.
        const lx = -uz
        const lz = ux
        const gl = options.ground(mx + lx * PROBE, mz + lz * PROBE)
        const gr = options.ground(mx - lx * PROBE, mz - lz * PROBE)
        if (gl === gr) {
          flush()
          continue
        }
        const nx = gl ? -lx : lx
        const nz = gl ? -lz : lz
        const gx = mx - nx * PROBE
        const gz = mz - nz * PROBE
        if (options.skip?.(gx, gz)) {
          flush()
          continue
        }
        const w = options.wet(mx + nx * PROBE, mz + nz * PROBE) ? waterY : seaY
        const last = run[run.length - 1]
        // A change of water level starts a new run, so courses line up.
        if (last && last.waterY !== w) flush()
        run.push({ a, b, nx, nz, waterY: w })
      }
    }
    flush()
  }
  return runs
}

/** Builds the merged wall. */
export function buildBankWalls(rings: readonly (readonly Vec2[])[], options: BankWallOptions): BankWallResult {
  const runs = bankPieces(rings, options)
  const positions: number[] = []
  const normals: number[] = []
  const colors: number[] = []
  const index: number[] = []
  const segments: number[] = []
  const stones = STONES.map((s) => new Color(s))
  const coping = new Color(COPING_TONE)
  const weed = new Color(WEED)
  const c = new Color()
  let length = 0
  let block = 0

  const quad = (a: Vec2, b: Vec2, y0: number, y1: number, nx: number, nz: number, col: Color) => {
    const base = positions.length / 3
    positions.push(a[0], y0, a[1], b[0], y0, b[1], b[0], y1, b[1], a[0], y1, a[1])
    for (let k = 0; k < 4; k += 1) {
      normals.push(nx, 0, nz)
      colors.push(col.r, col.g, col.b)
    }
    // Front face towards +normal: (a, top) -> (a, bottom) -> (b, bottom).
    const ax = b[0] - a[0]
    const az = b[1] - a[1]
    // Cross of along x down: (ax, 0, az) x (0, -1, 0) = (az, 0, -ax).
    const facesOut = az * nx - ax * nz > 0
    if (facesOut) index.push(base, base + 1, base + 2, base, base + 2, base + 3)
    else index.push(base, base + 2, base + 1, base, base + 3, base + 2)
  }

  for (const run of runs) {
    const waterY = run[0].waterY
    const ys = courses(waterY)
    for (const piece of run) {
      length += Math.hypot(piece.b[0] - piece.a[0], piece.b[1] - piece.a[1])
      segments.push(piece.a[0], piece.a[1], piece.b[0], piece.b[1])
    }
    for (let course = 0; course < ys.length - 1; course += 1) {
      const y0 = ys[course]
      const y1 = ys[course + 1]
      const mid = (y0 + y1) / 2
      // Running bond: odd courses break joint at each piece's midpoint.
      const offset = course % 2 === 1
      for (let i = 0; i < run.length; i += 1) {
        const piece = run[i]
        block += 1
        const r = hash(block, course * 7 + 3)
        if (course === 0) c.copy(coping).multiplyScalar(0.92 + 0.14 * r)
        else c.copy(stones[Math.floor(r * stones.length) % stones.length]).multiplyScalar(0.9 + 0.16 * hash(block, 11))
        // Wet band: the metre above the waterline is darker, the last course
        // above it darker still and greening; below the water, weed.
        if (mid < waterY) c.copy(weed).multiplyScalar(0.8 + 0.3 * r)
        else {
          const wet = Math.min(1, Math.max(0, (waterY + 1.1 - mid) / 1.1))
          c.multiplyScalar(1 - 0.45 * wet)
          if (wet > 0.6) c.lerp(weed, 0.35 * (wet - 0.6) / 0.4)
        }
        const am: Vec2 = [(piece.a[0] + piece.b[0]) / 2, (piece.a[1] + piece.b[1]) / 2]
        if (!offset) {
          quad(piece.a, piece.b, y0, y1, piece.nx, piece.nz, c)
        } else {
          // [prev mid .. a] belongs to the block before; here: [a's half, b's half]
          // = from this piece's midpoint to the next piece's midpoint, bent at b.
          if (i === 0) quad(piece.a, am, y0, y1, piece.nx, piece.nz, c)
          const next = run[i + 1]
          quad(am, piece.b, y0, y1, piece.nx, piece.nz, c)
          if (next) {
            const bm: Vec2 = [(next.a[0] + next.b[0]) / 2, (next.a[1] + next.b[1]) / 2]
            quad(next.a, bm, y0, y1, next.nx, next.nz, c)
          }
        }
      }
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3))
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
  geometry.setIndex(index)
  geometry.computeBoundingSphere()
  return { geometry, triangles: index.length / 3, length, segments: Float64Array.from(segments) }
}

function pointInRing(h: readonly Vec2[], x: number, z: number): boolean {
  let inside = false
  for (let i = 0, j = h.length - 1; i < h.length; j = i++) {
    const a = h[i]
    const b = h[j]
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1] || 1e-12) + a[0]) {
      inside = !inside
    }
  }
  return inside
}

/**
 * The terrain's walls: `land` is the ground fill's outer ring (LAND_EDGE),
 * `holes` the water cut out of it exactly as Terrain cuts it (clipped to the
 * land), `water` the composed water unclipped (for the waterline).
 */
export function buildTerrainBanks(
  land: readonly Vec2[],
  holes: readonly (readonly Vec2[])[],
  water: readonly (readonly Vec2[])[],
): BankWallResult {
  const inAny = (rings: readonly (readonly Vec2[])[], x: number, z: number) => rings.some((r) => pointInRing(r, x, z))
  return buildBankWalls([land, ...holes], {
    ground: (x, z) => onLand(x, z) && !inAny(holes, x, z),
    wet: (x, z) => inAny(water, x, z),
    // The beach builds its own sand slope into the water.
    skip: (x, z) => inBeachFootprint(x, z, 0.5),
  })
}
