/**
 * Where the stall-game booths stand: on open festival ground, clear of every
 * stall, off every walking lane, and on ground a player can actually reach.
 * Checked against the same layout, lanes and solids the world uses.
 */
import { describe, expect, it } from 'vitest'
import { BOOTHS, BOOTH_DEPTH, BOOTH_WIDTH } from '../../src/world/stallgames/config'
import { stallKeepOut, stallSites } from '../../src/world/shops/stallLayout'
import { LANE_CORE_HALF, isOnMaidan, maidanLanes } from '../../src/world/veli/maidan/site'
import { getPlayerNav } from '../../src/world/navigation'

const BOOTH_RADIUS = Math.hypot(BOOTH_WIDTH / 2, BOOTH_DEPTH / 2)

function segmentDistance(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax
  const dz = bz - az
  const len2 = dx * dx + dz * dz
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2)) : 0
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t))
}

describe('stall game booths: placement', () => {
  it('stand on the open festival ground', () => {
    for (const booth of BOOTHS) expect(isOnMaidan(booth.veliX, booth.veliZ)).toBe(true)
  })

  it('clear every stall and van by at least a metre', () => {
    for (const booth of BOOTHS) {
      for (const site of stallSites()) {
        const k = stallKeepOut(site)
        const gap = Math.hypot(k.x - booth.veliX, k.z - booth.veliZ) - k.radius - BOOTH_RADIUS
        expect(gap).toBeGreaterThan(1)
      }
    }
  })

  it('keep off the walking lanes', () => {
    for (const booth of BOOTHS) {
      for (const lane of maidanLanes()) {
        for (let i = 1; i < lane.length; i++) {
          const d = segmentDistance(booth.veliX, booth.veliZ, lane[i - 1][0], lane[i - 1][1], lane[i][0], lane[i][1])
          expect(d).toBeGreaterThan(BOOTH_RADIUS + LANE_CORE_HALF)
        }
      }
    }
  })

  it('stand on clear ground, with a reachable play spot', () => {
    const nav = getPlayerNav()
    for (const booth of BOOTHS) {
      // The booth itself is solid now (festivalSolids), so the player is kept
      // OUT of it...
      expect(nav.canStand(booth.x, booth.z)).toBe(false)
      // The player can stand where they play.
      expect(nav.canStand(booth.playX, booth.playZ)).toBe(true)
    }
  })
})
