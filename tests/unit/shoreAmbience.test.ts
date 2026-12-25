import { describe, expect, it } from 'vitest'

import { fireworkReach } from '../../src/audio/fireworkDelay'
import {
  SHORE_REFRESH_MS,
  WIND_BASE_DB,
  canalLevel,
  canalLevelAt,
  canalShore,
  createShoreTracker,
  nearestCanal,
  nearestSea,
  seaLevel,
  seaLevelAt,
  seaShore,
  windExposure,
  windLevelAt,
  windTrim,
} from '../../src/audio/shore'
import { SOURCES } from '../../src/audio/sources'
import { dbToGain } from '../../src/audio/spatial'
import { bedLevelAt } from '../../src/audio/zones'
import { LAND_CENTRE } from '../../src/world/city/extent'
import { BEACH_Z0, BEACH_Z1, SHORE_X } from '../../src/world/beach/plan'
import { RAIN_TREE, TREE } from '../../src/world/marine/composition'

/**
 * "Wind sound some reduce and ocean sound some reduce, in the centre and all.
 * Sound do proximity: when go nearer, increase."
 */

const CENTRE = { x: LAND_CENTRE[0], z: LAND_CENTRE[1] }
const BEACH = { x: SHORE_X + 2, z: (BEACH_Z0 + BEACH_Z1) / 2 }
const db = (g: number) => 20 * Math.log10(g)

/** The levels before this change, for the "quieter than it was" checks. */
const OLD_BED_GAIN = 0.34

function monotonicFalling(f: (d: number) => number, from: number, to: number): void {
  let prev = f(from)
  for (let d = from + 0.5; d <= to; d += 0.5) {
    const v = f(d)
    expect(v, `rose at ${d} m`).toBeLessThanOrEqual(prev + 1e-12)
    prev = v
  }
}

describe('the shoreline the water voices stand on', () => {
  it('finds a real sea waterline and a real canal bank', () => {
    expect(seaShore().length).toBeGreaterThan(50)
    expect(canalShore().length).toBeGreaterThan(20)
  })

  it('puts the sea voice on the listener when they are out on the water', () => {
    const swim = nearestSea(SHORE_X + 25, BEACH.z)
    expect(swim.d).toBe(0)
    expect(swim.x).toBe(SHORE_X + 25)
  })

  it('stands the sea voice on the beach side of a listener on the beach', () => {
    const fix = nearestSea(SHORE_X - 3, BEACH.z)
    expect(fix.d).toBeLessThan(5)
    // East of the listener: the sea is to the east of the beach.
    expect(fix.x).toBeGreaterThan(SHORE_X - 3)
  })
})

describe('sea: distance to the waterline -> gain', () => {
  it('is loud at the shore and gone at the centre of the ground', () => {
    expect(seaLevel(0)).toBeCloseTo(SOURCES.sea_waves.gain, 6)
    expect(seaLevelAt(BEACH.x, BEACH.z)).toBeGreaterThan(0.3)
    expect(seaLevelAt(CENTRE.x, CENTRE.z)).toBe(0)
    expect(seaLevelAt(TREE[0], TREE[1])).toBe(0)
    // The rain tree, the nearest the middle comes to the west coast: silent or as good as.
    expect(seaLevelAt(RAIN_TREE[0], RAIN_TREE[1])).toBeLessThan(0.01)
  })

  it('falls smoothly and never rises with distance', () => {
    monotonicFalling(seaLevel, 0, SOURCES.sea_waves.far + 10)
    expect(seaLevel(SOURCES.sea_waves.far)).toBe(0)
    // Proximity you can hear: at least 9 dB between the sea wall and 30 m back.
    expect(db(seaLevel(0)) - db(seaLevel(30))).toBeGreaterThan(9)
  })

  it('is about 6 dB under the old surf even at the shore', () => {
    // The old dozen-voice wash measured ~0.87 summed on the beach sand.
    expect(db(seaLevel(0))).toBeLessThan(db(0.87) - 5.5)
  })
})

describe('canal: lapping only near the bank', () => {
  it('is loud at the bank and gone across the ground', () => {
    expect(canalLevel(0)).toBeCloseTo(SOURCES.water_lap.gain, 6)
    expect(canalLevel(SOURCES.water_lap.far)).toBe(0)
    monotonicFalling(canalLevel, 0, SOURCES.water_lap.far + 10)
    const bank = nearestCanal(0, -141)
    expect(bank.d).toBeLessThan(6)
    expect(canalLevelAt(0, -141)).toBeGreaterThan(0.3)
    expect(canalLevelAt(TREE[0], TREE[1])).toBeLessThan(0.05)
  })
})

describe('wind', () => {
  it('sits at least 8 dB under the old bed in the centre', () => {
    const old = OLD_BED_GAIN * bedLevelAt(CENTRE.x, CENTRE.z)
    expect(db(windLevelAt(CENTRE.x, CENTRE.z))).toBeLessThan(db(old) - 8)
  })

  it('is still quieter than before at the shore, but louder than in the centre', () => {
    const oldShore = OLD_BED_GAIN * bedLevelAt(BEACH.x, BEACH.z)
    expect(windLevelAt(BEACH.x, BEACH.z)).toBeLessThan(oldShore)
    expect(windLevelAt(BEACH.x, BEACH.z)).toBeGreaterThan(windLevelAt(CENTRE.x, CENTRE.z))
  })

  it('only rises towards the sea, smoothly', () => {
    // Same zone weights (one point), only the sea distance varies.
    const f = (d: number) => windTrim(CENTRE.x, CENTRE.z, d)
    monotonicFalling(f, 0, 120)
    expect(windExposure(0)).toBe(1)
    expect(windExposure(200)).toBe(0)
    expect(f(200)).toBeCloseTo(bedLevelAt(CENTRE.x, CENTRE.z) * dbToGain(WIND_BASE_DB), 9)
  })
})

describe('the tracker', () => {
  it('refreshes at most every SHORE_REFRESH_MS', () => {
    const t = createShoreTracker()
    const a = t.update(CENTRE.x, CENTRE.z, 0)
    const centreSea = a.sea.d
    const b = t.update(BEACH.x, BEACH.z, SHORE_REFRESH_MS / 2)
    expect(b.sea.d).toBe(centreSea)
    const c = t.update(BEACH.x, BEACH.z, SHORE_REFRESH_MS + 1)
    expect(c.sea.d).toBeLessThan(5)
  })
})

describe('fireworks fall off with distance too', () => {
  it('is full close, quieter far, never rising', () => {
    expect(fireworkReach(30)).toBe(1)
    expect(fireworkReach(1000)).toBeCloseTo(0.35, 6)
    monotonicFalling(fireworkReach, 0, 1200)
  })
})
