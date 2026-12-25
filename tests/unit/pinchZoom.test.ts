/**
 * Two-finger pinch: finger span -> the same zoom offset (and clamp) as the wheel.
 */

import { describe, expect, it } from 'vitest'

import { FOLLOW_CAMERA } from '../../src/world/avatar/camera/followCamera'
import { PHONE_CAMERA } from '../../src/world/avatar/camera/phoneCamera'
import {
  PINCH_METRES_PER_DOUBLING,
  PINCH_MIN_SPAN,
  clampZoom,
  pinchZoom,
} from '../../src/world/avatar/camera/pinchZoom'

const desk = FOLLOW_CAMERA
const phone = { ...FOLLOW_CAMERA, ...PHONE_CAMERA.portrait }

describe('pinch span -> zoom', () => {
  it('no change in span is no change in zoom', () => {
    expect(pinchZoom(0, 200, 200, phone)).toBe(0)
    expect(pinchZoom(1.5, 120, 120, phone)).toBe(1.5)
  })

  it('spreading zooms in (shorter boom), pinching zooms out, by the set metres per doubling', () => {
    expect(pinchZoom(0, 150, 300, phone)).toBeCloseTo(-PINCH_METRES_PER_DOUBLING, 9)
    expect(pinchZoom(0, 300, 150, phone)).toBeCloseTo(PINCH_METRES_PER_DOUBLING, 9)
    // Logarithmic: the same ratio is the same zoom at any finger size.
    expect(pinchZoom(0, 80, 120, phone)).toBeCloseTo(pinchZoom(0, 200, 300, phone), 9)
  })

  it('is measured from the gesture start, so returning the fingers returns the zoom', () => {
    const start = 0.7
    expect(pinchZoom(start, 180, 260, phone)).not.toBe(start)
    expect(pinchZoom(start, 180, 180, phone)).toBe(start)
  })

  it('uses the wheel clamp: the boom stays inside [minDistance, maxDistance]', () => {
    for (const cfg of [desk, phone]) {
      const inMost = pinchZoom(0, 50, 5000, cfg)
      const outMost = pinchZoom(0, 5000, 50, cfg)
      expect(cfg.distance + inMost).toBeCloseTo(cfg.minDistance, 9)
      expect(cfg.distance + outMost).toBeCloseTo(cfg.maxDistance, 9)
      expect(clampZoom(100, cfg)).toBe(cfg.maxDistance - cfg.distance)
      expect(clampZoom(-100, cfg)).toBe(cfg.minDistance - cfg.distance)
    }
  })

  it('ignores a degenerate start and junk spans', () => {
    expect(pinchZoom(0.4, PINCH_MIN_SPAN - 1, 400, phone)).toBe(0.4)
    expect(pinchZoom(0.4, 200, 0, phone)).toBe(0.4)
    expect(pinchZoom(0.4, 200, Number.NaN, phone)).toBe(0.4)
    expect(pinchZoom(0.4, 200, Number.POSITIVE_INFINITY, phone)).toBe(0.4)
  })
})
