/**
 * THE SKYLINE: the Kochi waterfront city round the festival, seen from far
 * off and never entered.
 *
 * The owner on the old row of boxy cream blocks (2026-12-25): "these
 * buildings feel very dummy ... only seen from far, so no depth detail
 * needed, but the shape and all feels very low quality. Do Ernakulam
 * buildings like Marine Drive ... also add buildings at the empty corners so
 * the corners are hidden." So this is a Marine Drive style skyline: glass
 * towers on podiums, a curved glass hotel tower, white hotel blocks with a
 * crown, slim residential towers with balcony bands and fins, mid-rise flats,
 * and low heritage houses with tiled roofs in front, with coconut palms along
 * the water. No real names or logos anywhere.
 *
 * TWO PLACES, ONE PLAN:
 *
 *   near   the strips of ground OUTSIDE the boundary fence -- Tree Side's west
 *          strip and both its corners, Party Side's west and north strips --
 *          which were the bare fenced lawn in the owner's corner screenshot.
 *          Fitted by DERIVATION between the shoreline (`extent.onLand`,
 *          `fence/plan.overWater`) and the fence posts, so if either moves
 *          the row re-fits. Nobody can walk here (the fence has no gates out),
 *          but every near building still gets a solid box.
 *   far    the city across the backwater, in the city zones of the far
 *          landmass (`backdrop/land.ts` BACKDROP_CITY_ZONES): Ernakulam's
 *          Marine Drive line to the north -- the skyline over the festival in
 *          the opening shot -- and the lower Mattancherry side to the west.
 *          Rows parallel to the far shore, each building turned to face the
 *          festival, standing on `backdropGroundY`.
 *
 * Heights are where the opening view is protected: the Party Side north strip
 * stands right behind the main stage, wheel and DJ stage in the establishing
 * shot, so it is capped low (heritage and mid-rise); the towers stand on the
 * west strips and across the water. `tests/unit/backdropTown.test.ts` projects the
 * opening shot and checks no building covers a subject.
 *
 * This file is the PLAN only (no three, no React) so `festivalSolids` can read
 * it for collision. Geometry: `backdropTownGeometry.ts`. Mount: `TownBackdrop.tsx`.
 *
 * FRAME: world metres, +x east, +z south, y = 0 at ground. Deterministic.
 */

import { LAND_CORE, LAND_EDGE, LAND_OUTER } from './extent'
import { CHANNEL, OPEN_WATER } from '../marine/composition'
import { createRng } from '../layout'
import { FENCE } from '../fence/plan'
import type { Solid } from '../navigation/festivalSolids'
import {
  BACKDROP_CITY_ZONES,
  atBearing,
  backdropGroundY,
  backdropInnerRadius,
  inBackdropLand,
  inCityZone,
  type CityZone,
} from '../backdrop/land'

export const BACKDROP_TOWN_SEED = 0x70a1c0

/** Floor-to-floor height of the skyline, metres (the shader's storey). */
export const BACKDROP_STOREY = 3.3

/** Eave overhang of a tiled heritage roof past its walls, metres. */
export const BACKDROP_EAVE = 0.45

/** Clear ground kept from the water's edge to any wall, metres. */
const SHORE_SETBACK = 2.2
/** Clear ground kept from the fence posts to any wall, metres. */
const FENCE_CLEAR = 2.6
/** Narrowest building worth putting up, metres either way. */
const MIN_SIZE = 5.5

export type SkylineKind =
  /** Glass curtain-wall tower on a podium, set back once or twice, open crown frame. */
  | 'glassTower'
  /** Tall curved glass hotel tower, stepped top, LED edges. */
  | 'curvedHotel'
  /** Classic white hotel block with balcony bands and a pavilion crown. */
  | 'whiteHotel'
  /** Slim residential tower: balcony bands, white fins, lift head and tanks. */
  | 'slimResidential'
  /** 5-10 floor apartment block, flat roof with tanks. */
  | 'midRise'
  /** 2-3 floor Kochi heritage house, arched windows, Mangalore tile roof. */
  | 'heritage'

