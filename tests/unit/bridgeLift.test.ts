/**
 * The Rainbow Bridge's lifting span (`marine/bridge/bridgeLift.ts` and the
 * split builders in `bridgeGeometry.ts`):
 *
 *   - the geometry splits cleanly: the span's meshes hold only the middle of
 *     the deck, the fixed meshes hold nothing in the volume the span sweeps
 *     when it rises (so the lifted span clears the arches and the crown
 *     ladder), and fixed + span + cables cover exactly what the whole bridge
 *     always did;
 *   - the schedule: there are lifts, the lift is continuous, and the gates are
 *     closed whenever the span is off its seat;
 *   - walking: with no clock the deck is the plain deck; with a clock, the
 *     span's floor follows it and the gate band is a wall while closed.
 */

import { afterEach, describe, expect, it } from 'vitest'
import { Box3, type BufferGeometry } from 'three'

import {
  DEFAULT_LIFT_CUT,
  FASCIA_DEPTH,
  GATE_OFFSET,
  RAILING_HEIGHT,
  buildConcreteGeometry,
  buildGateArmGeometry,
  buildGlowGeometry,
  buildLedGeometry,
  buildSignGeometry,
  buildSteelGeometry,
  deckClearHalfWidthAt,
  deckOuterHalfWidthAt,
  deckSurfaceY,
  gatePlacements,
  resolveDims,
  type BridgePart,
} from '../../src/world/marine/bridge/bridgeGeometry'
import {
  LIFT_CYCLE,
  LIFT_HALF_LENGTH,
  LIFT_HEIGHT,
  LIFT_TIME,
  LIFT_WINDOWS,
  bridgeGateClosedAt,
  bridgeLiftAt,
  setBridgeLiftClock,
} from '../../src/world/marine/bridge/bridgeLift'
import { BRIDGE_NAV, GATE_BAND, bridgeHeightAt } from '../../src/world/navigation/festivalSolids'
import { DECK_WORLD_Y } from '../../src/world/marine/bridge'
import { buildPlayerNav, createGroundSample } from '../../src/world/navigation/playerNav'

const dims = resolveDims()
const top = deckSurfaceY(dims.deckHeight)
const cut = LIFT_HALF_LENGTH

function each(g: BufferGeometry, f: (x: number, y: number, z: number) => void): void {
  const p = g.getAttribute('position')
  for (let i = 0; i < p.count; i += 1) f(p.getX(i), p.getY(i), p.getZ(i))
}

function box(gs: BufferGeometry[]): Box3 {
  const b = new Box3()
  for (const g of gs) {
    g.computeBoundingBox()
    if (g.boundingBox && g.getAttribute('position').count > 0) b.union(g.boundingBox)
  }
  return b
}

type Builder = (d: typeof dims, part?: BridgePart, cut?: number) => BufferGeometry
const BUILDERS: [string, Builder][] = [
  ['concrete', buildConcreteGeometry],
  ['steel', buildSteelGeometry],
  ['leds', buildLedGeometry],
  ['glow', buildGlowGeometry],
  ['signs', buildSignGeometry],
]

describe('the split', () => {
  it('uses the schedule module\'s span length', () => {
    expect(DEFAULT_LIFT_CUT).toBe(LIFT_HALF_LENGTH)
  })

  it('puts only the middle of the deck in the lifting meshes', () => {
    for (const [name, build] of BUILDERS) {
      const g = build(dims, 'lift', cut)
      let worst = 0
      each(g, (x) => {
        worst = Math.max(worst, Math.abs(x))
      })
      expect(worst, `${name}: lifting part reaches local x ${worst}`).toBeLessThanOrEqual(cut + 0.1)
    }
    // The span carries its slab, rails and lettering.
    expect(buildConcreteGeometry(dims, 'lift', cut).getAttribute('position').count).toBeGreaterThan(1000)
    expect(buildSteelGeometry(dims, 'lift', cut).getAttribute('position').count).toBeGreaterThan(100)
    expect(buildSignGeometry(dims, 'lift', cut).getAttribute('position').count).toBeGreaterThan(100)
    // Cables run from the crown hubs down to the span's posts only.
    let cableLow = Infinity
    each(buildSteelGeometry(dims, 'cables', cut), (x, y) => {
      expect(Math.abs(x)).toBeLessThan(cut + 0.05)
      cableLow = Math.min(cableLow, y)
    })
    expect(cableLow).toBeGreaterThan(top + RAILING_HEIGHT - 0.1)
  })

  it('leaves nothing fixed in the volume the span sweeps as it rises (arches and ladder clear)', () => {
    const lifted = top + LIFT_HEIGHT + RAILING_HEIGHT + 0.12
    let lowestAbove = Infinity
    for (const [name, build] of BUILDERS) {
      const g = build(dims, 'fixed', cut)
      each(g, (x, y, z) => {
        if (Math.abs(x) >= cut - 0.05) return
        if (Math.abs(z) > deckOuterHalfWidthAt(x) + 0.45) return
        if (y < top - FASCIA_DEPTH - 0.01) return
        expect(y, `${name} at (${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}) is in the span's way`).toBeGreaterThan(lifted + 0.3)
        lowestAbove = Math.min(lowestAbove, y)
      })
    }
    console.log(
      `lifted span's rail tops at local y ${lifted.toFixed(2)}; lowest fixed thing above the span at ${lowestAbove.toFixed(2)} ` +
        `(${(lowestAbove - lifted).toFixed(2)} m clear)`,
    )
  })

  it('draws, down, what the whole bridge always drew', () => {
    for (const [name, build] of BUILDERS) {
      const all = box([build(dims, 'all', cut)])
      const parts = [build(dims, 'fixed', cut), build(dims, 'lift', cut)]
      if (name === 'steel') parts.push(build(dims, 'cables', cut))
      const split = box(parts)
      for (const k of ['min', 'max'] as const) {
        for (const a of ['x', 'y', 'z'] as const) {
          expect(split[k][a], `${name} ${k}.${a}`).toBeCloseTo(all[k][a], 5)
        }
      }
    }
    // Same steel, cut into pieces: fixed + span + cables account for every cable.
    const count = (g: BufferGeometry) => g.getAttribute('position').count
    const signs = count(buildSignGeometry(dims, 'fixed', cut)) + count(buildSignGeometry(dims, 'lift', cut))
    expect(signs).toBe(count(buildSignGeometry(dims, 'all', cut)))
  })

  it('stands the gates on the stubs, just outside the span, across the clear deck', () => {
    const gates = gatePlacements(dims, cut)
    expect(gates).toHaveLength(2)
    for (const g of gates) {
      expect(Math.abs(g.x)).toBeCloseTo(cut + GATE_OFFSET, 9)
      const clear = deckClearHalfWidthAt(g.x)
      expect(Math.abs(g.z)).toBeLessThan(clear)
      expect(g.length).toBeLessThan(2 * clear)
      expect(g.length).toBeGreaterThan(2 * clear - 1)
    }
    // The boom: pivot at the origin, lying along -z, its full length.
    const arm = buildGateArmGeometry(gates[0].length)
    arm.computeBoundingBox()
    expect(arm.boundingBox!.min.z).toBeCloseTo(-gates[0].length, 6)
    expect(arm.boundingBox!.max.y).toBeLessThan(0.2)
    // The nav band ends past the posts.
    expect(GATE_BAND).toBeGreaterThan(GATE_OFFSET)
  })
})

