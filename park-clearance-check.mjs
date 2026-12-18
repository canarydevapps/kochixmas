/**
 * Does the Veli park clear the water?
 *
 * Loads the composed site and the park's site plan with jiti (which resolves
 * only from inside the project and cannot parse .tsx, so this lives at the
 * project root and touches .ts only) and asserts, in the COMPOSED WORLD frame:
 *
 *   1. BOUNDARY. Every path, bench, lamp, canopy, entrance and equipment piece
 *      -- as its real plan FOOTPRINT, not just its centre -- lies at or
 *      down-frame of `composition.PARK_NORTH_LIMIT`.
 *   2. WATER. None of that footprint is inside `CHANNEL` or `OPEN_WATER`
 *      (even-odd point-in-polygon against both rings).
 *   3. EXTENT. None of it is outside the park's west, east or south edge
 *      either, so "re-fitted" means re-fitted and not merely pushed sideways.
 *
 * Crowd zones are checked a little differently and the reason is in the code.
 *
 *   node park-clearance-check.mjs
 */

import { createJiti } from 'jiti'

const jiti = createJiti(import.meta.url)
const composition = await jiti.import('./src/world/marine/composition.ts')
const site = await jiti.import('./src/world/veli/park/site.ts')
const zones = await jiti.import('./src/world/veli/park/playZones.ts')

const { CHANNEL, OPEN_WATER, PARK_NORTH_LIMIT, TREE: COMPOSED_TREE } = composition
const {
  BENCHES,
  CANOPIES,
  ENTRANCES,
  EQUIPMENT,
  FORT,
  LAMPS,
  PARK,
  PATHS,
  TREE,
  parkEastEdgeAt,
} = site
const { PARK_WALKWAYS, PLAY_ZONES } = zones

/** The one offset the scene applies to the whole Veli cluster. */
const OFF = [COMPOSED_TREE[0] - TREE.x, COMPOSED_TREE[1] - TREE.z]

const inRing = (ring, x, z) => {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]
    const b = ring[i]
    if (a[1] > z !== b[1] > z && x < a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) {
      inside = !inside
    }
  }
  return inside
}
const inWater = (x, z) => inRing(CHANNEL, x, z) || inRing(OPEN_WATER, x, z)

const failures = []
let worstMargin = Infinity
let worstWhat = ''
let worstBuilt = Infinity
let worstBuiltWhat = ''
let worstWater = Infinity
let worstWaterWhat = ''
let samples = 0

/**
 * One footprint, as a ring of points in the VELI frame.
 *
 * `built` false is for things that are MEANT to straddle the edge now that
 * there is no fence -- a walking corridor, a standing area at an entrance --
 * so they are held to the water only, never to the park's own lines.
 */
function footprint(what, points, { built = true } = {}) {
  const boundary = built
  for (const [x, z] of points) {
    samples += 1
    const wz = z + OFF[1]
    const wx = x + OFF[0]
    if (boundary) {
      const clear = wz - PARK_NORTH_LIMIT
      if (clear < worstMargin) {
        worstMargin = clear
        worstWhat = what
      }
      // The boundary line itself sits ON the limit by construction, so the
      // interesting number is the tightest thing BUILT inside it.
      if (what !== 'park north edge' && clear < worstBuilt) {
        worstBuilt = clear
        worstBuiltWhat = what
      }
      if (clear < 0) {
        failures.push(
          `${what}: ${(-clear).toFixed(3)} m UP-FRAME of PARK_NORTH_LIMIT (world z ${wz.toFixed(2)})`,
        )
      }
    }
    if (inWater(wx, wz)) {
      failures.push(`${what}: IN WATER at world (${wx.toFixed(2)}, ${wz.toFixed(2)})`)
    }
    // Distance to the channel's south bank, which is the nearest water to the
    // whole park. Reported so "clears the water" has a number on it.
    const toBank = wz - Math.max(...CHANNEL.map((p) => p[1]))
    if (toBank < worstWater) {
      worstWater = toBank
      worstWaterWhat = what
    }
    if (built && (x < PARK.west - 1e-9 || x > parkEastEdgeAt(z) + 1e-9 || z > PARK.south + 1e-9)) {
      failures.push(`${what}: outside the park extent at veli (${x.toFixed(2)}, ${z.toFixed(2)})`)
    }
  }
}

const circle = (what, x, z, r, opts) =>
  footprint(
    what,
    Array.from({ length: 24 }, (_, i) => {
      const a = (i / 24) * Math.PI * 2
      return [x + Math.cos(a) * r, z + Math.sin(a) * r]
    }),
    opts,
  )

/** `ParkFurniture.strip`: a rectangle of `width` centred on from->to. */
const stripRing = (from, to, width) => {
  const dx = to[0] - from[0]
  const dz = to[1] - from[1]
  const len = Math.hypot(dx, dz) || 1
  const nx = (-dz / len) * (width / 2)
  const nz = (dx / len) * (width / 2)
  return [
    [from[0] + nx, from[1] + nz],
    [to[0] + nx, to[1] + nz],
    [to[0] - nx, to[1] - nz],
    [from[0] - nx, from[1] - nz],
  ]
}

/** `ParkFurniture.pieceRect`: a local rectangle rotated into world corners. */
const pieceRing = (piece, length, width, shift = 0) => {
  const cos = Math.cos(piece.yaw)
  const sin = Math.sin(piece.yaw)
  return [
    [shift - length / 2, -width / 2],
    [shift + length / 2, -width / 2],
    [shift + length / 2, width / 2],
    [shift - length / 2, width / 2],
  ].map(([lx, lz]) => [piece.x + lx * cos + lz * sin, piece.z - lx * sin + lz * cos])
}