/** Floor range per kind. The test holds every building inside its range. */
export const KIND_FLOORS: Readonly<Record<SkylineKind, readonly [number, number]>> = {
  glassTower: [15, 30],
  curvedHotel: [18, 28],
  whiteHotel: [11, 18],
  slimResidential: [13, 24],
  midRise: [5, 10],
  heritage: [2, 3],
}

export type BackdropBuilding = {
  readonly id: number
  readonly kind: SkylineKind
  /** Footprint centre. */
  readonly x: number
  readonly z: number
  /** Ground under it: 0 on the festival's land, `backdropGroundY` across the water. */
  readonly y: number
  /** Footprint size along the building's local x (its main face) and z. */
  readonly w: number
  readonly d: number
  /** Turn about +y, radians: local +z faces (sin yaw, cos yaw). */
  readonly yaw: number
  readonly floors: number
  /** Height of the main body's roof, metres (crowns and masts go higher). */
  readonly height: number
  /** Index into `BACKDROP_WASHES`. */
  readonly wash: number
  /** 0..1: the shader's per-building window hash and the shape's dice. */
  readonly seed: number
  /** On the festival's own land (gets a solid), or across the water. */
  readonly near: boolean
  /** Which strip or city zone placed it. */
  readonly zone: string
}

export type BackdropPalm = {
  readonly x: number
  readonly z: number
  readonly height: number
  readonly seed: number
  /** Ground height at the trunk. */
  readonly y: number
  /** On the festival's own land, or across the water. */
  readonly near: boolean
}

/**
 * Wall colours: Kochi's modern whites, creams, greys and sand, a few warm
 * washes for the heritage houses. Glass colour is the shader's, from the seed.
 */
export const BACKDROP_WASHES = [
  '#f2efe8', // white
  '#e9e4d8', // off-white
  '#ded8c8', // cream
  '#cfd2d4', // light grey
  '#b9bec3', // grey
  '#d8c8ac', // sand
  '#e6d3b8', // pale peach
  '#c7d2d8', // pale blue-grey
  '#e9c98b', // heritage yellow
  '#d39a74', // heritage terracotta
  '#c3dcc0', // heritage green
  '#ecd0c6', // heritage pink
] as const

const HERITAGE_WASHES = [8, 9, 10, 11, 0, 2]
const MODERN_WASHES = [0, 1, 2, 3, 4, 5, 6, 7]

/* ------------------------------------------------------------ the strips -- */

type Strip = {
  readonly id: string
  readonly x0: number
  readonly x1: number
  readonly z0: number
  readonly z1: number
  /** The long axis, which the row walks along. */
  readonly along: 'x' | 'z'
  /** Kinds this strip may hold, with weights. */
  readonly mix: readonly (readonly [SkylineKind, number])[]
  /**
   * Kinds that MUST stand from a given world coordinate on, in order: for an
   * end of the strip that shows bare from inside, where dice are not enough.
   */
  readonly fixed?: readonly (readonly [number, SkylineKind])[]
}

/**
 * Bounding boxes of the ground outside the fence. Generous on purpose: what
 * is actually built on is decided cell by cell from the shore and the fence.
 */
const STRIPS: readonly Strip[] = [
  {
    id: 'treeSideWest',
    x0: -162,
    x1: -126,
    z0: -150,
    z1: 30,
    along: 'z',
    mix: [
      ['heritage', 3],
      ['midRise', 3],
      ['slimResidential', 2],
      ['whiteHotel', 1],
    ],
    // The owner's bare corner: only the open sea behind it, so two tall blocks.
    fixed: [
      [-12, 'glassTower'],
      [5, 'slimResidential'],
    ],
  },
  {
    id: 'partySideWest',
    x0: -162,
    x1: -126,
    z0: -296,
    z1: -166,
    along: 'z',
    mix: [
      ['midRise', 3],
      ['heritage', 2],
      ['slimResidential', 2],
      ['glassTower', 1],
    ],
  },
  {
    id: 'partySideNorth',
    x0: -126,
    x1: 118,
    z0: -296,
    z1: -262,
    along: 'x',
    // Behind the stage, wheel and DJ in the opening shot: kept low.
    mix: [
      ['heritage', 4],
      ['midRise', 2],
    ],
  },
]

