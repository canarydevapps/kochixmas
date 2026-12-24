import { describe, expect, it } from 'vitest'
import {
  BACKDROP_TOWN,
  BACKDROP_TOWN_Z,
  backdropOutline,
  backdropTownSolids,
} from '../../src/world/city/backdropTownPlan'
import { buildBackdropTownGeometry, createBackdropTown } from '../../src/world/city/backdropTownGeometry'
import { onLand } from '../../src/world/city/extent'
import { insideFence } from '../../src/world/fence/plan'
import { buildFestivalSolids, inWater } from '../../src/world/navigation/festivalSolids'
import { cellAt } from '../../src/world/map/grid'

/** Every corner, edge midpoint and a grid through the footprint. */
function samples(o: { minX: number; maxX: number; minZ: number; maxZ: number }): [number, number][] {
  const out: [number, number][] = []
  for (let i = 0; i <= 6; i += 1) {
    for (let j = 0; j <= 6; j += 1) {
      out.push([o.minX + ((o.maxX - o.minX) * i) / 6, o.minZ + ((o.maxZ - o.minZ) * j) / 6])
    }
  }
  return out
}

describe('backdrop town west of Tree Side', () => {
  it('has a proper row of buildings, a couple of them taller', () => {
    expect(BACKDROP_TOWN.length).toBeGreaterThanOrEqual(8)
    expect(BACKDROP_TOWN.filter((b) => b.tall).length).toBeGreaterThanOrEqual(1)
    for (const b of BACKDROP_TOWN) {
      expect(b.floors).toBeGreaterThanOrEqual(2)
      expect(b.floors).toBeLessThanOrEqual(b.tall ? 8 : 5)
    }
  })

  it('stands on land, outside the fence and out of the water, in rows 9-15 on the west strip', () => {
    for (const b of BACKDROP_TOWN) {
      const o = backdropOutline(b)
      expect(o.minZ).toBeGreaterThanOrEqual(BACKDROP_TOWN_Z[0])
      expect(o.maxZ).toBeLessThanOrEqual(BACKDROP_TOWN_Z[1])
      for (const [x, z] of samples(o)) {
        const at = `building ${b.id} at (${x.toFixed(1)}, ${z.toFixed(1)})`
        expect(onLand(x, z), `${at} off the land`).toBe(true)
        expect(inWater(x, z), `${at} in the water`).toBe(false)
        expect(insideFence('treeSide', x, z), `${at} inside the Tree Side fence`).toBe(false)
        expect(insideFence('partySide', x, z), `${at} inside the Party Side fence`).toBe(false)
        const cell = cellAt(x, z)
        expect(cell, at).not.toBeNull()
        expect(cell!.row + 1, at).toBeGreaterThanOrEqual(9)
        expect(cell!.row + 1, at).toBeLessThanOrEqual(15)
        expect(cell!.col, at).toBeLessThanOrEqual(1)
      }
    }
  })

  it('does not overlap itself', () => {
    const list = BACKDROP_TOWN.map(backdropOutline)
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const a = list[i]
        const b = list[j]
        const overlap = a.minX < b.maxX && b.minX < a.maxX && a.minZ < b.maxZ && b.minZ < a.maxZ
        expect(overlap, `buildings ${i} and ${j}`).toBe(false)
      }
    }
  })

  it('costs at most 3 draw calls: one material per mesh, no geometry groups', () => {
    const town = createBackdropTown()
    expect(town.meshes.length).toBeGreaterThanOrEqual(1)
    expect(town.meshes.length).toBeLessThanOrEqual(3)
    for (const m of town.meshes) {
      expect(Array.isArray(m.material)).toBe(false)
      expect(m.geometry.groups.length).toBeLessThanOrEqual(1)
    }
    town.dispose()
  })

  it('is deterministic', () => {
    const a = buildBackdropTownGeometry()
    const b = buildBackdropTownGeometry()
    const pa = a.getAttribute('position').array
    const pb = b.getAttribute('position').array
    expect(pa.length).toBeGreaterThan(0)
    expect(Array.from(pa)).toEqual(Array.from(pb))
    expect(JSON.stringify(backdropTownSolids())).toBe(JSON.stringify(backdropTownSolids()))
  })

  it('gives every building a solid, and festivalSolids carries them', () => {
    const solids = backdropTownSolids()
    expect(solids.length).toBe(BACKDROP_TOWN.length)
    const all = buildFestivalSolids()
    BACKDROP_TOWN.forEach((b, i) => {
      const s = solids[i]
      expect(s.kind).toBe('box')
      if (s.kind !== 'box') return
      expect(s.x - s.hu).toBeLessThanOrEqual(b.minX)
      expect(s.x + s.hu).toBeGreaterThanOrEqual(b.maxX)
      expect(s.z - s.hv).toBeLessThanOrEqual(b.minZ)
      expect(s.z + s.hv).toBeGreaterThanOrEqual(b.maxZ)
      expect(all.some((t) => JSON.stringify(t) === JSON.stringify(s)), `building ${i} solid`).toBe(true)
    })
  })
})