describe('the schedule', () => {
  it('lifts at least once a cycle, continuously, gates shut whenever the span is up', () => {
    expect(LIFT_WINDOWS.length).toBeGreaterThan(0)
    let prev = bridgeLiftAt(0)
    let upTime = 0
    for (let t = 0.05; t <= LIFT_CYCLE + 1; t += 0.05) {
      const h = bridgeLiftAt(t)
      expect(h).toBeGreaterThanOrEqual(0)
      expect(h).toBeLessThanOrEqual(LIFT_HEIGHT + 1e-9)
      expect(Math.abs(h - prev), `t ${t.toFixed(2)}`).toBeLessThan((LIFT_HEIGHT * 2 * 0.05) / LIFT_TIME)
      if (h > 1e-6) expect(bridgeGateClosedAt(t), `t ${t.toFixed(2)}: span off its seat with the gates open`).toBe(true)
      if (h > LIFT_HEIGHT - 1e-6) upTime += 0.05
      prev = h
    }
    expect(upTime).toBeGreaterThan(0)
    // Periodic on a real-sized clock.
    const epoch = 1_798_761_600
    for (let t = 0; t < LIFT_CYCLE; t += 7.3) expect(bridgeLiftAt(epoch + t)).toBeCloseTo(bridgeLiftAt(epoch + t + LIFT_CYCLE * 5), 6)
  })
})

describe('walking', () => {
  afterEach(() => setBridgeLiftClock(null))

  /** World point `along` metres north of the deck centre, on the axis. */
  const at = (along: number): [number, number] => [BRIDGE_NAV.x, BRIDGE_NAV.z - along]
  // Until a trip boat's route runs under the deck there is no lift to test
  // against; 'the schedule' above fails loudly in that case.
  const w = LIFT_WINDOWS[0] ?? { gate: 0, rise: 0, lower: 0 }
  const mod = (a: number) => ((a % LIFT_CYCLE) + LIFT_CYCLE) % LIFT_CYCLE
  const up = mod(w.rise + LIFT_TIME + 0.5)
  const before = mod(w.gate - 3)

  it('is the plain deck with no clock installed', () => {
    for (const a of [0, cut - 0.1, cut + 0.2, -(cut + 0.2), cut + 2]) {
      expect(bridgeHeightAt(...at(a))).toBeCloseTo(DECK_WORLD_Y, 6)
    }
  })

  it.skipIf(LIFT_WINDOWS.length === 0)('follows the span, and walls off the gate band while the gates are closed', () => {
    expect(bridgeLiftAt(up)).toBeCloseTo(LIFT_HEIGHT, 6)
    setBridgeLiftClock(() => up)
    expect(bridgeHeightAt(...at(0))).toBeCloseTo(DECK_WORLD_Y + LIFT_HEIGHT, 6)
    expect(bridgeHeightAt(...at(cut - 0.1))).toBeCloseTo(DECK_WORLD_Y + LIFT_HEIGHT, 6)
    for (const a of [cut + 0.2, -(cut + 0.2), cut + GATE_BAND - 0.01]) expect(bridgeHeightAt(...at(a)), `along ${a}`).toBeNull()
    expect(bridgeHeightAt(...at(cut + 1))).toBeCloseTo(DECK_WORLD_Y, 6)

    const nav = buildPlayerNav()
    const g = createGroundSample()
    nav.groundAt(...at(cut + 0.2), g)
    expect(g.standable).toBe(false)
    nav.groundAt(...at(cut + 1.5), g)
    expect(g.standable).toBe(true)

    // Before the gates close, nothing is in the way.
    setBridgeLiftClock(() => before)
    expect(bridgeGateClosedAt(before)).toBe(false)
    expect(bridgeHeightAt(...at(cut + 0.2))).toBeCloseTo(DECK_WORLD_Y, 6)
    nav.groundAt(...at(cut + 0.2), g)
    expect(g.standable).toBe(true)
  })
})