/** Cap on floors per strip, for the opening view. */
const STRIP_MAX_FLOORS: Readonly<Record<string, number>> = {
  treeSideWest: 20,
  partySideWest: 22,
  partySideNorth: 6,
}

/**
 * Crossings of a closed ring with the row z = `z`, sorted: exactly the edges
 * and the intersection formula of the crossing-number test every land and
 * water module here uses (`extent.inPolygon`, `fence/plan.inRing`), so
 * `insideRow(xs, x)` answers what that test answers at (x, z).
 */
function rowCrossings(edges: Float64Array, z: number): Float64Array {
  const xs: number[] = []
  for (let k = 0; k < edges.length; k += 4) {
    const xi = edges[k]
    const zi = edges[k + 1]
    const xj = edges[k + 2]
    const zj = edges[k + 3]
    if (zi > z !== zj > z) xs.push(((xj - xi) * (z - zi)) / (zj - zi) + xi)
  }
  return Float64Array.from(xs).sort()
}

/**
 * A ring's edges (xi, zi, xj, zj in the order the crossing test walks them)
 * that can cross a row between z0 and z1 -- the only ones `rowCrossings`
 * needs to look at for a strip.
 */
function edgesIn(ring: readonly (readonly [number, number])[], z0: number, z1: number): Float64Array {
  const out: number[] = []
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, zi] = ring[i]
    const [xj, zj] = ring[j]
    if (Math.max(zi, zj) < z0 || Math.min(zi, zj) > z1) continue
    out.push(xi, zi, xj, zj)
  }
  return Float64Array.from(out)
}

/** Inside by parity: an odd number of crossings strictly right of x. */
function insideRow(xs: Float64Array, x: number): boolean {
  let lo = 0
  let hi = xs.length
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (xs[m] <= x) lo = m + 1
    else hi = m
  }
  return ((xs.length - lo) & 1) === 1
}

const inBox = (b: { minX: number; maxX: number; minZ: number; maxZ: number }, x: number, z: number) =>
  x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ

/**
 * Where a wall may stand, as a 1 m grid over the strip (cell (i, j) has its
 * centre at (x0 + i + 0.5, z0 + j + 0.5)): dry, outside both fences, clear of
 * the fence posts, and with dry ground `SHORE_SETBACK` (rounded up to whole
 * cells) on every side. The land/water polygons are tested ONCE per cell and
 * the setback read off the grid, so the whole strip costs one pass.
 */
function clearGrid(strip: Strip, nx: number, nz: number): Uint8Array {
  const pad = Math.ceil(SHORE_SETBACK)
  const px = nx + 2 * pad
  const pz = nz + 2 * pad
  // `extent.onLand` and `fence/plan.overWater`, a row at a time: each ring is
  // cut once per row, then every cell is a binary search -- instead of a full
  // polygon walk per cell, which made this plan the slowest thing at load.
  const dry = new Uint8Array(px * pz)
  const zLo = strip.z0 - pad - 1
  const zHi = strip.z1 + pad + 1
  const landEdges = edgesIn(LAND_EDGE, zLo, zHi)
  const seaEdges = edgesIn(OPEN_WATER, zLo, zHi)
  const canalEdges = edgesIn(CHANNEL, zLo, zHi)
  for (let j = 0; j < pz; j += 1) {
    const z = strip.z0 + j - pad + 0.5
    const land = rowCrossings(landEdges, z)
    const sea = rowCrossings(seaEdges, z)
    const canal = rowCrossings(canalEdges, z)
    for (let i = 0; i < px; i += 1) {
      const x = strip.x0 + i - pad + 0.5
      const onIt = inBox(LAND_OUTER, x, z) && (inBox(LAND_CORE, x, z) || insideRow(land, x))
      dry[j * px + i] = onIt && !insideRow(sea, x) && !insideRow(canal, x) ? 1 : 0
    }
  }
  // `fence/plan.fencedLandAt`, by rows the same way.
  const fenced = new Uint8Array(nx * nz)
  const rings = Object.values(FENCE).map((land) => edgesIn(land.enclosure, zLo, zHi))
  for (let j = 0; j < nz; j += 1) {
    const z = strip.z0 + j + 0.5
    const cuts = rings.map((r) => rowCrossings(r, z))
    for (let i = 0; i < nx; i += 1) {
      const x = strip.x0 + i + 0.5
      if (cuts.some((xs) => insideRow(xs, x))) fenced[j * nx + i] = 1
    }
  }
  // Every cell within FENCE_CLEAR of a post, stamped from the posts' side.
  const R = Math.ceil(FENCE_CLEAR)
  for (const land of Object.values(FENCE)) {
    for (const p of land.posts) {
      const ci = Math.floor(p.x - strip.x0)
      const cj = Math.floor(p.z - strip.z0)
      for (let j = cj - R; j <= cj + R; j += 1) {
        if (j < 0 || j >= nz) continue
        for (let i = ci - R; i <= ci + R; i += 1) {
          if (i < 0 || i >= nx) continue
          const dx = p.x - (strip.x0 + i + 0.5)
          const dz = p.z - (strip.z0 + j + 0.5)
          if (dx * dx + dz * dz < FENCE_CLEAR * FENCE_CLEAR) fenced[j * nx + i] = 1
        }
      }
    }
  }
  const ok = new Uint8Array(nx * nz)
  const d = (i: number, j: number) => dry[(j + pad) * px + i + pad]
  for (let j = 0; j < nz; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      if (!d(i, j) || !d(i + pad, j) || !d(i - pad, j) || !d(i, j + pad) || !d(i, j - pad)) continue
      if (!fenced[j * nx + i]) ok[j * nx + i] = 1
    }
  }
  return ok
}

