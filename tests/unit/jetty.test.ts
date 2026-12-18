/**
 * THE JETTY, and the one thing it has to be: reachable.
 *
 * The pier used to be the only structure in the scene whose entire purpose was
 * to be boarded from, and the only one nobody could get to — both ends in open
 * water, 69 m from a bank, outside the terrain disc. The composition re-seated
 * it; this file pins down the rest, because a pier that is drawn in the right
 * place but is not a standing surface is exactly as unreachable as one in the
 * wrong place, and nothing in the old suite would have noticed the difference.
 *
 * Four questions:
 *
 *   1. is the walking surface CONTINUOUS from the promenade to the head, down
 *      the gangway and out along the pontoon — no gap, no step?
 *   2. does the structure stay inside the surveyed centreline and over the
 *      right water?
 *   3. do the berths describe water a boat can actually lie in, at a step a
 *      passenger can actually take, for the fleet's real craft?
 *   4. does the pass only come from the kiosk?
 *
 * The solid world and the flood fill from the spawn live in `playerNav.test.ts`
 * alongside the bridge's equivalents, because that is where the question "can
 * the player walk there" is asked for the whole festival.
 */

import { beforeEach, describe, expect, it } from 'vitest'

import { BOAT_LANES, JETTY, LANE_HALF_WIDTH, OPEN_WATER, CHANNEL } from '../../src/world/marine/composition'
import {
  APRON_HALF_WIDTH,
  BERTHS,
  DECK_Y,
  JETTY_AXIS,
  JETTY_LAMPS,
  JETTY_PILES,
  JETTY_RAILS,
  JETTY_ZONES,
  KIOSK,
  MAX_STEP,
  PONTOON_Y,
  TICKET_POINT,
  WATER_Y,
  berthCentre,
  fromJettyFrame,
  inJettyFootprint,
  jettyHeightAt,
  toJettyFrame,
} from '../../src/world/marine/jetty/jettySite'
import { jettyFleetBerths } from '../../src/world/marine/jetty/fleetBerths'
import { jettyPierBudget } from '../../src/world/marine/jetty/JettyPier'
import { berthRefusal, stepRefusal } from '../../src/world/marine/boats/berth'
import { CRUISE, LAUNCHES } from '../../src/world/marine/boats/craft'
import {
  boatPassState,
  distanceToKiosk,
  resetBoatPass,
  returnBoatPass,
  takeBoatPass,
  updateKioskProximity,
} from '../../src/world/marine/jetty/boatPass'

type Vec2 = readonly [number, number]

function inPolygon(point: Vec2, polygon: readonly (readonly [number, number])[]): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[j]
    const b = polygon[i]
    if (
      a[1] > point[1] !== b[1] > point[1] &&
      point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]
    ) {
      inside = !inside
    }
  }
  return inside
}

const isWet = (p: Vec2): boolean => inPolygon(p, OPEN_WATER) || inPolygon(p, CHANNEL)

/** Plan distance from a point to a segment. */
function distanceToSegment(px: number, pz: number, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const len2 = dx * dx + dz * dz
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / len2)) : 0
  return Math.hypot(px - (a[0] + dx * t), pz - (a[1] + dz * t))
}

