/**
 * THE TOWN EDGE behind Tree Side's west fence: a row of plain backdrop
 * buildings on the strip of ground between the boundary fence and the west
 * shore, map rows 9-15 (z = -140 .. 0).
 *
 * The owner asked for "some buildings ... not depth, not more detailed, just
 * buildings that feel like buildings from far off. You can't enter them." So
 * these are boxes: 2-5 floor shophouses and houses in Kochi washes, a couple of
 * taller blocks, Mangalore-tile hip roofs or flat roofs with a water tank.
 * Windows, lit rooms and tile courses are all drawn by the city's shared facade
 * shader (`facade.ts`), so there are no interiors and no extra geometry.
 *
 * This file is the PLAN only (no three, no React) so `festivalSolids` can read
 * it for collision without pulling in a renderer. The mesh is built in
 * `backdropTownGeometry.ts` and mounted by `BackdropTown.tsx`.
 *
 * DERIVED, not measured: each building's slot is fitted between the shoreline
 * (`extent.onLand` / `fence/plan.overWater`) and the fence's own posts as they
 * stand now, so if the fence or the shore move, the row re-fits (and a slot
 * too narrow for a building is simply left empty). Deterministic from
 * `createRng(BACKDROP_TOWN_SEED)`.
 *
 * FRAME: world metres, +x east, +z south, y = 0 at ground.
 */

import { LAND_OUTER, onLand } from './extent'
import { createRng } from '../layout'
import { FENCE, overWater } from '../fence/plan'
import type { Solid } from '../navigation/festivalSolids'

export const BACKDROP_TOWN_SEED = 0x70a1c0

/** Map rows 9..15 on the aerial grid (`map/grid.ts`): z = -140 .. 0. */
export const BACKDROP_TOWN_Z: readonly [number, number] = [-140, 0]

/** Floor-to-floor height; the same figure the facade shader's grid uses. */
export const BACKDROP_STOREY = 3.2

/** Eave overhang of a tiled roof past the walls, metres. */
export const BACKDROP_EAVE = 0.45

/** Clear ground kept from the water's edge to the back wall, metres. */
const SHORE_SETBACK = 2.2
/** Clear ground kept from the fence line to the front wall, metres. */
const FENCE_CLEAR = 2.4
/** Narrowest building worth putting up, metres either way. */
const MIN_SIZE = 5

export type BackdropRoof = 'tile' | 'flat'

export type BackdropBuilding = {
  readonly id: number
  /** Wall footprint, axis-aligned. */
  readonly minX: number
  readonly maxX: number
  readonly minZ: number
  readonly maxZ: number
  readonly floors: number
  /** Wall height, metres. */
  readonly height: number
  readonly roof: BackdropRoof
  /** A black poly water tank on a flat roof. */
  readonly tank: boolean
  /** One of the taller blocks. */
  readonly tall: boolean
  /** Index into the wash palette. */
  readonly wash: number
  /** 0..1, feeds the facade shader's per-building window hash. */
  readonly seed: number
}

/** Walls: off-white, pale yellow, light blue, terracotta, pastel green, pink. */
export const BACKDROP_WASHES = [
  '#f1ece0',
  '#ece4d0',
  '#f2dc9a',
  '#e9cf86',
  '#bcd3e2',
  '#a9c6da',
  '#d39a74',
  '#c98a66',
  '#c3dcc0',
  '#b0cfae',
  '#ecc9c0',
] as const

/** First dry x walking east from the open water, at this z. */
function shoreXAt(z: number): number {
  for (let x = LAND_OUTER.minX - 1; x < LAND_OUTER.minX + 60; x += 0.25) {
    if (onLand(x, z) && !overWater(x, z)) return x
  }
  return Infinity
}

/** The westernmost fence post within `pad` metres of the z range. */
function fenceXNear(z0: number, z1: number, pad = 3.5): number {
  let x = Infinity
  for (const p of FENCE.treeSide.posts) {
    if (p.z >= z0 - pad && p.z <= z1 + pad) x = Math.min(x, p.x)
  }
  return x
}

/** Shore x for a whole z range: the furthest east it reaches. */
function shoreXOver(z0: number, z1: number): number {
  let x = -Infinity
  for (let z = z0 - 1; z <= z1 + 1; z += 1) x = Math.max(x, shoreXAt(z))
  return Math.max(x, shoreXAt(z1 + 1))
}

function plan(): BackdropBuilding[] {
  const rng = createRng(BACKDROP_TOWN_SEED)
  const [zStart, zEnd] = [BACKDROP_TOWN_Z[0] + 2, BACKDROP_TOWN_Z[1] - 2]
  // Where along the row the two taller blocks go up: the first slot past each.
  const tallAt = [-104, -44]
  const out: BackdropBuilding[] = []
  let z = zStart + rng() * 1.5
  let talls = 0
  while (z < zEnd - MIN_SIZE) {
    const tall = talls < tallAt.length && z >= tallAt[talls]
    let width = tall ? 11 + rng() * 3 : 6 + rng() * 6.5
    width = Math.min(width, zEnd - z)
    const z0 = z
    const z1 = z + width
    const gap = 1.2 + rng() * 1.8
    const back = shoreXOver(z0, z1) + SHORE_SETBACK + BACKDROP_EAVE
    const front = fenceXNear(z0, z1) - FENCE_CLEAR - BACKDROP_EAVE
    const room = front - back
    if (width < MIN_SIZE || room < MIN_SIZE || !Number.isFinite(room)) {
      z = z1 + gap
      continue
    }
    const depth = Math.min(room, tall ? 9 + rng() * 3 : 6 + rng() * 5)
    // Mostly up against the fence side, some stepped back a little: a street
    // line that a town grew into, not one that was surveyed.
    const maxX = front - rng() * (room - depth) * 0.5
    const floors = tall ? 6 + Math.floor(rng() * 2) : [2, 2, 3, 3, 3, 4, 4, 5][Math.floor(rng() * 8)]
    const roof: BackdropRoof = !tall && rng() < (floors <= 3 ? 0.6 : 0.3) ? 'tile' : 'flat'
    out.push({
      id: out.length,
      minX: maxX - depth,
      maxX,
      minZ: z0,
      maxZ: z1,
      floors,
      height: floors * BACKDROP_STOREY + 0.5,
      roof,
      tank: roof === 'flat' && rng() < 0.7,
      tall,
      wash: Math.floor(rng() * BACKDROP_WASHES.length),
      seed: rng(),
    })
    if (tall) talls += 1
    z = z1 + gap
  }
  return out
}

/** The row, built once at module load. */
export const BACKDROP_TOWN: readonly BackdropBuilding[] = plan()

/** The full footprint including a tiled roof's eaves, for clearance checks. */
export function backdropOutline(b: BackdropBuilding): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const e = b.roof === 'tile' ? BACKDROP_EAVE : 0
  return { minX: b.minX - e, maxX: b.maxX + e, minZ: b.minZ - e, maxZ: b.maxZ + e }
}

/** One solid box per building, so nothing walks through a wall. */
export function backdropTownSolids(): Solid[] {
  return BACKDROP_TOWN.map((b) => ({
    kind: 'box' as const,
    tag: 'wall' as const,
    x: (b.minX + b.maxX) / 2,
    z: (b.minZ + b.maxZ) / 2,
    hu: (b.maxX - b.minX) / 2 + 0.1,
    hv: (b.maxZ - b.minZ) / 2 + 0.1,
    cu: 1,
    su: 0,
  }))
}