function pick<T>(rng: () => number, mix: readonly (readonly [T, number])[]): T {
  let total = 0
  for (const [, w] of mix) total += w
  let r = rng() * total
  for (const [k, w] of mix) {
    r -= w
    if (r <= 0) return k
  }
  return mix[mix.length - 1][0]
}

function floorsFor(kind: SkylineKind, rng: () => number, cap = Infinity): number {
  const [lo, hi] = KIND_FLOORS[kind]
  return Math.max(lo, Math.min(cap, lo + Math.floor(rng() * (hi - lo + 1))))
}

/** Preferred footprint (along, across) for a kind, metres. */
function sizeFor(kind: SkylineKind, rng: () => number): [number, number] {
  switch (kind) {
    case 'heritage':
      return [7 + rng() * 6, 7 + rng() * 4]
    case 'midRise':
      return [12 + rng() * 8, 10 + rng() * 4]
    case 'slimResidential':
      return [10 + rng() * 3, 10 + rng() * 2]
    case 'whiteHotel':
      return [18 + rng() * 6, 12 + rng() * 3]
    case 'glassTower':
      return [14 + rng() * 6, 13 + rng() * 4]
    case 'curvedHotel':
      return [22 + rng() * 6, 14 + rng() * 3]
  }
}

/** Smallest footprint a kind still reads as itself at, metres. */
const MIN_FOR: Readonly<Record<SkylineKind, number>> = {
  heritage: MIN_SIZE,
  midRise: 8,
  slimResidential: 8.5,
  whiteHotel: 10,
  glassTower: 10,
  curvedHotel: 12,
}

type Placed = { b: Omit<BackdropBuilding, 'id'>; minX: number; maxX: number; minZ: number; maxZ: number }