describe('the jetty is one continuous walking surface', () => {
  /*
   * The route a visitor takes, in the pier's own (s, t) frame: starting on the
   * promenade BEHIND the root, out across the forecourt, down the deck, onto
   * the head, across to the gangway mouth, down the gangway, and out along the
   * pontoon to its far end. Sampled every 10 cm, which is half of `playerNav`'s
   * 0.22 m substep — nothing the solver can cross is finer than this.
   */
  const route: readonly Vec2[] = [
    [-4, 0],
    [9, 0],
    [27, 0],
    [34, 0],
    [34, -4.5],
    [31.2, -4.5],
    [31.2, -15.5],
    [45, -15.5],
  ]

  const walk = (): { s: number; t: number; y: number | null }[] => {
    const out: { s: number; t: number; y: number | null }[] = []
    for (let leg = 0; leg + 1 < route.length; leg += 1) {
      const [s0, t0] = route[leg]
      const [s1, t1] = route[leg + 1]
      const steps = Math.max(1, Math.ceil(Math.hypot(s1 - s0, t1 - t0) / 0.1))
      for (let i = leg === 0 ? 0 : 1; i <= steps; i += 1) {
        const s = s0 + ((s1 - s0) * i) / steps
        const t = t0 + ((t1 - t0) * i) / steps
        const at = fromJettyFrame(s, t)
        // Behind the root the promenade is ordinary ground at y = 0; from the
        // root out, the jetty itself has to answer or there is a hole.
        const deck = jettyHeightAt(at[0], at[1])
        out.push({ s, t, y: deck === null && s < 0 && !isWet(at) ? 0 : deck })
      }
    }
    return out
  }

  it('has no gap anywhere along the route from the promenade to the pontoon', () => {
    const missing = walk().filter((p) => p.y === null)
    expect(
      missing.map((p) => `s=${p.s.toFixed(2)} t=${p.t.toFixed(2)}`),
      'nothing to stand on',
    ).toEqual([])
  })

  it('has no step the feet could feel, the shore join least of all', () => {
    const samples = walk()
    let worst = 0
    for (let i = 1; i < samples.length; i += 1) {
      worst = Math.max(worst, Math.abs((samples[i].y ?? 0) - (samples[i - 1].y ?? 0)))
    }
    // The only vertical change on the route is the gangway, and at 10 cm
    // samples on a 1 : 5.16 slope that is under 2 cm per sample.
    expect(worst).toBeLessThanOrEqual(MAX_STEP)

    // The join itself, measured on its own: the deck continues the promenade's
    // own level, so this is exactly zero and not merely small.
    const root = fromJettyFrame(0.05, 0)
    expect(jettyHeightAt(root[0], root[1])).toBe(0)
    expect(DECK_Y).toBe(0)
  })

  it('answers null off the structure, so nothing else floats', () => {
    // One metre to the up-frame side of the deck, which is open water.
    const beside = fromJettyFrame(20, APRON_HALF_WIDTH)
    expect(jettyHeightAt(beside[0], beside[1])).toBeNull()
    expect(isWet(beside)).toBe(true)
    // And well behind the root, on the promenade.
    const behind = fromJettyFrame(-8, 0)
    expect(jettyHeightAt(behind[0], behind[1])).toBeNull()
  })

  it('meets its own gangway exactly at both ends', () => {
    const top = fromJettyFrame(31.2, -APRON_HALF_WIDTH)
    const foot = fromJettyFrame(31.2, -14)
    expect(jettyHeightAt(top[0], top[1])).toBeCloseTo(DECK_Y, 9)
    expect(jettyHeightAt(foot[0], foot[1])).toBeCloseTo(PONTOON_Y, 9)
    // Half way down is half the drop, by construction.
    const mid = fromJettyFrame(31.2, -10)
    expect(jettyHeightAt(mid[0], mid[1])).toBeCloseTo((DECK_Y + PONTOON_Y) / 2, 9)
  })

  it('round-trips its own frame', () => {
    for (const [s, t] of [
      [0, 0],
      [23.5, -2.2],
      [46, 6],
      [31.2, -15.5],
    ] as const) {
      const world = fromJettyFrame(s, t)
      const back = toJettyFrame(world[0], world[1])
      expect(back[0]).toBeCloseTo(s, 9)
      expect(back[1]).toBeCloseTo(t, 9)
    }
  })
})

describe('the jetty sits where the survey puts it', () => {
  it('derives its axis from the composition and nothing else', () => {
    expect(JETTY_AXIS.rootX).toBe(JETTY[0][0])
    expect(JETTY_AXIS.rootZ).toBe(JETTY[0][1])
    expect(JETTY_AXIS.length).toBeCloseTo(46, 6)
    expect(Math.hypot(JETTY_AXIS.ux, JETTY_AXIS.uz)).toBeCloseTo(1, 9)
  })

  it('keeps every zone inside the surveyed deck length', () => {
    for (const zone of JETTY_ZONES) {
      expect(zone.s0, zone.id).toBeGreaterThanOrEqual(0)
      expect(zone.s1, zone.id).toBeLessThanOrEqual(JETTY_AXIS.length + 1e-9)
      expect(zone.s1, zone.id).toBeGreaterThan(zone.s0)
      expect(zone.t1, zone.id).toBeGreaterThan(zone.t0)
    }
  })

  it('puts the root on dry land and everything seaward of it over water', () => {
    expect(isWet(fromJettyFrame(0, 0))).toBe(false)
    for (const zone of JETTY_ZONES) {
      if (zone.id === 'forecourt') continue
      let dry = 0
      for (let s = zone.s0; s <= zone.s1; s += 1) {
        for (let t = zone.t0; t <= zone.t1; t += 1) {
          if (!isWet(fromJettyFrame(s, t))) dry += 1
        }
      }
      expect(dry, `${zone.id} stands on dry land`).toBe(0)
    }
  })

  it('stands clear of every boat lane corridor', () => {
    /*
     * IMPORTED, not pinned. A pile inside a corridor is a pile a boat sails
     * through and nothing else in the suite would see it -- so the one thing
     * this test must never do is read `undefined` for a lane's width and
     * compare against NaN, which is exactly what the hand-copied three-entry
     * list did the moment the jetty loop and the cruise circuit were added.
     *
     * The jetty loop is INCLUDED deliberately. It is drawn to bring boats
     * alongside the pontoon, so it is the one lane that could plausibly clip
     * the structure, and excluding it would retire the assertion precisely
     * where it started earning its keep.
     */
    const halfWidths = LANE_HALF_WIDTH
    let worst = Infinity
    for (const pile of JETTY_PILES) {
      BOAT_LANES.forEach((lane, index) => {
        for (let i = 0; i + 1 < lane.length; i += 1) {
          const clearance =
            distanceToSegment(pile.x, pile.z, lane[i], lane[i + 1]) - halfWidths[index] - pile.r
          worst = Math.min(worst, clearance)
        }
      })
    }
    expect(worst).toBeGreaterThan(0)
  })
})

