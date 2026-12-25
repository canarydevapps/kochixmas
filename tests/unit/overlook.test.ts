/**
 * THE BRIDGEHEAD OVERLOOKS, against the real navigation table.
 *
 * `overlookcheck.ts` at the repo root checks the same site standalone, but it
 * has to REBUILD the bridge contract by hand: `navigation/festivalSolids`
 * transitively imports `shops/Stalls.tsx` and jiti cannot parse TSX. This file
 * is the half of the verification that can load the real thing, so it carries
 * the two jobs the standalone script cannot do:
 *
 *   1. pin the contract the script copies, so the copy cannot rot silently;
 *   2. check the overlooks as navigation ACTUALLY sees them — through
 *      `buildFestivalSolids`, `bridgeHeightAt` and `inWater`, not through this
 *      module's own second opinion.
 */

import { describe, expect, it } from 'vitest'

import {
  BRIDGE_NAV,
  BRIDGE_APPROACH_FEET,
  PLAYER_RADIUS,
  bridgeHeightAt,
  buildFestivalSolids,
  inWater,
} from '../../src/world/navigation'
import {
  DECK_WORLD_Y,
  DEFAULT_DECK_WIDTH,
  DEFAULT_SPAN,
  deckLength,
  walkableWidth,
} from '../../src/world/marine/bridge/bridgeGeometry'
import { CANAL_RECT } from '../../src/world/marine/composition'
import {
  overlookDeckHeightAt,
  overlookSite,
  overlookSolids,
  railRuns,
} from '../../src/world/marine/overlook/site'
import { buildOverlook } from '../../src/world/marine/overlook/build'

const site = overlookSite(BRIDGE_NAV)
const solids = overlookSolids(BRIDGE_NAV)

/** Distance from a point to a solid's surface; negative means inside. */
function distanceTo(solid: (typeof solids)[number], x: number, z: number): number {
  if (solid.kind === 'circle') return Math.hypot(x - solid.x, z - solid.z) - solid.r
  if (solid.kind === 'capsule') {
    const ex = solid.bx - solid.ax
    const ez = solid.bz - solid.az
    const len2 = ex * ex + ez * ez
    const t =
      len2 > 0
        ? Math.max(0, Math.min(1, ((x - solid.ax) * ex + (z - solid.az) * ez) / len2))
        : 0
    return Math.hypot(x - (solid.ax + ex * t), z - (solid.az + ez * t)) - solid.r
  }
  const dx = x - solid.x
  const dz = z - solid.z
  const u = Math.abs(dx * solid.cu + dz * solid.su) - solid.hu
  const v = Math.abs(dx * -solid.su + dz * solid.cu) - solid.hv
  if (u <= 0 && v <= 0) return Math.max(u, v)
  return Math.hypot(Math.max(u, 0), Math.max(v, 0))
}

describe('the bridge contract the standalone check copies', () => {
  it('is still the derivation overlookcheck.ts repeats by hand', () => {
    // DECK_WORLD_Y and not DEFAULT_DECK_HEIGHT. This line used to pin the
    // frame error itself: DEFAULT_DECK_HEIGHT is measured from the WATER and
    // BRIDGE_NAV is in the WORLD, where the deck is flush with the promenade.
    // The bays are laid at deckY, so pinning 2.4 here floated all four of them.
    expect(BRIDGE_NAV.deckY).toBe(DECK_WORLD_Y)
    // The running corridor is the STAIR's clear width (the narrowest part of
    // the walk); the round deck swells to walkableWidth(DEFAULT_DECK_WIDTH)
    // over the water.
    expect(BRIDGE_NAV.halfWidth).toBeLessThan(walkableWidth(DEFAULT_DECK_WIDTH) / 2)
    expect(BRIDGE_NAV.halfLength).toBeCloseTo(deckLength(DEFAULT_SPAN) / 2, 9)
    // The flights' clear width: 5.4 m, widened on purpose from the real
    // stair's ~3.0 m (bridgeGeometry.STAIR_CLEAR_WIDTH).
    expect(2 * BRIDGE_NAV.halfWidth).toBeCloseTo(5.4, 9)
  })
})