/** The row along one strip: a 1 m clearance grid, then rectangles packed along it. */
function fillStrip(strip: Strip, rng: () => number, placed: Placed[], palms: BackdropPalm[]) {
  const nx = Math.ceil(strip.x1 - strip.x0)
  const nz = Math.ceil(strip.z1 - strip.z0)
  const ok = clearGrid(strip, nx, nz)
  const alongN = strip.along === 'z' ? nz : nx
  const acrossN = strip.along === 'z' ? nx : nz
  const cell = (a: number, c: number) => (strip.along === 'z' ? ok[a * nx + c] : ok[c * nx + a])
  const used = new Uint8Array(nx * nz)
  const mark = (a: number, c: number) => {
    if (strip.along === 'z') used[a * nx + c] = 1
    else used[c * nx + a] = 1
  }
  const isUsed = (a: number, c: number) => (strip.along === 'z' ? used[a * nx + c] : used[c * nx + a])
  const cap = STRIP_MAX_FLOORS[strip.id] ?? 30

  let a = Math.floor(rng() * 2)
  let fixedDone = 0
  while (a < alongN - MIN_SIZE) {
    // The next kept slot, in cells along the strip: nothing earlier may cross it.
    const kept = strip.fixed?.[fixedDone]
    const keptAt = kept ? kept[0] - (strip.along === 'z' ? strip.z0 : strip.x0) : Infinity
    const isKept = kept !== undefined && a >= keptAt
    if (!isKept && keptAt - a < MIN_SIZE + 1) {
      a = keptAt
      continue
    }
    const kind = isKept ? kept[1] : pick(rng, strip.mix)
    const [wantAlong, wantAcross] = sizeFor(kind, rng)
    let len = Math.min(Math.round(wantAlong), alongN - a, isKept ? Infinity : keptAt - 1 - a)
    // The longest run of across-cells clear over the whole slot.
    let best: [number, number] = [0, -1]
    for (; len >= MIN_FOR[kind]; len -= 1) {
      let run = 0
      best = [0, -1]
      for (let c = 0; c < acrossN; c += 1) {
        let all = true
        for (let k = a; k < a + len && all; k += 1) all = cell(k, c) === 1
        run = all ? run + 1 : 0
        if (run > best[1] - best[0] + 1) best = [c - run + 1, c]
      }
      if (best[1] - best[0] + 1 >= MIN_FOR[kind]) break
    }
    const room = best[1] - best[0] + 1
    if (len < MIN_FOR[kind] || room < MIN_FOR[kind]) {
      a += 2
      continue
    }
    if (isKept) fixedDone += 1
    const depth = Math.min(room, Math.round(wantAcross))
    // Mostly hard up against the fence side (the side seen from inside), some
    // set back: a street line a town grew into, not one that was surveyed.
    const slack = room - depth
    const c0 = best[0] + Math.round(slack * (0.5 + 0.5 * rng()))
    const [ax0, ax1] = [a, a + len]
    const [cx0, cx1] = [c0, c0 + depth]
    for (let k = ax0; k < ax1; k += 1) for (let c = cx0; c < cx1; c += 1) mark(k, c)
    const minX = strip.x0 + (strip.along === 'z' ? cx0 : ax0)
    const maxX = strip.x0 + (strip.along === 'z' ? cx1 : ax1)
    const minZ = strip.z0 + (strip.along === 'z' ? ax0 : cx0)
    const maxZ = strip.z0 + (strip.along === 'z' ? ax1 : cx1)
    const floors = floorsFor(kind, rng, cap)
    // The heritage tile roof overhangs: pull the walls in by the eave.
    const inset = kind === 'heritage' ? BACKDROP_EAVE : 0
    const w = maxX - minX - 2 * inset
    const d = maxZ - minZ - 2 * inset
    placed.push({
      minX,
      maxX,
      minZ,
      maxZ,
      b: {
        kind,
        x: (minX + maxX) / 2,
        z: (minZ + maxZ) / 2,
        y: 0,
        // Main face toward the festival: along the strip's long axis.
        w: strip.along === 'z' ? d : w,
        d: strip.along === 'z' ? w : d,
        yaw: strip.along === 'z' ? Math.PI / 2 : 0,
        floors,
        height: floors * BACKDROP_STOREY + (kind === 'heritage' ? 0.6 : 0),
        wash: kind === 'heritage' ? HERITAGE_WASHES[Math.floor(rng() * HERITAGE_WASHES.length)] : MODERN_WASHES[Math.floor(rng() * MODERN_WASHES.length)],
        seed: rng(),
        near: true,
        zone: strip.id,
      },
    })
    a = ax1 + 1 + Math.floor(rng() * 3)
  }

  // Coconut palms on the clear ground left over: the shore side and the gaps.
  let tries = 0
  const want = Math.round((alongN * acrossN) / 160)
  let got = 0
  while (got < want && tries < want * 25) {
    tries += 1
    const ka = Math.floor(rng() * alongN)
    const kc = Math.floor(rng() * acrossN)
    if (!cell(ka, kc) || isUsed(ka, kc)) continue
    // Not hard against a wall: two cells of air round the trunk.
    let near = false
    for (let da = -2; da <= 2 && !near; da += 1) {
      for (let dc = -2; dc <= 2 && !near; dc += 1) {
        const qa = ka + da
        const qc = kc + dc
        if (qa >= 0 && qa < alongN && qc >= 0 && qc < acrossN && isUsed(qa, qc)) near = true
      }
    }
    if (near) continue
    const x = strip.x0 + (strip.along === 'z' ? kc : ka) + 0.5
    const z = strip.z0 + (strip.along === 'z' ? ka : kc) + 0.5
    if (palms.some((p) => Math.hypot(p.x - x, p.z - z) < 4.5)) continue
    palms.push({ x, z, y: 0, height: 9 + rng() * 7, seed: rng(), near: true })
    got += 1
  }
}

