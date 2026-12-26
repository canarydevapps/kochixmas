import { describe, expect, it } from 'vitest'
import { onLand } from '../../src/world/city/extent'
import {
  CANAL_WEST_END,
  CHANNEL,
  CHANNEL_NORTH_BANK_Z,
  CHANNEL_SOUTH_BANK_Z,
  ISLAND_BAY,
  OPEN_WATER,
  SOUTH_SHORE_Z,
} from '../../src/world/marine/composition'
import {
  buildWaterGeometry,
  distanceToShore,
  shoreSegments,
} from '../../src/world/marine/water/waterSurface'

const SHAPE = [OPEN_WATER, CHANNEL] as const

/**
 * The dark lines across open water on the aerial map: the canal's two bank
 * lines drawn on east through the notch in `OPEN_WATER` (and, until it was
 * filled in, west past the end of the land), and the south frontage water's edge running on west of the
 * land. The foam / shallow band is distance to `shoreSegments`; it must be far
 * away wherever there is no land on the other side of the edge.
 */
describe('water banks stop where the land stops', () => {
  const banks = shoreSegments(SHAPE, onLand)

  it('has no bank on the canal lines out over open water east of the land', () => {
    for (const x of [80, 120, 160, 200]) {
      expect(distanceToShore(banks, x, CHANNEL_NORTH_BANK_Z)).toBeGreaterThan(10)
      expect(distanceToShore(banks, x, CHANNEL_SOUTH_BANK_Z)).toBeGreaterThan(10)
    }
    // The canal's east end, where it meets the notch's end.
    expect(distanceToShore(banks, 210, (CHANNEL_NORTH_BANK_Z + CHANNEL_SOUTH_BANK_Z) / 2)).toBeGreaterThan(10)
  })

  it('ends the canal in a banked basin, with nothing left of its old run west', () => {
    expect(distanceToShore(banks, CANAL_WEST_END, (CHANNEL_NORTH_BANK_Z + CHANNEL_SOUTH_BANK_Z) / 2)).toBeLessThan(0.01)
    for (const x of [-260, -240, -180]) {
      expect(distanceToShore(banks, x, CHANNEL_NORTH_BANK_Z)).toBeGreaterThan(5)
      expect(distanceToShore(banks, x, CHANNEL_SOUTH_BANK_Z)).toBeGreaterThan(5)
    }
  })

  it('has no bank along the south frontage water west of the land', () => {
    expect(onLand(-190, SOUTH_SHORE_Z - 1)).toBe(false)
    expect(distanceToShore(banks, -190, SOUTH_SHORE_Z)).toBeGreaterThan(5)
  })

  it('keeps the real banks: both canal walls inside the land, the frontage, the promenade', () => {
    expect(distanceToShore(banks, -60, CHANNEL_SOUTH_BANK_Z)).toBeLessThan(0.01)
    // The north bank west of the Pappanji's bay, and straight again where the
    // old bay (x -42.5..-7.5) was filled in when the island moved to E7.
    expect(distanceToShore(banks, -110, CHANNEL_NORTH_BANK_Z)).toBeLessThan(0.01)
    expect(distanceToShore(banks, -24, CHANNEL_NORTH_BANK_Z)).toBeLessThan(0.01)
    // And the new bay's own shore, at its back behind the island.
    const bayBack = ISLAND_BAY.reduce((a, b) => (b[1] < a[1] ? b : a))
    expect(distanceToShore(banks, bayBack[0], bayBack[1])).toBeLessThan(0.01)
    expect(distanceToShore(banks, 0, SOUTH_SHORE_Z)).toBeLessThan(0.01)
    expect(distanceToShore(banks, 56, -50)).toBeLessThan(0.01)
  })

  it('without a land test, only the seams between the polygons are dropped', () => {
    const all = shoreSegments(SHAPE)
    expect(distanceToShore(all, 150, CHANNEL_NORTH_BANK_Z)).toBeGreaterThan(10)
    expect(distanceToShore(all, -140, CHANNEL_NORTH_BANK_Z)).toBeLessThan(0.01)
  })

  it('carries the same banks into the mesh: aShore is far from bank on the seam', () => {
    const built = buildWaterGeometry(SHAPE, { focus: [46, -158], bankAt: onLand })
    expect(built.banks).toEqual(banks)
    const pos = built.geometry.getAttribute('position')
    const shore = built.geometry.getAttribute('aShore')
    let checked = 0
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const z = pos.getZ(i)
      if (x > 100 && x < 190 && Math.abs(z - CHANNEL_SOUTH_BANK_Z) < 0.01) {
        expect(shore.getX(i)).toBeGreaterThan(10)
        checked++
      }
    }
    expect(checked).toBeGreaterThan(0)
  })
})
