import { describe, expect, it } from 'vitest'
import { distanceToSegment, distanceToShore } from '../../src/world/marine/water/waterSurface'

/** The scan `distanceToShore` used to be, kept here as the reference. */
function brute(banks: Float64Array, x: number, z: number): number {
  let best = Infinity
  for (let s = 0; s + 3 < banks.length; s += 4) {
    const d = distanceToSegment(x, z, banks[s], banks[s + 1], banks[s + 2], banks[s + 3])
    if (d < best) best = d
  }
  return best
}

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 2 ** 32
  }
}

describe('distanceToShore grid index', () => {
  it('returns bit-for-bit the brute-force minimum, on and off the grid', () => {
    const r = rng(7)
    const n = 900
    const banks = new Float64Array(n * 4)
    // A wobbly ring plus some long straight runs, like real banks.
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      const b = ((i + 1) / n) * Math.PI * 2
      const ra = 300 + 40 * Math.sin(a * 7)
      const rb = 300 + 40 * Math.sin(b * 7)
      banks.set(i % 50 === 0
        ? [r() * 600 - 300, r() * 600 - 300, r() * 600 - 300, r() * 600 - 300]
        : [ra * Math.cos(a), ra * Math.sin(a), rb * Math.cos(b), rb * Math.sin(b)], i * 4)
    }
    for (let k = 0; k < 4000; k++) {
      const x = r() * 900 - 450
      const z = r() * 900 - 450
      expect(distanceToShore(banks, x, z)).toBe(brute(banks, x, z))
    }
  })

  it('still answers Infinity with no banks', () => {
    expect(distanceToShore(new Float64Array(0), 1, 2)).toBe(Infinity)
  })
})
