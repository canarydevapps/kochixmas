/**
 * Where resolution stars can hang on the rain tree.
 *
 * A fixed grid of SLOT_COUNT slots under the crown: SLOT_RINGS rings between
 * 13 m and 25 m from the trunk (the band where the leaf floor is low enough to
 * hang from without a silly length of string, and outside the stalls' roofs),
 * SLOT_SECTORS bearings round each. Slot = ring * SLOT_SECTORS + sector, which
 * lets the server find "the nearest free slot" with integer arithmetic and no
 * geometry. MIRRORED in server/activities.mjs.
 *
 * WHY OUR OWN ANCHORS. The tree module owns its leaves and is being reworked,
 * and the real leaf floor is only known after `buildFoliage` runs (expensive,
 * and private to RainTree.tsx). So the string tops here hang from a leaf-floor
 * height MEASURED against the tree on 2026-12-24 (median and minimum of
 * `lowestLeafNear` over 12 bearings, per 2 m of radius). The stars sit below the
 * minimum, so they clear the leaves on every bearing; the string runs up into
 * the median, so it ends inside the leaves. If the canopy drops a lot, re-measure
 * (or have `raintree/hangers.ts` export a `leafFloorAt(x, z)`), see report.
 */

import { RAIN_TREE as TREE } from '../marine/composition'

export const SLOT_RINGS = 6
export const SLOT_SECTORS = 60
export const SLOT_COUNT = SLOT_RINGS * SLOT_SECTORS

const RING_INNER = 13
const RING_OUTER = 25

/** [radius, median leaf floor, lowest leaf floor] in tree-local metres. */
const LEAF_FLOOR: readonly (readonly [number, number, number])[] = [
  [12, 13.8, 12.8],
  [14, 12.6, 10.3],
  [16, 11.3, 8.4],
  [18, 10.5, 8.1],
  [20, 9.6, 8.1],
  [22, 8.9, 8.1],
  [24, 8.7, 8.3],
  [26, 9.0, 8.3],
]

function floorAt(r: number, column: 1 | 2): number {
  const table = LEAF_FLOOR
  if (r <= table[0][0]) return table[0][column]
  for (let i = 0; i + 1 < table.length; i++) {
    const a = table[i]
    const b = table[i + 1]
    if (r <= b[0]) return a[column] + ((b[column] - a[column]) * (r - a[0])) / (b[0] - a[0])
  }
  return table[table.length - 1][column]
}

/** Deterministic 0..1 hash of an integer. */
function hash(n: number, salt: number): number {
  const x = Math.sin(n * 127.1 + salt * 311.7) * 43758.5453
  return x - Math.floor(x)
}

export type Slot = {
  /** World x, z of the string (the tree stands at TREE). */
  x: number
  z: number
  /** World y of the star's centre at rest. */
  y: number
  /** World y where the string is tied, up in the leaves. */
  topY: number
  /** 0..1, for phase and colour. */
  seed: number
}

/** Star tip radius, metres. A paper star you could hold. */
export const STAR_SIZE = 0.3

function buildSlots(): Slot[] {
  const slots: Slot[] = []
  const ringStep = (RING_OUTER - RING_INNER) / (SLOT_RINGS - 1)
  for (let ring = 0; ring < SLOT_RINGS; ring++) {
    for (let sector = 0; sector < SLOT_SECTORS; sector++) {
      const index = ring * SLOT_SECTORS + sector
      const jitterA = (hash(index, 1) - 0.5) * 0.5
      const angle = ((sector + (ring % 2) * 0.5 + jitterA) / SLOT_SECTORS) * Math.PI * 2
      const r = RING_INNER + ring * ringStep + (hash(index, 2) - 0.5) * 0.9
      const lowest = floorAt(r, 2)
      // Varied heights so the stars read as hung by hand, never above the
      // lowest leaf on any bearing at this radius.
      const top = Math.min(lowest - 0.5, 4.9 + hash(index, 3) * 2.2)
      slots.push({
        x: TREE[0] + Math.cos(angle) * r,
        z: TREE[1] + Math.sin(angle) * r,
        y: top - STAR_SIZE,
        topY: floorAt(r, 1) + 0.4,
        seed: hash(index, 4),
      })
    }
  }
  return slots
}

export const SLOTS: readonly Slot[] = buildSlots()

/** The slot nearest a world point, ignoring whether it is taken. */
export function slotNearest(x: number, z: number): number {
  const dx = x - TREE[0]
  const dz = z - TREE[1]
  const r = Math.hypot(dx, dz)
  const ring = Math.min(
    SLOT_RINGS - 1,
    Math.max(0, Math.round(((r - RING_INNER) / (RING_OUTER - RING_INNER)) * (SLOT_RINGS - 1))),
  )
  let angle = Math.atan2(dz, dx)
  if (angle < 0) angle += Math.PI * 2
  const sector =
    Math.round((angle / (Math.PI * 2)) * SLOT_SECTORS - (ring % 2) * 0.5 + SLOT_SECTORS) %
    SLOT_SECTORS
  return ring * SLOT_SECTORS + sector
}

/**
 * Nearest free slot to `wanted`. Same search as the server's: the same bearing
 * on other rings first, then bearings further round, both ways.
 */
export function nearestFreeSlot(wanted: number, taken: ReadonlySet<number>): number {
  const start = wanted >= 0 && wanted < SLOT_COUNT ? wanted : 0
  if (!taken.has(start)) return start
  const ring0 = Math.floor(start / SLOT_SECTORS)
  const sector0 = start % SLOT_SECTORS
  for (let step = 0; step <= SLOT_SECTORS / 2; step++) {
    for (const dir of step === 0 ? [0] : [1, -1]) {
      const sector = (((sector0 + dir * step) % SLOT_SECTORS) + SLOT_SECTORS) % SLOT_SECTORS
      for (let d = 0; d < SLOT_RINGS; d++) {
        for (const ringDir of d === 0 ? [0] : [1, -1]) {
          const ring = ring0 + ringDir * d
          if (ring < 0 || ring >= SLOT_RINGS) continue
          const slot = ring * SLOT_SECTORS + sector
          if (!taken.has(slot)) return slot
        }
      }
    }
  }
  return -1
}
