/**
 * The Pappanji's island and bay: no sharp corners.
 *
 * From the aerial map (2026-12-24): "make the corners curved, a small curve,
 * not this sharp corner". The sharp corners were the two points of Party Side
 * where the bay's superellipse met the canal's straight north bank at 84.6
 * degrees, one either side of the bay's mouth. They are now 3.5 m arcs
 * (`ISLAND_BAY_CORNER_RADIUS`). The island's own mud-bank outline was never
 * cornered (a smooth sum of harmonics); it is held here unchanged, with the
 * Pappanji's feet still on it.
 */

import { describe, expect, it } from 'vitest'

import {
  CHANNEL,
  CHANNEL_NORTH_BANK_Z,
  ISLAND_BAY,
  ISLAND_BAY_CORNER_RADIUS,
  ISLAND_BAY_CORNERS,
  ISLAND_CENTRE,
} from '../../src/world/marine/composition'
import {
  EFFIGY_STANCE,
  ISLAND_OUTLINE,
  ISLAND_PLAN,
  islandHeightAt,
  onIsland,
} from '../../src/world/marine/island/islandSite'

type P = readonly [number, number]

/** Radius of the circle through three points; Infinity when they are in line. */
function circumradius(a: P, b: P, c: P): number {
  const ab = Math.hypot(b[0] - a[0], b[1] - a[1])
  const bc = Math.hypot(c[0] - b[0], c[1] - b[1])
  const ca = Math.hypot(a[0] - c[0], a[1] - c[1])
  const cross = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
  return cross < 1e-12 ? Infinity : (ab * bc * ca) / (2 * cross)
}

/** Turn at b walking a -> b -> c, degrees, unsigned. */
function turnAt(a: P, b: P, c: P): number {
  const ux = b[0] - a[0]
  const uz = b[1] - a[1]
  const vx = c[0] - b[0]
  const vz = c[1] - b[1]
  return Math.abs((Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz) * 180) / Math.PI)
}

/** The water ring's vertices round the bay: the bay plus its two bank neighbours. */
function bayStretch(): P[] {
  const first = CHANNEL.indexOf(ISLAND_BAY[0])
  expect(first, 'the bay is spliced into CHANNEL').toBeGreaterThan(0)
  return CHANNEL.slice(first - 1, first + ISLAND_BAY.length + 1) as P[]
}

describe('the Pappanji bay, corners rounded', () => {
  it('rounds both mouth corners on a 3-4 m radius', () => {
    expect(ISLAND_BAY_CORNER_RADIUS).toBeGreaterThanOrEqual(3)
    expect(ISLAND_BAY_CORNER_RADIUS).toBeLessThanOrEqual(4)
    // Neither sharp corner is on the drawn shoreline any more.
    for (const corner of ISLAND_BAY_CORNERS) {
      expect(ISLAND_BAY.some((p) => Math.hypot(p[0] - corner[0], p[1] - corner[1]) < 0.5)).toBe(false)
    }
    // Both drawn ends still sit on the canal's north bank.
    expect(ISLAND_BAY[0][1]).toBe(CHANNEL_NORTH_BANK_Z)
    expect(ISLAND_BAY[ISLAND_BAY.length - 1][1]).toBe(CHANNEL_NORTH_BANK_Z)
  })

  it('has no corner along the water edge sharper than the rounding allows', () => {
    const ring = bayStretch()
    let worstTurn = 0
    let tightest = Infinity
    for (let i = 1; i + 1 < ring.length; i += 1) {
      worstTurn = Math.max(worstTurn, turnAt(ring[i - 1], ring[i], ring[i + 1]))
      tightest = Math.min(tightest, circumradius(ring[i - 1], ring[i], ring[i + 1]))
    }
    // 8 chords a corner: about 10 degrees each, where it was 84.6 in one step.
    expect(worstTurn).toBeLessThan(12)
    // No three consecutive vertices bend tighter than the chosen radius.
    expect(tightest).toBeGreaterThan(ISLAND_BAY_CORNER_RADIUS * 0.98)
  })

  it('is symmetric, and cuts only land: the old water is all still water', () => {
    const cx = (ISLAND_BAY_CORNERS[0][0] + ISLAND_BAY_CORNERS[1][0]) / 2
    for (let i = 0; i < ISLAND_BAY.length; i += 1) {
      const p = ISLAND_BAY[i]
      const q = ISLAND_BAY[ISLAND_BAY.length - 1 - i]
      expect(p[0] + q[0]).toBeCloseTo(2 * cx, 6)
      expect(p[1]).toBeCloseTo(q[1], 6)
    }
    // Just inside each old sharp corner (canal side and bay side): still wet.
    const inside = (x: number, z: number) => {
      let hit = false
      for (let i = 0, j = CHANNEL.length - 1; i < CHANNEL.length; j = i, i += 1) {
        const [xi, zi] = CHANNEL[i]
        const [xj, zj] = CHANNEL[j]
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit
      }
      return hit
    }
    const [w, e] = ISLAND_BAY_CORNERS
    expect(inside(w[0] + 0.3, w[1] - 0.3)).toBe(true)
    expect(inside(e[0] - 0.3, e[1] - 0.3)).toBe(true)
    // And the old point of land itself is now water.
    expect(inside(w[0] - 0.4, w[1] - 0.4)).toBe(true)
    expect(inside(e[0] + 0.4, e[1] - 0.4)).toBe(true)
  })
})

describe('the Pappanji island itself', () => {
  it('keeps its size and centre', () => {
    // 150.06 m^2 before the corners were rounded; the island did not move.
    expect(Math.abs(ISLAND_PLAN.area - 150.06) / 150.06).toBeLessThan(0.02)
    expect(ISLAND_CENTRE[0]).toBe(-70)
    expect(ISLAND_CENTRE[1]).toBe(-178)
  })

  it('has a smooth outline: no vertex turns sharply', () => {
    const n = ISLAND_OUTLINE.length
    for (let i = 0; i < n; i += 1) {
      const t = turnAt(ISLAND_OUTLINE[(i - 1 + n) % n], ISLAND_OUTLINE[i], ISLAND_OUTLINE[(i + 1) % n])
      expect(t, `island vertex ${i}`).toBeLessThan(20)
    }
  })

  it('still has the Pappanji standing on it', () => {
    expect(onIsland(EFFIGY_STANCE[0], EFFIGY_STANCE[1])).toBe(true)
    expect(islandHeightAt(EFFIGY_STANCE[0], EFFIGY_STANCE[1])).not.toBeNull()
    expect(onIsland(ISLAND_CENTRE[0], ISLAND_CENTRE[1])).toBe(true)
  })
})