/* ------------------------------------------------- the city across water -- */

const DEG = Math.PI / 180

/**
 * Lowest far-land ground a building or palm may stand on, metres. The far
 * shore ramps from under the sea (`backdrop/land.SHORE_FOOT_Y`) up to the dry
 * lowland; anything below this would read as standing in the water.
 */
export const DRY_GROUND_Y = 0.1

/** Lowest far-land ground under a footprint (centre and corners). */
function groundUnder(x: number, z: number, r: number): number {
  let y = backdropGroundY(x, z)
  for (const [dx, dz] of [[r, r], [r, -r], [-r, r], [-r, -r]]) y = Math.min(y, backdropGroundY(x + dx, z + dz))
  return y
}

/**
 * One city zone, packed in rows parallel to its far shore. The front row is
 * the Marine Drive line: hotels and towers with low heritage houses between,
 * coconut palms along the water in front. The rows behind are flats and more
 * towers, thinning out inland. Every building turns to face the festival.
 */
function fillCityZone(zone: CityZone, rng: () => number, placed: Placed[], palms: BackdropPalm[]) {
  const span = (((zone.to - zone.from) % 360) + 360) % 360
  const [d0, d1] = zone.depth
  const inZone = (x: number, z: number) => inBackdropLand(x, z) && inCityZone(x, z)?.name === zone.name
  const frontMix: readonly (readonly [SkylineKind, number])[] = zone.primary
    ? [
        ['glassTower', 3],
        ['curvedHotel', 1.2],
        ['whiteHotel', 2],
        ['slimResidential', 3],
        ['heritage', 1.5],
      ]
    : [
        ['heritage', 3],
        ['midRise', 3],
        ['whiteHotel', 1],
        ['slimResidential', 1],
      ]
  const backMix: readonly (readonly [SkylineKind, number])[] = zone.primary
    ? [
        ['glassTower', 2],
        ['slimResidential', 3],
        ['midRise', 3],
        ['whiteHotel', 1],
        ['curvedHotel', 0.4],
      ]
    : [
        ['midRise', 4],
        ['heritage', 2],
        ['slimResidential', 1],
      ]
  const floorCap = zone.primary ? Infinity : 12

  // Palms first, along the water's edge in front of everything.
  for (let b = zone.from + 1; b < zone.from + span - 1; ) {
    const inner = backdropInnerRadius(b)
    if (!Number.isFinite(inner)) {
      b += 1
      continue
    }
    const r = inner + d0 - 1 + rng() * 2
    const [x, z] = atBearing(b, r)
    const gy = backdropGroundY(x, z)
    if (inZone(x, z) && gy >= DRY_GROUND_Y) palms.push({ x, z, y: gy, height: 9 + rng() * 6, seed: rng(), near: false })
    b += (6 + rng() * 7) / r / DEG
  }

  let depth = d0 + 5
  let row = 0
  while (depth < d1 - 12) {
    const front = row === 0
    let rowDepth = 0
    let b = zone.from + rng() * 1.5
    while (b < zone.from + span) {
      const inner = backdropInnerRadius(b)
      if (!Number.isFinite(inner)) {
        b += 1
        continue
      }
      const kind = pick(rng, front ? frontMix : backMix)
      const [w, d] = sizeFor(kind, rng)
      const r = inner + depth + d / 2 + (front ? 0 : rng() * 5)
      const bc = b + (w / 2 / r) / DEG
      const [x, z] = atBearing(bc, r)
      const step = ((w + (3 + rng() * 8) / zone.density) / r) / DEG
      const half = Math.hypot(w, d) / 2
      if (r + d / 2 > inner + d1 || !inZone(x, z)) {
        b += step
        continue
      }
      // All four corners in the zone too, so nothing hangs over the shore.
      const yaw = -bc * DEG + (rng() - 0.5) * 0.12
      const c = Math.cos(yaw)
      const sn = Math.sin(yaw)
      let corners = true
      for (const [lx, lz] of [[w / 2, d / 2], [-w / 2, d / 2], [w / 2, -d / 2], [-w / 2, -d / 2]]) {
        if (!inZone(x + lx * c + lz * sn, z - lx * sn + lz * c)) corners = false
      }
      // And dry: the far shore ramps up out of the sea, so a footprint on the
      // ramp would stand in water. Every corner on ground above the tide.
      const ground = groundUnder(x, z, half)
      if (!corners || ground < DRY_GROUND_Y) {
        b += step
        continue
      }
      // Rows further inland stand a little taller: the CBD rising behind the drive.
      const floors = floorsFor(kind, rng, floorCap)
      placed.push({
        minX: x - half,
        maxX: x + half,
        minZ: z - half,
        maxZ: z + half,
        b: {
          kind,
          x,
          z,
          y: ground - 0.4,
          w,
          d,
          yaw,
          floors,
          height: floors * BACKDROP_STOREY + (kind === 'heritage' ? 0.6 : 0),
          wash:
            kind === 'heritage' || !zone.primary
              ? HERITAGE_WASHES[Math.floor(rng() * HERITAGE_WASHES.length)]
              : MODERN_WASHES[Math.floor(rng() * MODERN_WASHES.length)],
          seed: rng(),
          near: false,
          zone: zone.name,
        },
      })
      rowDepth = Math.max(rowDepth, d)
      b += step
    }
    depth += Math.max(rowDepth, 10) + (6 + rng() * 8) / zone.density
    row += 1
  }
}

