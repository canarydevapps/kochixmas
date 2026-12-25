import { describe, expect, it } from 'vitest'
import {
  BOAT_LANES, BRIDGE, CANAL_RECT, CHANNEL, JETTY, OPEN_WATER, PARK_NORTH_LIMIT, TREE, WALKWAY,
} from '../../src/world/marine/composition'
import { CITY_RADIUS } from '../../src/world/city/radius'
import { getWater } from '../../src/world/city/layoutData'

/**
 * The composed site's load-bearing relationships.
 *
 * Every one of these is a rule that has ALREADY been broken in this tree at
 * least once: promenade paved out over open sea, a jetty with both ends in
 * water 69 m from the nearest bank, a boat lane left behind when the channel
 * moved, structures standing in the backwaters. They are all invisible to
 * `tsc` and to `vite build`, and most of them are invisible on screen too
 * until you walk to the wrong corner of the map.
 *
 * The numbers are deliberately derived, not copied: if the bridge moves again,
 * these follow it and only a genuine contradiction fails.
 */

type Pt = readonly [number, number]
type Ring = readonly Pt[]

function inPolygon([x, z]: Pt, poly: Ring): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]
    const [xj, zj] = poly[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

const isWet = (p: Pt): boolean => inPolygon(p, OPEN_WATER) || inPolygon(p, CHANNEL)
const onTerrain = ([x, z]: Pt): boolean =>
  Math.abs(x - TREE[0]) <= CITY_RADIUS && Math.abs(z - TREE[1]) <= CITY_RADIUS

/**
 * Deck plate half-length and ramp length, from the bridge's own contract.
 *
 * 26.0 is the bridge's span and it is the CANAL'S width: the bridge module
 * derives `DEFAULT_SPAN` from `CHANNEL` rather than from the survey's 25.9 m,
 * so that the two cannot drift apart. Mirrored as a literal here on purpose —
 * importing it would make this test agree with the module by construction
 * instead of checking it.
 */
const DECK_HALF_LENGTH = (26.0 + 2 * 2.6) / 2
const APPROACH_RUN = 12

describe('the promenade', () => {
  it('stays on dry land inside the terrain', () => {
    for (const p of WALKWAY) {
      expect(isWet(p), `walkway node ${JSON.stringify(p)} is in water`).toBe(false)
      expect(onTerrain(p), `walkway node ${JSON.stringify(p)} is off the terrain`).toBe(true)
    }
  })

  it('ends at the bridge ramp foot, not at the deck centre', () => {
    // Paving to the deck centre lays promenade out over the channel; the deck
    // and its approach belong to the bridge module.
    const end = WALKWAY[WALKWAY.length - 1]
    const foot = BRIDGE[1] + DECK_HALF_LENGTH + APPROACH_RUN
    // EXACTLY, not approximately. A 0.45 m slack here was a strip of bare
    // ground across the full 12 m width at the busiest crossing in the scene.
    expect(Math.abs(end[1] - foot)).toBeLessThan(0.01)
    expect(end[0]).toBeCloseTo(BRIDGE[0], 0)
  })

  it('bends gently enough for the 12 m-wide walkway builder', () => {
    // Its one precondition is a corner radius above half the width.
    for (let i = 1; i < WALKWAY.length - 1; i++) {
      const [ax, az] = WALKWAY[i - 1]
      const [bx, bz] = WALKWAY[i]
      const [cx, cz] = WALKWAY[i + 1]
      const l1 = Math.hypot(bx - ax, bz - az)
      const l2 = Math.hypot(cx - bx, cz - bz)
      const cross = ((bx - ax) * (cz - bz) - (bz - az) * (cx - bx)) / (l1 * l2)
      const dot = ((bx - ax) * (cx - bx) + (bz - az) * (cz - bz)) / (l1 * l2)
      const turn = Math.abs(Math.atan2(cross, dot))
      const radius = turn < 1e-6 ? Infinity : Math.min(l1, l2) / (2 * Math.tan(turn / 2))
      expect(radius, `corner ${i} radius ${radius.toFixed(1)} m`).toBeGreaterThan(6)
    }
  })
})

describe('the bridge', () => {
  it('crosses water and lands its abutments on dry bank', () => {
    expect(isWet(BRIDGE), 'bridge centre is not over water').toBe(true)
    for (const side of [1, -1]) {
      const abutment: Pt = [BRIDGE[0], BRIDGE[1] + side * (DECK_HALF_LENGTH + 0.5)]
      expect(isWet(abutment), `abutment ${JSON.stringify(abutment)} is in water`).toBe(false)
    }
  })

  it('puts both ramp feet on reachable dry land', () => {
    for (const side of [1, -1]) {
      const foot: Pt = [BRIDGE[0], BRIDGE[1] + side * (DECK_HALF_LENGTH + APPROACH_RUN)]
      expect(isWet(foot), `ramp foot ${JSON.stringify(foot)} is in water`).toBe(false)
      expect(onTerrain(foot), `ramp foot ${JSON.stringify(foot)} is off the terrain`).toBe(true)
    }
  })

  it('is centred in the channel it spans', () => {
    const zs = CANAL_RECT.map((p) => p[1])
    expect((Math.min(...zs) + Math.max(...zs)) / 2).toBeCloseTo(BRIDGE[1], 1)
  })
})

describe('the channel', () => {
  it('opens into the backwaters so a boat can run straight out', () => {
    const mid = (Math.min(...CANAL_RECT.map((p) => p[1])) + Math.max(...CANAL_RECT.map((p) => p[1]))) / 2
    const mouth = Math.max(...CANAL_RECT.map((p) => p[0]))
    expect(isWet([mouth - 1, mid]), 'channel mouth is dry').toBe(true)
    expect(isWet([mouth + 6, mid]), 'channel does not continue into open water').toBe(true)
  })
})

describe('the jetty', () => {
  it('is boardable: root on land, head over water', () => {
    const [root, head] = [JETTY[0], JETTY[JETTY.length - 1]]
    expect(isWet(root), 'jetty root is in the water — nobody can reach it').toBe(false)
    expect(onTerrain(root), 'jetty root is off the terrain').toBe(true)
    expect(isWet(head), 'jetty head is on dry land — no boat can call').toBe(true)
  })

  it('is the shortened 25.5 m deck, ending inside grid column L (x < 80)', () => {
    // Was the surveyed 46 m; shortened on the owner's word (2026-12-24) so the
    // walk is short and the head ends in cell L10, not M10.
    const [root, head] = [JETTY[0], JETTY[JETTY.length - 1]]
    expect(Math.hypot(head[0] - root[0], head[1] - root[1])).toBeCloseTo(25.5, 6)
    expect(head[0]).toBeLessThanOrEqual(78)
  })
})

describe('the boat lanes', () => {
  it.each(BOAT_LANES.map((lane, i) => [i, lane] as const))('lane %i stays wet end to end', (_i, lane) => {
    for (let s = 0; s < lane.length - 1; s++) {
      for (let t = 0; t <= 1; t += 0.05) {
        const p: Pt = [
          lane[s][0] + (lane[s + 1][0] - lane[s][0]) * t,
          lane[s][1] + (lane[s + 1][1] - lane[s][1]) * t,
        ]
        expect(isWet(p), `lane runs over dry land at ${JSON.stringify(p)}`).toBe(true)
      }
    }
  })

  it('routes one lane through the channel, under the bridge', () => {
    const through = BOAT_LANES.filter((lane) => lane.some((p) => inPolygon(p, CHANNEL)))
    expect(through.length, 'no boat lane passes under the bridge').toBeGreaterThan(0)
  })
})

describe('the park debt', () => {
  it('leaves a bank between the channel and the park', () => {
    // PARK_NORTH_LIMIT is what the park owes the composition now the bridge has
    // moved down-frame. If this ever reads as inside the channel, the swings
    // are in the water.
    const channelSouth = Math.max(...CANAL_RECT.map((p) => p[1]))
    expect(PARK_NORTH_LIMIT).toBeGreaterThan(channelSouth)
    expect(PARK_NORTH_LIMIT - channelSouth).toBeGreaterThan(3)
  })
})

describe('one river, not two', () => {
  // The client looked across from Tree Side and saw TWO parallel rivers. The
  // second was not composed water at all: a strip of hand-added survey water
  // ("Bridge channel", z -199..-173) left at the canal's old seat after the
  // bridge moved down-frame, painted flat blue over Party Side's ground. The
  // terrain paints every surveyed water body, so the rule is about the survey.
  const banks = CANAL_RECT.map((p) => p[1])
  const north = Math.min(...banks)
  const south = Math.max(...banks)

  it('is one canal, centred under the bridge', () => {
    expect(south - north).toBe(26)
    expect((north + south) / 2).toBe(BRIDGE[1])
  })

  it('paints no surveyed water on the land either side of the canal', () => {
    // The land the festival stands on, both banks, west of the open water.
    const bodies = getWater().map((body) => {
      const xs = body.points.map((p) => p[0])
      const zs = body.points.map((p) => p[1])
      return {
        body,
        box: [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)] as const,
      }
    })
    let checked = 0
    for (let x = -140; x <= 50; x += 2) {
      for (let z = -275; z <= 100; z += 2) {
        const p: Pt = [x, z]
        if (isWet(p)) continue
        checked += 1
        for (const { body, box } of bodies) {
          if (x < box[0] || x > box[1] || z < box[2] || z > box[3]) continue
          expect(inPolygon(p, body.points as Ring), `${body.name ?? body.osm} paints water at ${p}`)
            .toBe(false)
        }
      }
    }
    expect(checked).toBeGreaterThan(10_000)
  })

  it('has dry Party Side ground right behind the canal\'s north bank', () => {
    // Where the painted strip was: just past the north bank, away from the
    // Pappanji's bay, is land, all the way back to the old strip's far edge.
    // -24 is the middle of the OLD bay, filled back in when the island moved
    // to grid E7 (2026-12-24); the new bay is x -88.3..-53.7.
    for (const x of [-120, -40, -24, 0, 30]) {
      for (let z = north - 0.5; z >= -205; z -= 1) {
        expect(isWet([x, z]), `(${x}, ${z}) is water`).toBe(false)
      }
    }
  })
})