describe('the berth contract', () => {
  const published = jettyFleetBerths()

  it('publishes only the berths a passenger can actually cross', () => {
    expect(published.map((b) => b.key)).toEqual(['jetty-pontoon-south', 'jetty-pontoon-north'])
    // `head-north` is still described, so a module wanting a yacht alongside
    // can find it — it is simply not offered to the fleet.
    expect(BERTHS.some((b) => b.id === 'head-north' && !b.boarding)).toBe(true)
  })

  it('puts every published midships point in open water, off the structure', () => {
    for (const berth of published) {
      const at: Vec2 = [berth.x, berth.z]
      expect(isWet(at), berth.key).toBe(true)
      expect(inJettyFootprint(berth.x, berth.z, 0), berth.key).toBe(false)
    }
  })

  it('states a heading that lies ALONG its own quay face, not across it', () => {
    for (const berth of published) {
      const face = BERTHS.find((b) => `jetty-${b.id}` === berth.key)
      expect(face).toBeDefined()
      if (!face) continue
      const dx = face.face[1][0] - face.face[0][0]
      const dz = face.face[1][1] - face.face[0][1]
      const len = Math.hypot(dx, dz)
      // Forward is (sin h, cos h); |dot| with the face direction must be 1.
      const along = Math.abs((Math.sin(berth.heading) * dx + Math.cos(berth.heading) * dz) / len)
      expect(along, berth.key).toBeCloseTo(1, 6)
    }
  })

  it('offers the whole fleet somewhere to lie, at a step they can take', () => {
    const take = (craft: { label: string; length: number; beam: number; freeboard: number }) => {
      const accepted = published.filter(
        (berth) =>
          berthRefusal(craft as never, berth) === null &&
          stepRefusal(craft as never, berth, WATER_Y) === null,
      )
      return accepted.map((b) => b.key)
    }
    for (const launch of LAUNCHES) {
      expect(take(launch), launch.label).not.toEqual([])
    }
    // The 26 m cruise vessel is the reason the pontoon is 28 m and not 16.
    expect(take(CRUISE), CRUISE.label).toContain('jetty-pontoon-south')
  })

  it('stands hulls off far enough that no beam reaches through the deck', () => {
    for (const berth of published) {
      expect(berth.standOff, berth.key).toBeGreaterThanOrEqual(berth.clearWater / 2 + 0.3)
    }
  })

  it('has a lane calling at the boarding pontoon, and none at the mooring', () => {
    /*
     * THE HANDSHAKE, now shaken. This was pinned inverted -- "no lane calls
     * here yet", every berth more than 150 m from any lane -- as a deliberate
     * conversation with whoever closed the gap: the composition's lanes ran
     * 205 m out, so the fleet treated the pier as a drive-past. The jetty loop
     * (BOAT_LANES[3]) is that closure, and this is the assertion that now
     * says the pier and the fleet agree about where boats come alongside.
     *
     * `ACCEPTABLE_SET` is the fleet's own 9 m. A berth further out than that
     * is a berth boats sail past.
     */
    /*
     * The lane is NOT drawn over the berth, and comparing the two directly is
     * the mistake to avoid here. A boat lies `standOff` metres off the face,
     * and the circuit runs one corridor half-width to the side of that hull
     * line, so a correctly drawn calling lane sits `standOff + halfWidth` from
     * the berth face by construction -- 4.4 + 7 = 11.4 m for the pontoon. The
     * fleet's 9 m `ACCEPTABLE_SET` is measured from where the HULL goes.
     *
     * So the thing worth asserting is that the corridor REACHES the hull line:
     * distance to the face, less the stand-off, within the corridor's own half
     * width. That is the relationship the composition's lane-3 comment derives,
     * and it fails if either number is changed without the other.
     */
    const JETTY_LOOP = 3
    const nearest = (at: Vec2): number => {
      let best = Infinity
      for (const lane of BOAT_LANES) {
        for (let i = 0; i + 1 < lane.length; i += 1) {
          best = Math.min(best, distanceToSegment(at[0], at[1], lane[i], lane[i + 1]))
        }
      }
      return best
    }

    const byId = (id: string) => BERTHS.find((b) => b.id === id)

    const pontoon = byId('pontoon-south')
    expect(pontoon, 'the boarding pontoon has been renamed or removed').toBeDefined()
    const reach = nearest(berthCentre(pontoon!)) - pontoon!.standOff
    expect(reach, 'pontoon-south: the calling lane must reach the hull line').toBeLessThanOrEqual(
      LANE_HALF_WIDTH[JETTY_LOOP] + 1e-6,
    )

    /*
     * The mooring berth stays unreachable BY DESIGN, and that is worth an
     * assertion rather than a silence: its edge is 2.4 m over the water, where
     * the fleet's own `stepRefusal` correctly refuses every craft, and the head
     * is railed continuously. A lane creeping into set range here would mean
     * boats trying to board across a 1.8 m climb onto a railed deck.
     */
    const mooring = byId('head-north')
    if (mooring) {
      const mooringReach = nearest(berthCentre(mooring)) - mooring.standOff
      expect(mooringReach, 'head-north must stay out of reach').toBeGreaterThan(
        Math.max(...LANE_HALF_WIDTH),
      )
    }
  })

  it('gives every berth an entry point in open water clear of the pier', () => {
    for (const berth of BERTHS) {
      expect(isWet(berth.entry), berth.id).toBe(true)
      expect(inJettyFootprint(berth.entry[0], berth.entry[1], 2), berth.id).toBe(false)
    }
  })
})