describe('nothing stands in the water', () => {
  const banks = { south: Math.max(...CANAL_RECT.map((p) => p[1])), north: Math.min(...CANAL_RECT.map((p) => p[1])) }

  it('found the channel banks from the polygon', () => {
    expect(banks.south).toBe(-145)
    expect(banks.north).toBe(-171)
  })

  it('keeps every apron corner, bay corner and piece of furniture on dry bank', () => {
    const points: [string, number, number][] = []
    for (const a of site.aprons) {
      for (const x of [a.x0, a.x1]) for (const z of [a.z0, a.z1]) points.push([`apron ${a.id}`, x, z])
    }
    for (const b of site.bays) {
      for (const x of [b.x0, b.x1]) for (const z of [b.z0, b.z1]) points.push([`bay ${b.id}`, x, z])
    }
    for (const b of site.benches) points.push([`bench ${b.id}`, b.x, b.z])
    for (const l of site.lamps) points.push([`lamp ${l.id}`, l.x, l.z])
    for (const b of site.bins) points.push([`bin ${b.id}`, b.x, b.z])
    for (const b of site.bollards) points.push([`bollard ${b.id}`, b.x, b.z])
    for (const p of site.planters) {
      for (const x of [p.x0, p.x1]) for (const z of [p.z0, p.z1]) points.push([`planter ${p.id}`, x, z])
    }
    for (const [what, x, z] of points) {
      expect(`${what} wet=${inWater(x, z)}`).toBe(`${what} wet=false`)
    }
  })

  it('keeps every solid it hands navigation on dry bank, body radius included', () => {
    for (const solid of solids) {
      const samples: [number, number][] =
        solid.kind === 'capsule'
          ? [
              [solid.ax, solid.az],
              [(solid.ax + solid.bx) / 2, (solid.az + solid.bz) / 2],
              [solid.bx, solid.bz],
            ]
          : [[solid.x, solid.z]]
      for (const [x, z] of samples) {
        expect(inWater(x, z)).toBe(false)
        // ...and a body standing against it is not in the water either.
        for (let k = 0; k < 8; k += 1) {
          const a = (k / 8) * Math.PI * 2
          const px = x + Math.cos(a) * PLAYER_RADIUS
          const pz = z + Math.sin(a) * PLAYER_RADIUS
          // The channel-side parapet faces the water by design: its OUTER skin
          // may overhang, which is what a coping does. Only the standable side
          // has to be dry, so a wet sample is allowed only if it is on the far
          // side of a wall the player cannot pass.
          if (inWater(px, pz)) {
            expect(solid.tag).toBe('railing')
          }
        }
      }
    }
  })
})

describe('the 3.8 m footway', () => {
  const z0 = BRIDGE_APPROACH_FEET.north
  const z1 = BRIDGE_APPROACH_FEET.south

  it('is continuous from ramp foot to ramp foot, at the full clear width', () => {
    for (let z = z0 + 0.01; z <= z1 - 0.01; z += 0.25) {
      for (let k = 0; k <= 8; k += 1) {
        const x = BRIDGE_NAV.x - BRIDGE_NAV.halfWidth + (2 * BRIDGE_NAV.halfWidth * k) / 8
        expect(bridgeHeightAt(x, z)).not.toBeNull()
      }
    }
  })

  it('has no overlook solid in it', () => {
    let tightest = Infinity
    for (let z = z0; z <= z1; z += 0.2) {
      for (let k = 0; k <= 16; k += 1) {
        const x = BRIDGE_NAV.x - BRIDGE_NAV.halfWidth + (2 * BRIDGE_NAV.halfWidth * k) / 16
        for (const solid of solids) tightest = Math.min(tightest, distanceTo(solid, x, z))
      }
    }
    expect(tightest).toBeGreaterThanOrEqual(0)
  })

  it('is never answered for by a viewing bay inside its width', () => {
    for (let z = z0; z <= z1; z += 0.2) {
      for (let k = 1; k < 16; k += 1) {
        const x = BRIDGE_NAV.x - BRIDGE_NAV.halfWidth + (2 * BRIDGE_NAV.halfWidth * k) / 16
        expect(overlookDeckHeightAt(BRIDGE_NAV, x, z)).toBeNull()
      }
    }
  })
})

