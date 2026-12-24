/**
 * The lantern stand and the stall-game booths are solid, and the booth
 * footprints copied into the collision table match the booths as built.
 */
import { describe, expect, it } from 'vitest'
import { boothBoxes } from '../../src/world/stallgames/config'
import { buildFestivalSolids, STALL_GAME_BOOTHS } from '../../src/world/navigation/festivalSolids'
import { LANTERN_STAND } from '../../src/world/lanterns/config'

describe('activity props are solid', () => {
  it('copies the booth footprints exactly', () => {
    const built = boothBoxes()
    expect(built.length).toBe(STALL_GAME_BOOTHS.length)
    built.forEach((box, i) => {
      const copy = STALL_GAME_BOOTHS[i]
      expect(copy.minX).toBeCloseTo(box.minX, 2)
      expect(copy.maxX).toBeCloseTo(box.maxX, 2)
      expect(copy.minZ).toBeCloseTo(box.minZ, 2)
      expect(copy.maxZ).toBeCloseTo(box.maxZ, 2)
    })
  })

  it('has a solid at the lantern stand and at each booth', () => {
    const solids = buildFestivalSolids()
    const hit = (x: number, z: number) =>
      solids.some((s) => s.kind === 'box' && Math.abs(s.x - x) < 0.01 && Math.abs(s.z - z) < 0.01)
    expect(hit(LANTERN_STAND.x, LANTERN_STAND.z)).toBe(true)
    for (const box of boothBoxes()) {
      expect(hit((box.minX + box.maxX) / 2, (box.minZ + box.maxZ) / 2)).toBe(true)
    }
  })
})