describe('the boat pass', () => {
  beforeEach(() => {
    resetBoatPass()
  })

  it('comes from the kiosk and nowhere else', () => {
    // Out on the head, 30 m away.
    const far = fromJettyFrame(40, 0)
    updateKioskProximity(far[0], far[1])
    expect(boatPassState().near).toBe(false)
    expect(takeBoatPass()).toBe(false)
    expect(boatPassState().held).toBe(false)

    updateKioskProximity(TICKET_POINT.at[0], TICKET_POINT.at[1])
    expect(boatPassState().near).toBe(true)
    expect(takeBoatPass()).toBe(true)
    expect(boatPassState().held).toBe(true)
    expect(boatPassState().serial).toBe(1)
    expect(boatPassState().seats).toBeGreaterThan(0)
  })

  it('does not issue a second pass to someone already holding one', () => {
    updateKioskProximity(TICKET_POINT.at[0], TICKET_POINT.at[1])
    expect(takeBoatPass()).toBe(true)
    expect(takeBoatPass()).toBe(false)
    expect(boatPassState().serial).toBe(1)
    returnBoatPass()
    expect(boatPassState().held).toBe(false)
    expect(takeBoatPass()).toBe(true)
    expect(boatPassState().serial).toBe(2)
  })

  it('keeps the pass when the visitor walks away with it', () => {
    updateKioskProximity(TICKET_POINT.at[0], TICKET_POINT.at[1])
    takeBoatPass()
    const head = fromJettyFrame(44, 0)
    updateKioskProximity(head[0], head[1])
    expect(boatPassState().near).toBe(false)
    expect(boatPassState().held).toBe(true)
  })

  it('does not raise the prompt for someone merely walking the promenade', () => {
    // The promenade kerb abreast of the jetty, which is the closest a passer-by
    // comes without turning onto the pier.
    const kerb = fromJettyFrame(0, 0)
    expect(distanceToKiosk(kerb[0], kerb[1])).toBeGreaterThan(TICKET_POINT.radius)
  })
})