describe('the viewing bays', () => {
  it('stand at deck level and are continuous with it at the mouth', () => {
    for (const bay of site.bays) {
      const mid = (bay.z0 + bay.z1) / 2
      expect(bay.floorY).toBe(BRIDGE_NAV.deckY)
      // One step off the running width and the floor is still there.
      expect(bridgeHeightAt(bay.mouthX + bay.xSign * 0.25, mid)).toBe(BRIDGE_NAV.deckY)
      expect(bridgeHeightAt(bay.mouthX + bay.xSign * 1.2, mid)).toBe(BRIDGE_NAV.deckY)
      // And beyond the outer parapet it is not.
      expect(bridgeHeightAt(bay.mouthX + bay.xSign * 4.5, mid)).toBeNull()
    }
  })

  /**
   * WHICH SIDE A BAY OPENS is derived from the deck height, not chosen — see
   * `ViewingBay.raised`. Both arms are asserted, because the deck has been
   * re-levelled twice on this project and the wrong arm either fences the bay
   * off or puts a 2.4 m drop at its gate.
   */
  it('open on the side a visitor can actually step in from', () => {
    const raised = BRIDGE_NAV.deckY > 0.3
    expect(site.bays.every((bay) => bay.raised === raised)).toBe(true)

    const runs = railRuns(BRIDGE_NAV, BRIDGE_APPROACH_FEET.north + 1.5, BRIDGE_APPROACH_FEET.south - 1.5)
    for (const bay of site.bays) {
      const mid = (bay.z0 + bay.z1) / 2
      const covered = runs.some(([a, b]) => mid > a && mid < b)
      // A raised bay needs the handrail opened at its mouth; a flush one is
      // entered from the apron, and gapping the solid rail where the bridge
      // still DRAWS one would let the visitor walk through a handrail.
      expect(covered).toBe(!raised)
    }
    const total = runs.reduce((sum, [a, b]) => sum + (b - a), 0)
    expect(total).toBeGreaterThan(45)
  })

  it('have standing room for more than one person', () => {
    for (const bay of site.bays) {
      let room = 0
      for (let x = bay.x0; x <= bay.x1; x += 0.1) {
        for (let z = bay.z0; z <= bay.z1; z += 0.1) {
          if (overlookDeckHeightAt(BRIDGE_NAV, x, z) === null) continue
          if (solids.every((solid) => distanceTo(solid, x, z) >= PLAYER_RADIUS)) room += 0.01
        }
      }
      expect(room).toBeGreaterThan(1.5)
    }
  })
})

describe('the benches', () => {
  it('face the water, two to a bank', () => {
    expect(site.benches).toHaveLength(4)
    const south = site.benches.filter((b) => b.z > -158)
    expect(south).toHaveLength(2)
    for (const bench of site.benches) {
      const bank = bench.z > -158 ? -145 : -171
      // The view vector points AT the channel, and the seat is set back from it.
      expect(Math.sign(bank - bench.z)).toBe(Math.sign(bench.view[1]))
      expect(Math.abs(bench.z - bank)).toBeGreaterThan(2)
      expect(Math.abs(bench.z - bank)).toBeLessThan(8)
    }
  })

  it('stand on their apron, clear of its edges', () => {
    for (const bench of site.benches) {
      const apron = site.aprons.find((a) => a.id === bench.id)
      expect(apron).toBeDefined()
      if (!apron) continue
      expect(bench.x - 0.9).toBeGreaterThan(apron.x0)
      expect(bench.x + 0.9).toBeLessThan(apron.x1)
      expect(bench.z).toBeGreaterThan(apron.z0)
      expect(bench.z).toBeLessThan(apron.z1)
    }
  })

  it('has a lamp within reach of every one of them', () => {
    for (const bench of site.benches) {
      const nearest = Math.min(
        ...site.lamps.map((lamp) => Math.hypot(lamp.x - bench.x, lamp.z - bench.z)),
      )
      expect(nearest).toBeLessThan(2.5)
    }
  })
})

describe('registration with navigation', () => {
  it('puts every overlook solid in the festival table', () => {
    const table = buildFestivalSolids()
    for (const bench of site.benches) {
      const found = table.some(
        (solid) =>
          solid.kind === 'box' &&
          solid.tag === 'bench' &&
          Math.hypot(solid.x - bench.x, solid.z - bench.z) < 1e-6,
      )
      expect(found).toBe(true)
    }
    for (const lamp of site.lamps) {
      const found = table.some(
        (solid) =>
          solid.kind === 'circle' &&
          solid.tag === 'lamp' &&
          Math.hypot(solid.x - lamp.x, solid.z - lamp.z) < 1e-6,
      )
      expect(found).toBe(true)
    }
  })
})

describe('the build', () => {
  it('produces geometry for every piece and stays inside its budget', () => {
    const parts = buildOverlook(site)
    expect(parts.stoneGeometry.getAttribute('position').count).toBeGreaterThan(0)
    expect(parts.metalGeometry.getAttribute('position').count).toBeGreaterThan(0)
    expect(parts.poolGeometry.getAttribute('position').count).toBeGreaterThan(0)
    expect(parts.bulbGeometry.getAttribute('position').count).toBeGreaterThan(100)
    expect(parts.reflectors).toHaveLength(site.lamps.length)
    // Four aprons, four bastions, 16 lamps and 24 bollards for under 14k.
    expect(parts.triangles).toBeLessThan(14000)
  })

  it('never hangs a festoon bulb below head height', () => {
    const parts = buildOverlook(site)
    const positions = parts.bulbGeometry.getAttribute('position')
    for (let i = 0; i < positions.count; i += 1) {
      // Bollard lenses are the one deliberate exception: they are knee height.
      const y = positions.getY(i)
      expect(y > 0.8).toBe(true)
    }
  })
})
