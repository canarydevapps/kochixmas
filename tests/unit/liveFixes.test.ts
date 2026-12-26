/** Faults found by looking at the running world: each one pinned so it stays fixed. */
import { describe, expect, it } from 'vitest'

import { toyStep, wrapAngle } from '../../src/world/beach/props/BeachToys'
import { bakeGroundField, sampleField } from '../../src/world/detail/groundField'
import { KOCHI_SIGN_NORTH } from '../../src/world/kochisign/site'
import { overlookSite } from '../../src/world/marine/overlook/site'
import { BRIDGE_NAV } from '../../src/world/navigation/festivalSolids'

describe('beach toys', () => {
  it('never draws a step longer than a second, first frame included', () => {
    const now = Date.now()
    expect(toyStep(false, 0.016, now, 0)).toBe(0.016)
    expect(toyStep(false, 0.016, now, now - 60_000)).toBe(1)
    expect(toyStep(false, 0.016, now, now - 300)).toBeCloseTo(0.3, 6)
    expect(toyStep(true, 0.016, now, now - 60_000)).toBe(0.016)
  })

  it('wraps any angle in constant time', () => {
    for (const a of [0, 1, -1, 3, -3, 4, -4, 7, 100.5]) {
      const w = wrapAngle(a)
      expect(Math.abs(w)).toBeLessThanOrEqual(Math.PI + 1e-9)
      expect(Math.cos(w)).toBeCloseTo(Math.cos(a), 6)
      expect(Math.sin(w)).toBeCloseTo(Math.sin(a), 6)
    }
    const t0 = performance.now()
    for (let i = 0; i < 1000; i += 1) wrapAngle(9e7 + i)
    expect(performance.now() - t0).toBeLessThan(50)
  })
})

describe('bridge aprons', () => {
  it('grow no grass, in front of the north sign or anywhere on the stone', () => {
    const field = bakeGroundField()
    const north = overlookSite(BRIDGE_NAV).aprons.filter((a) => a.bank === 'north')
    expect(north.some((a) => KOCHI_SIGN_NORTH.x > a.x0 - 3 && KOCHI_SIGN_NORTH.x < a.x1 + 3)).toBe(true)
    for (const a of overlookSite(BRIDGE_NAV).aprons) {
      for (let x = a.x0 + 0.5; x <= a.x1 - 0.5; x += 1) {
        for (let z = a.z0 + 0.5; z <= a.z1 - 0.5; z += 1) {
          expect(sampleField(field, x, z).plantable, `${a.id} (${x}, ${z})`).toBeLessThan(0.35)
        }
      }
    }
  })
})