/* --- the boundary itself --- */
footprint('park north edge', [
  [PARK.west, PARK.north],
  [parkEastEdgeAt(PARK.north), PARK.north],
])

/* --- paving: the real quad ParkFurniture lays, corners and midpoints --- */
for (const [i, run] of PATHS.entries()) {
  const ring = stripRing(run.from, run.to, run.width)
  const dense = []
  for (let k = 0; k < ring.length; k += 1) {
    const a = ring[k]
    const b = ring[(k + 1) % ring.length]
    const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])))
    for (let s = 0; s < steps; s += 1) {
      const t = s / steps
      dense.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
    }
  }
  footprint(`PATHS[${i}] (w ${run.width})`, dense)
}

/* --- walkway nodes, plus the 0.8 m corridor the module promises --- */
for (const [i, line] of PARK_WALKWAYS.entries()) {
  for (const [k, point] of line.entries()) {
    footprint(`PARK_WALKWAYS[${i}][${k}] node`, [[point[0], point[1]]])
    circle(`PARK_WALKWAYS[${i}][${k}] corridor`, point[0], point[1], 0.8, { built: false })
  }
}

/* --- equipment: the safety matting ParkFurniture lays for each kind --- */
for (const piece of EQUIPMENT) {
  const id = `${piece.id} (${piece.label})`
  switch (piece.kind) {
    case 'structure': {
      // The fort measures itself: its three published plan rectangles, grown
      // by the 0.9 m of matting run-off, in its own local frame.
      const cos = Math.cos(piece.yaw)
      const sin = Math.sin(piece.yaw)
      for (const [x0, z0, x1, z1] of FORT.obstacles) {
        footprint(
          `${id} matting`,
          [
            [x0 - 0.9, z0 - 0.9],
            [x1 + 0.9, z0 - 0.9],
            [x1 + 0.9, z1 + 0.9],
            [x0 - 0.9, z1 + 0.9],
          ].map(([lx, lz]) => [piece.x + lx * cos + lz * sin, piece.z - lx * sin + lz * cos]),
        )
      }
      break
    }
    case 'swings':
      footprint(
        `${id} matting`,
        pieceRing(piece, (piece.bays - 1) * (piece.toddler ? 1.45 : 1.8) + 2.4, piece.size * 2.6),
      )
      break
    case 'slide':
      footprint(`${id} matting`, pieceRing(piece, piece.size * 1.9 + 3.6, 3.1, 1.1))
      break
    case 'seesaw':
      footprint(`${id} matting`, pieceRing(piece, piece.size * 2 + 1.4, 2.4))
      break
    case 'sandpit':
      circle(`${id} sand`, piece.x, piece.z, piece.size / 2)
      break
    default:
      circle(`${id} matting`, piece.x, piece.z, piece.kind === 'rockers' ? 3.4 : piece.size + 1.1)
  }
}

/* --- furniture --- */
for (const b of BENCHES) circle(`bench ${b.id}`, b.x, b.z, 0.9)
for (const l of LAMPS) circle(`lamp (${l.x}, ${l.z})`, l.x, l.z, 0.2)
// A canopy's eaves are its widest part; its posts stand on a 0.74 ring.
for (const c of CANOPIES) circle(`canopy ${c.id} eaves`, c.x, c.z, c.radius)
/* An entrance's `width` runs ALONG the edge, not across it, so its footprint
 * is a segment perpendicular to `into`. */
for (const e of ENTRANCES) {
  const ax = Math.cos(e.into + Math.PI / 2)
  const az = Math.sin(e.into + Math.PI / 2)
  footprint(`entrance ${e.id}`, [
    [e.x - (ax * e.width) / 2, e.z - (az * e.width) / 2],
    [e.x, e.z],
    [e.x + (ax * e.width) / 2, e.z + (az * e.width) / 2],
  ])
}

/* --- crowd zones ---------------------------------------------------------
 * CENTRES against the boundary, standing RADII against the water only. A zone
 * radius is where people may stand, and the park's north edge now has 5.2 m of
 * dry channel bank beyond it: somebody leaning on the riverside rail is a
 * metre outside the park and nowhere near the water, which is the point of
 * putting a walk there. Spilling into the CHANNEL would not be. */
for (const z of PLAY_ZONES) {
  footprint(`zone ${z.id} centre`, [[z.center[0], z.center[2]]])
  circle(`zone ${z.id} standing area`, z.center[0], z.center[2], z.radius, { built: false })
}

/* --- report --- */
const bank = PARK_NORTH_LIMIT - Math.max(...CHANNEL.map((p) => p[1]))
console.log(`sampled ${samples} footprint points`)
console.log(`PARK.north         = ${PARK.north} (veli)  ->  world z ${(PARK.north + OFF[1]).toFixed(4)}`)
console.log(`PARK_NORTH_LIMIT   = ${PARK_NORTH_LIMIT}  (was world z ${(1500 + OFF[1]).toFixed(1)} before this change)`)
console.log(`channel south bank = ${Math.max(...CHANNEL.map((p) => p[1]))}   (${bank.toFixed(2)} m of dry bank below the limit)`)
console.log(`tightest to PARK_NORTH_LIMIT : ${worstMargin.toFixed(3)} m  (${worstWhat})`)
console.log(`  ...of anything BUILT       : ${worstBuilt.toFixed(3)} m  (${worstBuiltWhat})`)
console.log(`tightest to the WATER        : ${worstWater.toFixed(3)} m  (${worstWaterWhat})`)

if (failures.length) {
  const unique = [...new Set(failures)]
  console.error(`\nFAIL (${unique.length}):`)
  for (const f of unique.slice(0, 40)) console.error(`  ${f}`)
  process.exit(1)
}
console.log('\nPASS: nothing the park publishes is in, over, or up-frame of the water.')