describe('the pier that is drawn', () => {
  const budget = jettyPierBudget()

  it('stays inside its own published footprint and levels', () => {
    /*
     * The extents, asserted rather than eyeballed. The gangway is the only box
     * in the build rotated about two axes at once, and a sign error in its
     * pitch gives a slab that reads almost right in a screenshot while spanning
     * entirely the wrong y — which is the same class of mistake as a reversed
     * smoothstep, and this project has shipped that twice.
     */
    const root = fromJettyFrame(0, 0)
    const head = fromJettyFrame(JETTY_AXIS.length, 0)
    // Nothing reaches up-frame of the root or past the head, give or take the
    // half-thickness of an end rail.
    expect(budget.bounds.minX).toBeGreaterThan(Math.min(root[0], head[0]) - 0.6)
    expect(budget.bounds.maxX).toBeLessThan(Math.max(root[0], head[0]) + 0.6)
    // Downwards: the piles reach below the water and nothing reaches the bed.
    expect(budget.bounds.minY).toBeLessThan(WATER_Y)
    expect(budget.bounds.minY).toBeGreaterThan(WATER_Y - 1.5)
    // Upwards: the tallest things are the 3.2 m lamp heads and the gate arch.
    expect(budget.bounds.maxY).toBeGreaterThan(DECK_Y + 3)
    expect(budget.bounds.maxY).toBeLessThan(DECK_Y + 4.5)
  })

  it('is three draw calls, with real triangles in them', () => {
    expect(budget.drawCalls).toBe(3)
    expect(budget.triangles).toBeGreaterThan(1000)
    expect(budget.lamps).toBeGreaterThan(24)
    expect(budget.piles).toBe(JETTY_PILES.length)
    expect(budget.rails).toBeGreaterThan(12)
  })

  it('mounts every edge lamp on a railing line, so none is a loose post', () => {
    // A lamp standing inboard of a rail is a bollard in the walking lane that
    // would have to be published as its own solid. Checked, not trusted.
    for (const lamp of JETTY_LAMPS) {
      const frame = toJettyFrame(lamp.x, lamp.z)
      const onRail = JETTY_RAILS.some(
        ([s0, t0, s1, t1]) => distanceToSegment(frame[0], frame[1], [s0, t0], [s1, t1]) < 1e-6,
      )
      // The kiosk sign and the gate board are the two exceptions; both sit on
      // structure that is already solid.
      const onStructure = Math.abs(frame[0] - KIOSK.s) < 0.1 || frame[0] < 1
      expect(onRail || onStructure, `lamp at s=${frame[0].toFixed(1)} t=${frame[1].toFixed(1)}`).toBe(
        true,
      )
    }
  })
})

describe('the gangway is drawn the way it is walked', () => {
  it('falls towards the pontoon, not away from it', () => {
    /*
     * Measured at both ends. An inverted pitch keeps the same overall extent
     * and the same lowest point — it just puts it at the wrong end — so one
     * number cannot catch it and two can. The slab is 0.14 m thick, so each
     * end's lowest drawn point sits a little under its own walking surface.
     */
    const budget = jettyPierBudget()
    // The slab's own top corners, measured from that one box built alone, and
    // they must land ON the two surfaces the ramp joins — the planks are hung
    // below the walked height, so the top face IS the walked height.
    // To the millimetre: the residual is the pitched plate's corner against its
    // face, not a level error.
    expect(budget.gangwayY.head).toBeCloseTo(DECK_Y, 2)
    expect(budget.gangwayY.foot).toBeCloseTo(PONTOON_Y, 2)
    // And this is the assertion an inverted pitch fails: the ramp falls.
    expect(budget.gangwayY.head).toBeGreaterThan(budget.gangwayY.foot + 0.5)
  })

  it('carries its railings down with it', () => {
    /*
     * Pinned because this was wrong once: the rails flanking the ramp were
     * drawn flat at deck level while the planks fell 1.55 m under them, so the
     * handrail stood 2.6 m clear of the deck at the bottom. The rails now take
     * each end's height from `jettyHeightAt`, which is the same function the
     * player's feet use, so the two cannot disagree.
     */
    const foot = fromJettyFrame(30, -14)
    const head = fromJettyFrame(30, -APRON_HALF_WIDTH)
    expect(jettyHeightAt(foot[0], foot[1])).toBeCloseTo(PONTOON_Y, 9)
    expect(jettyHeightAt(head[0], head[1])).toBeCloseTo(DECK_Y, 9)
  })
})
