import { describe, expect, it } from 'vitest'
import {
  CAMERA_FAR,
  FAR_PLANE_MARGIN,
  FOG,
  SKY_HAZE_TOP,
  fogAt,
  fogForHour,
} from '../../src/world/grade/atmosphere'
import { LOOK_HOUR, LOOK_NAMES } from '../../src/world/look'

describe('atmosphere: fog per look', () => {
  it.each(LOOK_NAMES)('%s: the festival is clear and the far sea is fully fogged', (look) => {
    const fog = FOG[look]
    // The owner: nearer things visible. Nothing at all within 80 m, and the
    // whole 270 x 340 m site stays under 1% from anywhere on it.
    expect(fogAt(fog, 80)).toBe(0)
    expect(fogAt(fog, 200)).toBe(0)
    expect(fogAt(fog, 250)).toBeLessThan(0.01)
    // Pushed out from the old 140/380, never back in.
    expect(fog.near).toBeGreaterThan(140)
    expect(fog.far).toBeGreaterThan(380)
    // ...but still fully fogged before the camera's far plane clips the sea.
    expect(fog.far).toBeLessThanOrEqual(CAMERA_FAR - FAR_PLANE_MARGIN)
    expect(fogAt(fog, CAMERA_FAR - FAR_PLANE_MARGIN)).toBe(1)
  })

  it('maps each look hour onto its own fog', () => {
    for (const look of LOOK_NAMES) expect(fogForHour(LOOK_HOUR[look])).toBe(FOG[look])
  })

  it('matches three linear fog (smoothstep)', () => {
    const fog = { near: 100, far: 300 }
    expect(fogAt(fog, 50)).toBe(0)
    expect(fogAt(fog, 200)).toBeCloseTo(0.5, 6)
    expect(fogAt(fog, 400)).toBe(1)
  })

  it('keeps the sky haze band low but above the horizon', () => {
    expect(SKY_HAZE_TOP).toBeGreaterThan(0.1)
    expect(SKY_HAZE_TOP).toBeLessThan(0.35)
  })
})