/** The whole plan, computed afresh (module load uses it once; the test times it). */
export function buildSkylinePlan(zones: readonly CityZone[] = BACKDROP_CITY_ZONES): { buildings: BackdropBuilding[]; palms: BackdropPalm[] } {
  const rng = createRng(BACKDROP_TOWN_SEED)
  const placed: Placed[] = []
  const palms: BackdropPalm[] = []
  for (const strip of STRIPS) fillStrip(strip, rng, placed, palms)
  for (const zone of zones) fillCityZone(zone, rng, placed, palms)
  return {
    buildings: placed.map((p, id) => ({ id, ...p.b })),
    palms,
  }
}

const PLAN = buildSkylinePlan()

/** Every skyline building, built once at module load. */
export const BACKDROP_TOWN: readonly BackdropBuilding[] = PLAN.buildings

/** The coconut palms along the water and in the gaps. */
export const BACKDROP_PALMS: readonly BackdropPalm[] = PLAN.palms

/** The axis-aligned box round a building's walls plus any eave, for clearance checks. */
export function backdropOutline(b: BackdropBuilding): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const e = b.kind === 'heritage' ? BACKDROP_EAVE : 0
  const c = Math.abs(Math.cos(b.yaw))
  const s = Math.abs(Math.sin(b.yaw))
  const hx = (b.w / 2 + e) * c + (b.d / 2 + e) * s
  const hz = (b.w / 2 + e) * s + (b.d / 2 + e) * c
  return { minX: b.x - hx, maxX: b.x + hx, minZ: b.z - hz, maxZ: b.z + hz }
}

/** One solid box per building on the festival's land, so nothing walks through a wall. */
export function backdropTownSolids(): Solid[] {
  return BACKDROP_TOWN.filter((b) => b.near).map((b) => ({
    kind: 'box' as const,
    tag: 'wall' as const,
    x: b.x,
    z: b.z,
    hu: b.w / 2 + 0.1,
    hv: b.d / 2 + 0.1,
    cu: Math.cos(b.yaw),
    su: -Math.sin(b.yaw),
  }))
}
