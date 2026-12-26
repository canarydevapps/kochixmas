/**
 * WHERE THE PLAYER CAN AND CANNOT GO.
 *
 * The crowd's walkable raster is covered by `navigation.test.ts`. This file is
 * about the OTHER navigation contract — the one the third-person controller
 * calls every frame — and it asks four questions the module must never answer
 * wrongly, because each of them is a show-stopper the night it happens:
 *
 *   1. is the right thing solid?   The fort yes, the canopy ROOFS no. An
 *      earlier agent used `distanceToCanopy` as a keep-out and made all six
 *      shelters impassable; `distanceToCanopy` measures to the eaves, and the
 *      posts are what stand on the ground. That mistake is pinned here.
 *   2. can the body ever end up INSIDE something? Tens of thousands of random
 *      positions and velocities, plus a deliberate sprint into every known
 *      structure from sixteen directions, assert zero penetrations.
 *   3. can it ever get stuck, or fall in the water? Both are checked on every
 *      frame of the fuzz, and recovery is checked from inside the fort, the
 *      rig, the trunk, a stall and the middle of the channel.
 *   4. is the whole festival still connected? A flood fill from the spawn has
 *      to reach the dance floor, the park, the promenade and the far bank of
 *      the bridge. A fence drawn one metre too long would otherwise cut the
 *      world in half and nothing else in the suite would notice.
 */

import { describe, expect, it } from 'vitest'

import {
  BRIDGE_NAV,
  BRIDGE_APPROACH_FEET,
  JETTY_NAV,
  PLAYER_RADIUS,
  bridgeHeightAt,
  buildFestivalSolids,
  createGroundSample,
  createPlayerMove,
  getPlayerNav,
  inWater,
  jettyHeightAt,
  safeSpawn,
  veliToWorld,
} from '../../src/world/navigation'
import { BRIDGE, RAIN_TREE, WALKWAY } from '../../src/world/marine/composition'
import { STAIR_RISER, deckRailZ } from '../../src/world/marine/bridge/bridgeGeometry'
import {
  APRON_HALF_WIDTH,
  GANGWAY_S0,
  GANGWAY_WIDTH,
  HEAD_S0,
  HEAD_S1,
  JETTY_ZONES,
  fromJettyFrame,
  toJettyFrame,
} from '../../src/world/marine/jetty/jettySite'
import { BARRIER_LINE, DANCE_ZONE_CENTRE, RIG_ORIGIN, SPEAKER_STACKS } from '../../src/world/veli/dj/danceZone'
import { PARK_WALKWAYS } from '../../src/world/veli/park/playZones'
import { veliExtraWays } from '../../src/world/navigation/veliSite'
import { toWorld } from '../../src/world/veli/park/structures'
import { maidanLanes } from '../../src/world/veli/maidan/site'
import {
  APPROACH_PATHS,
  CANOPIES,
  ENTRANCES,
  FORT,
  GATE,
  MAIN_ENTRANCE,
  PARK_CORNER,
  equipmentById,
  hedgeRuns,
  placePoint,
} from '../../src/world/veli/park/site'

const R = PLAYER_RADIUS
const nav = getPlayerNav()
/** A point in the jetty's own (s, t) frame, in world metres. */
const jetty = (s: number, t: number): [number, number] => {
  const p = fromJettyFrame(s, t)
  return [p[0], p[1]]
}
const W = (x: number, z: number): [number, number] => {
  const p = veliToWorld(x, z)
  return [p[0], p[1]]
}
/** A point of the published walk down the walkway arm, 0 at the corner, in world metres. */
const spine = (i: number): [number, number] => {
  const p = PARK_WALKWAYS[1][i]
  return W(p[0], p[1])
}
/** Along the gangway's middle, and well along the pontoon past it. */
const GANGWAY_S = GANGWAY_S0 + GANGWAY_WIDTH / 2
const PONTOON_S = HEAD_S1 - 3.5
/** The narrow neck between the forecourt and the head. */
const NECK_S = 12

/**
 * One post of shade canopy `index`, in world metres.
 *
 * DERIVED from the canopy's published centre and the same 0.74-of-radius ring
 * `structures.buildCanopy` and `festivalSolids` both lay the posts on. The
 * literal that used to be here was the post's position in the park's layout
 * frame, and the posts are NOT carried round by the move the way the canopy
 * centres are — the ring is built in world space off the placed centre, so a
 * hexagon's posts end up 30 degrees round from where they were drawn. That is
 * harmless (the renderer and the collider agree, and a hexagon is a hexagon),
 * but it means the only honest way to name a post is to ask for one.
 */
const canopyPost = (index: number, post: number): [number, number] => {
  const canopy = CANOPIES[index]
  const ring = canopy.radius * 0.74
  const angle = (post / canopy.sides) * Math.PI * 2 + Math.PI / canopy.sides
  return W(canopy.x + Math.cos(angle) * ring, canopy.z + Math.sin(angle) * ring)
}

/** The middle of the longest planted run of boundary hedge, survey metres. */
const hedgeMidpoint = (): [number, number] => {
  const runs = hedgeRuns()
  let best = runs[0]
  let bestLength = 0
  for (const run of runs) {
    const length = Math.hypot(run.to[0] - run.from[0], run.to[1] - run.from[1])
    if (length > bestLength) {
      bestLength = length
      best = run
    }
  }
  return [(best.from[0] + best.to[0]) / 2, (best.from[1] + best.to[1]) / 2]
}

/** One of the park's open ways in, by id, in world metres. */
const openingAt = (id: string): [number, number] => {
  const found = ENTRANCES.find((entrance) => entrance.id === id)
  if (!found) throw new Error(`no entrance '${id}'`)
  return W(found.x, found.z)
}

/**
 * One piece of play equipment, in world metres, TAKEN FROM THE SCHEDULE.
 *
 * Literals do not survive here. The channel moved 28 m down-frame, the park
 * gave back its northern strip, and three pieces were re-fitted inside the new
 * boundary: a hard-coded (331, 1518) for the big swings now names 8 m of open
 * water, where `canStand` is false, every approach is skipped and the test
 * silently stops testing anything.
 */
const piece = (id: string): [number, number] => {
  const found = equipmentById(id)
  if (!found) throw new Error(`no equipment '${id}'`)
  return W(found.x, found.z)
}

/** The middle of the fort's first slide obstacle, from the plan it is built to. */
const fortSlide = (): [number, number] => {
  const fort = equipmentById('play-fort')
  if (!fort) throw new Error('no fort')
  const [x0, z0, x1, z1] = FORT.obstacles[1]
  const [x, , z] = toWorld(fort, (x0 + x1) / 2, 0, (z0 + z1) / 2)
  return W(x, z)
}

describe('the solid world', () => {
  it('is built from the published geometry without a single NaN', () => {
    const solids = buildFestivalSolids()
    expect(solids.length).toBeGreaterThan(500)
    for (const solid of solids) {
      for (const value of Object.values(solid)) {
        if (typeof value === 'number') expect(Number.isFinite(value)).toBe(true)
      }
    }
  })

  it.each([
    ['the rain tree trunk', RAIN_TREE[0], RAIN_TREE[1], false],
    ['open ground 6 m from the trunk, under the crown', RAIN_TREE[0], RAIN_TREE[1] - 6, true],
    ['the scene spawn', RAIN_TREE[0], RAIN_TREE[1] + 44, true],
    ['the dance floor', ...W(DANCE_ZONE_CENTRE[0], DANCE_ZONE_CENTRE[1]), true],
    /*
     * THE DECK, ASKED FOR RATHER THAN TYPED. This was `W(242, 1577)` — the rig
     * origin in the Veli frame, correct while the setup stood west of the rain
     * tree. The DJ has crossed the canal to Party Side and that literal now
     * names 75 m of open grass on the near bank, where `canStand` is true and
     * the assertion fails loudly. It could just as easily have named a stall
     * or a hedge and gone on passing while testing nothing.
     */
    ['the DJ rig deck', ...W(RIG_ORIGIN[0], RIG_ORIGIN[1]), false],
    ['a speaker stack', ...W(SPEAKER_STACKS[0][0], SPEAKER_STACKS[0][1]), false],
    ['the play fort', ...piece('play-fort'), false],
    ['a fort slide corridor', ...fortSlide(), false],
    ['under shade canopy c3 — a ROOF, not a wall', ...W(CANOPIES[2].x, CANOPIES[2].z), true],
    ['a canopy post', ...canopyPost(2, 0), false],
    ['the park spine walk', ...spine(4), true],
    /* THE PARK IS ENCLOSED AGAIN, by a hedge, on the client's newer written
     * instruction — and every one of its ten ways in is still an OPEN gap in
     * it. Both halves of that are asserted: the hedge is solid, the gaps are
     * not, and the main gate off the bridge is walked straight through. */
    ['the boundary hedge', ...W(...hedgeMidpoint()), false],
    ['the main gate, off the bridge', ...W(MAIN_ENTRANCE.x, MAIN_ENTRANCE.z), true],
    ['the gate line itself, between the piers', ...W(GATE.at[0], GATE.at[1]), true],
    ['an opening on the canal bank', ...openingAt('bank-east'), true],
    ['the gate at the park far end', ...openingAt('gate-far'), true],
    ['the gate facing the rain tree', ...openingAt('gate-tree'), true],
    ['an opening off the promenade', ...openingAt('walkway-mid'), true],
    ['the sandpit — sand is a surface, not an obstacle', ...piece('sandpit'), true],
    ['the bridge deck', BRIDGE[0], BRIDGE[1], true],
    ['the channel, clear of the bridge', BRIDGE[0] + 20, BRIDGE[1], false],
    ['the open backwaters', 200, 0, false],
    // The jetty: a standing surface over the same backwaters that are not one.
    ['the jetty forecourt, at the gate', ...jetty(2, 0), true],
    ['the jetty neck, out over the water', ...jetty(NECK_S, 0), true],
    ['the jetty head', ...jetty(PONTOON_S, 0), true],
    ['half way down the gangway', ...jetty(GANGWAY_S, -10), true],
    ['the boarding pontoon', ...jetty(PONTOON_S, -15.5), true],
    ['the water a metre off the deck edge', ...jetty(NECK_S, 4), false],
    ['the basin between the head and the pontoon', ...jetty(PONTOON_S, -10), false],
    ['the promenade', 46.3, -100, true],
    ['past the edge of the terrain the scene fills', 46, 200, false],
  ] as const)('%s: standable = %s', (_label, x, z, want) => {
    expect(nav.canStand(x as number, z as number, R)).toBe(want)
  })
})

describe('the bridge', () => {
  it('carries the path over the channel and back down to the ground', () => {
    expect(bridgeHeightAt(BRIDGE[0], BRIDGE[1])).toBeCloseTo(BRIDGE_NAV.deckY, 6)
    expect(bridgeHeightAt(BRIDGE[0], BRIDGE_APPROACH_FEET.south)).toBeCloseTo(0, 6)
    expect(bridgeHeightAt(BRIDGE[0], BRIDGE_APPROACH_FEET.north)).toBeCloseTo(0, 6)
    // The ways up are stairs now, not ramps: half way out along one is on or
    // beside its middle landing, about half the deck height, and it never
    // climbs by more than one riser between two points a tread apart.
    const mid = BRIDGE_APPROACH_FEET.south - BRIDGE_NAV.approachLength / 2
    expect(bridgeHeightAt(BRIDGE[0], mid)).toBeGreaterThan(BRIDGE_NAV.deckY * 0.35)
    expect(bridgeHeightAt(BRIDGE[0], mid)).toBeLessThan(BRIDGE_NAV.deckY * 0.65)
    let below = 0
    for (let z = BRIDGE_APPROACH_FEET.south; z > BRIDGE[1]; z -= 0.1) {
      const y = bridgeHeightAt(BRIDGE[0], z) as number
      expect(y - below).toBeGreaterThan(-1e-6)
      expect(y - below).toBeLessThanOrEqual(STAIR_RISER + 1e-6)
      below = y
    }
    // And nothing off the deck is on the bridge at all: it swells to its widest
    // at mid-span, so that is where the rail is asked for.
    expect(bridgeHeightAt(BRIDGE[0] + deckRailZ(0) + 0.01, BRIDGE[1])).toBeNull()
    expect(bridgeHeightAt(BRIDGE[0], BRIDGE_APPROACH_FEET.south + 0.01)).toBeNull()
  })

  it('is walkable end to end at sprint speed, never taking more than one stair at a time', () => {
    const out = createPlayerMove()
    const dt = 1 / 60
    let x = BRIDGE[0]
    let z = BRIDGE_APPROACH_FEET.south + 6
    let previousY = 0
    let worstStep = 0
    let crossed = false
    for (let frame = 0; frame < 900; frame += 1) {
      nav.move(x, z, 0, -5.4 * dt, R, out)
      worstStep = Math.max(worstStep, Math.abs(out.y - previousY))
      previousY = out.y
      x = out.x
      z = out.z
      if (z < BRIDGE_APPROACH_FEET.north - 4) {
        crossed = true
        break
      }
    }
    expect(crossed).toBe(true)
    // Stairs: 9 cm of travel a frame against 27 cm treads, so one riser at most.
    // Two at once would be a jump, or a hole in the flight.
    expect(worstStep).toBeLessThanOrEqual(STAIR_RISER + 1e-6)
  })

  it('does not let the player off the side of the deck into the channel', () => {
    const out = createPlayerMove()
    let x = BRIDGE[0]
    let z = BRIDGE[1]
    for (let frame = 0; frame < 240; frame += 1) {
      nav.move(x, z, 5.4 / 60, 0, R, out)
      x = out.x
      z = out.z
      expect(out.onBridge).toBe(true)
    }
    // Stopped by the handrail, with the body's own radius still to spare.
    expect(x).toBeLessThanOrEqual(BRIDGE_NAV.x + deckRailZ(0) - R)
  })
})

describe('the jetty', () => {
  it('publishes an axis that matches the surveyed centreline', () => {
    expect(JETTY_NAV.length).toBeCloseTo(HEAD_S1, 6)
    expect(JETTY_NAV.deckY).toBe(0)
    expect(JETTY_NAV.pontoonY).toBeLessThan(JETTY_NAV.deckY)
    // The two raised structures must not claim the same ground, or whichever
    // `groundAt` tests first silently wins.
    expect(jettyHeightAt(BRIDGE[0], BRIDGE[1])).toBeNull()
    expect(bridgeHeightAt(...jetty(NECK_S, 0))).toBeNull()
  })

  it('is walkable from the promenade to the head at sprint speed', () => {
    const out = createPlayerMove()
    const start = jetty(-5, 0)
    let x = start[0]
    let z = start[1]
    let previousY = 0
    let worstStep = 0
    // Straight out along the deck. 300 frames at 5.4 m/s is 27 m, which from
    // 5 m behind the root lands well onto the head, short of its end rail.
    for (let frame = 0; frame < 300; frame += 1) {
      nav.move(x, z, JETTY_NAV.ux * (5.4 / 60), JETTY_NAV.uz * (5.4 / 60), R, out)
      x = out.x
      z = out.z
      worstStep = Math.max(worstStep, Math.abs(out.y - previousY))
      previousY = out.y
      expect(out.blocked).toBe(false)
    }
    // Arrived on the head, on the jetty, at deck level, having never once been
    // reported as standing on water.
    const frame = toJettyFrame(x, z)
    expect(frame[0]).toBeGreaterThan(HEAD_S0 + 4)
    expect(out.onJetty).toBe(true)
    expect(out.y).toBe(JETTY_NAV.deckY)
    // Flush from end to end: the whole walk is level, so there is no step at
    // all, not merely a small one.
    expect(worstStep).toBe(0)
  })

  it('carries the player down the gangway onto the pontoon', () => {
    const out = createPlayerMove()
    const start = jetty(GANGWAY_S, -5)
    let x = start[0]
    let z = start[1]
    let previousY = 0
    let worstStep = 0
    const down = fromJettyFrame(GANGWAY_S, -6) 
    const toward = fromJettyFrame(GANGWAY_S, -7)
    const dx = toward[0] - down[0]
    const dz = toward[1] - down[1]
    for (let frame = 0; frame < 200; frame += 1) {
      nav.move(x, z, dx * (5.4 / 60), dz * (5.4 / 60), R, out)
      x = out.x
      z = out.z
      worstStep = Math.max(worstStep, Math.abs(out.y - previousY))
      previousY = out.y
    }
    expect(out.onJetty).toBe(true)
    expect(out.y).toBeCloseTo(JETTY_NAV.pontoonY, 6)
    // A 1 : 5.16 gangway at 5.4 m/s falls 1.7 cm a frame. Anything over 5 cm
    // would read as a stair rather than a slope — the bridge's own threshold.
    expect(worstStep).toBeLessThan(0.05)
  })

  it('does not let the player off the pontoon into the water', () => {
    const out = createPlayerMove()
    const start = jetty(PONTOON_S, -15.5)
    let x = start[0]
    let z = start[1]
    for (let frame = 0; frame < 240; frame += 1) {
      // Straight at the outer face of the pontoon, which is a berth and is
      // railed because `playerNav` does not model falling.
      nav.move(x, z, -JETTY_NAV.uz * (5.4 / 60), JETTY_NAV.ux * (5.4 / 60), R, out)
      x = out.x
      z = out.z
      expect(out.onJetty).toBe(true)
    }
    /*
     * Still ON the pontoon. `inWater` is no use here: the whole pontoon is over
     * `OPEN_WATER` by construction, which is the point of a pontoon — the
     * question is whether the rail held, and that is answered in the jetty's own
     * frame, with the body's radius still to spare inboard of the face.
     */
    const frame = toJettyFrame(x, z)
    const pontoon = JETTY_ZONES.find((zone) => zone.id === 'pontoon')
    expect(pontoon).toBeDefined()
    expect(frame[1]).toBeGreaterThanOrEqual((pontoon?.t0 ?? 0) + R)
    expect(jettyHeightAt(x, z)).toBeCloseTo(JETTY_NAV.pontoonY, 6)
  })
})

describe('collision response', () => {
  it('slides along a wall instead of stopping dead', () => {
    /*
     * The pontoon's outer railing: dead straight, axis-aligned and 11 m
     * long, with nothing standing in the lane — so driving at exactly 45
     * degrees into it gives exactly the cos(45) this test is about.
     */
    const out = createPlayerMove()
    const wall = fromJettyFrame(GANGWAY_S0, -16)
    let x = wall[0]
    let z = wall[1]
    let travelled = 0
    const step = (5.4 / 60) * Math.SQRT1_2
    for (let frame = 0; frame < 90; frame += 1) {
      const fromX = x
      const fromZ = z
      nav.move(x, z, step, step, R, out)
      x = out.x
      z = out.z
      if (frame > 30) travelled += Math.hypot(x - fromX, z - fromZ)
    }
    // Driving at 45 degrees into a straight wall should keep cos(45) of the
    // speed. Much less than that and the player catches on the wall; much more
    // and they are going through it.
    const retained = travelled / (59 * Math.hypot(step, step))
    expect(retained).toBeGreaterThan(0.6)
    expect(retained).toBeLessThan(0.78)
  })

  it('settles into a corner without jitter', () => {
    // The jetty head's seaward corner: its outer railing meets its up-frame
    // railing at a true right angle, with 12 m of deck to run at it across.
    const out = createPlayerMove()
    const corner = fromJettyFrame(HEAD_S1, APRON_HALF_WIDTH)
    let x = corner[0] - 6
    let z = corner[1] + 6
    const step = (5.4 / 60) * Math.SQRT1_2
    for (let frame = 0; frame < 240; frame += 1) {
      nav.move(x, z, step, -step, R, out)
      x = out.x
      z = out.z
    }
    // Resting against both rails at once, inboard of both.
    expect(corner[0] - x).toBeGreaterThan(0.3)
    expect(z - corner[1]).toBeGreaterThan(0.3)
    // And held input moves it no further: no oscillation between the two walls.
    const startX = x
    const startZ = z
    for (let frame = 0; frame < 20; frame += 1) {
      nav.move(x, z, step, -step, R, out)
      x = out.x
      z = out.z
    }
    expect(Math.hypot(x - startX, z - startZ)).toBeLessThan(1e-3)
  })

  it('never ends a frame inside anything, sprinting into every structure', () => {
    const out = createPlayerMove()
    const targets: readonly (readonly [string, number, number])[] = [
      ['rain tree', RAIN_TREE[0], RAIN_TREE[1]],
      ['DJ rig', ...W(RIG_ORIGIN[0], RIG_ORIGIN[1])],
      ['barricade', ...W((BARRIER_LINE[0][0] + BARRIER_LINE[1][0]) / 2, (BARRIER_LINE[0][1] + BARRIER_LINE[1][1]) / 2)],
      ['play fort', ...piece('play-fort')],
      ['big swings', ...piece('swings-main')],
      ['tall slide', ...piece('slide-big')],
      ['roundabout', ...piece('roundabout')],
      ['canopy posts', ...W(CANOPIES[0].x, CANOPIES[0].z)],
      ['stall ring', RAIN_TREE[0] + 19, RAIN_TREE[1]],
      ['channel shore', BRIDGE[0] - 30, -173],
      ['promenade sea rail', 52, -60],
      ['jetty deck railing', ...jetty(NECK_S, 0)],
      ['jetty ticket kiosk', ...jetty(5.5, 4.6)],
      ['jetty head corner', ...jetty(HEAD_S1 - 2, 4)],
      ['boarding pontoon', ...jetty(PONTOON_S, -15.5)],
    ]
    let penetrations = 0
    let nonFinite = 0
    for (const [, tx, tz] of targets) {
      for (let dir = 0; dir < 16; dir += 1) {
        const angle = (dir / 16) * Math.PI * 2
        let x = tx + Math.cos(angle) * 9
        let z = tz + Math.sin(angle) * 9
        if (!nav.canStand(x, z, R)) continue
        const vx = (-Math.cos(angle) * 5.4) / 60
        const vz = (-Math.sin(angle) * 5.4) / 60
        for (let frame = 0; frame < 180; frame += 1) {
          nav.move(x, z, vx, vz, R, out)
          x = out.x
          z = out.z
          // Counted, not asserted, inside the loop: an `expect` per frame is
          // slower than the solver it is measuring and turns this into a
          // two-minute test. One assertion at the end says the same thing.
          if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(out.y)) nonFinite += 1
          if (nav.solidsNear(x, z, R - 1e-4).length > 0) penetrations += 1
        }
      }
    }
    expect(nonFinite).toBe(0)
    expect(penetrations).toBe(0)
  })
})

describe('the fuzz', () => {
  it('resolves hundreds of thousands of random moves with no penetration', () => {
    const out = createPlayerMove()
    const ground = createGroundSample()
    let seed = 20261231
    const rnd = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return seed / 0x7fffffff
    }
    const bounds = nav.bounds
    let resolved = 0
    let penetrations = 0
    let nonFinite = 0
    let offGround = 0
    for (let i = 0; i < 20000; i += 1) {
      let x = bounds.minX + rnd() * (bounds.maxX - bounds.minX)
      let z = bounds.minZ + rnd() * (bounds.maxZ - bounds.minZ)
      // Half start on legal ground; half start ANYWHERE — inside the fort,
      // inside the rig, out in the channel — because a saved position, a
      // layout change or a bad spawn can all put them there.
      if (i % 2 === 0 && !nav.canStand(x, z, R)) continue
      const angle = rnd() * Math.PI * 2
      const speed = 0.5 + rnd() * 9
      // One frame in twenty is a quarter-second stall, so the substepping is
      // exercised and not merely present.
      const dt = rnd() < 0.05 ? 0.25 : 1 / 60
      for (let frame = 0; frame < 10; frame += 1) {
        nav.move(x, z, Math.cos(angle) * speed * dt, Math.sin(angle) * speed * dt, R, out)
        if (!Number.isFinite(out.x + out.y + out.z + out.nx + out.nz)) nonFinite += 1
        x = out.x
        z = out.z
        resolved += 1
        if (out.recovered) continue
        if (nav.solidsNear(x, z, R - 1e-4).length > 0) penetrations += 1
        if (!nav.groundAt(x, z, ground).standable) offGround += 1
      }
    }
    expect(resolved).toBeGreaterThan(100_000)
    expect(nonFinite).toBe(0)
    expect(penetrations).toBe(0)
    expect(offGround).toBe(0)
  })
})

describe('recovery', () => {
  it.each([
    ['the play fort', ...piece('play-fort')],
    // Asked for, not typed — see the note on the same fixture above. A literal
    // W(242.1, 1577) still recovers fine, because open grass recovers fine; it
    // just stops testing the rig.
    ['the DJ rig deck', ...W(RIG_ORIGIN[0] + 0.1, RIG_ORIGIN[1])],
    ['the rain tree trunk', RAIN_TREE[0], RAIN_TREE[1]],
    ['the middle of the channel', BRIDGE[0] + 60, -186],
    ['a long way out to sea', 200, 0],
  ] as const)('gets a body out of %s', (_label, x, z) => {
    const out = { x: 0, z: 0 }
    expect(nav.recover(x as number, z as number, R, out)).toBe(true)
    expect(nav.canStand(out.x, out.z, R)).toBe(true)
  })

  it('escapes from inside the fort on movement alone, with no explicit call', () => {
    const out = createPlayerMove()
    const start = piece('play-fort')
    let x = start[0]
    let z = start[1]
    for (let frame = 0; frame < 30; frame += 1) {
      nav.move(x, z, 5.4 / 60, 0, R, out)
      x = out.x
      z = out.z
    }
    expect(nav.canStand(x, z, R)).toBe(true)
    expect(inWater(x, z)).toBe(false)
  })
})

describe('the festival is one connected place', () => {
  it('can be walked from the spawn to everything that matters', () => {
    const STEP = 0.5
    const bounds = nav.bounds
    const w = Math.floor((bounds.maxX - bounds.minX) / STEP)
    const h = Math.floor((bounds.maxZ - bounds.minZ) / STEP)
    const seen = new Uint8Array(w * h)
    const queue = new Int32Array(w * h)
    let head = 0
    let tail = 0
    const start =
      Math.floor((RAIN_TREE[1] + 44 - bounds.minZ) / STEP) * w +
      Math.floor((RAIN_TREE[0] - bounds.minX) / STEP)
    seen[start] = 1
    queue[tail] = start
    tail += 1
    let open = 0
    while (head < tail) {
      const cell = queue[head]
      head += 1
      open += 1
      const i = cell % w
      const j = (cell - i) / w
      for (const [di, dj] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const ni = i + di
        const nj = j + dj
        if (ni < 0 || nj < 0 || ni >= w || nj >= h) continue
        const next = nj * w + ni
        if (seen[next]) continue
        seen[next] = 1
        const px = bounds.minX + (ni + 0.5) * STEP
        const pz = bounds.minZ + (nj + 0.5) * STEP
        if (nav.canStand(px, pz, R)) {
          queue[tail] = next
          tail += 1
        }
      }
    }
    expect(open * STEP * STEP).toBeGreaterThan(20_000)

    const reachable = (x: number, z: number): boolean => {
      const i = Math.floor((x - bounds.minX) / STEP)
      const j = Math.floor((z - bounds.minZ) / STEP)
      return i >= 0 && j >= 0 && i < w && j < h && seen[j * w + i] === 1 && nav.canStand(x, z, R)
    }
    expect(reachable(...W(DANCE_ZONE_CENTRE[0], DANCE_ZONE_CENTRE[1]))).toBe(true)
    /* THE PARK, all of it: both arms, the kit at each end, the built gate and
     * every opening in the hedge. It is back on Tree Side, so this is reached
     * over open ground; the bridge is held separately, below, by the dance
     * floor and the far foot, which are only reachable across it. */
    for (let i = 0; i < PARK_WALKWAYS[1].length; i += 1) expect(reachable(...spine(i))).toBe(true)
    expect(reachable(...piece('sandpit'))).toBe(true)
    expect(reachable(...W(MAIN_ENTRANCE.x, MAIN_ENTRANCE.z))).toBe(true)
    for (const entrance of ENTRANCES) {
      expect(reachable(...openingAt(entrance.id)), `${entrance.id} is cut off`).toBe(true)
    }
    expect(reachable(46.3, -100)).toBe(true)
    /*
     * The promenade's far (down-frame) end, DERIVED from the path. The literal
     * z=100 that used to be here was on the walkway when the walkway ran to
     * z=130; the site was then compacted, the tail trimmed to z=62, and the
     * point became 29 m out over water the terrain does not fill. Pulled 4 m
     * inboard of the end node so the capsule radius has somewhere to sit.
     */
    const promenadeEnd = WALKWAY[0]
    expect(reachable(promenadeEnd[0] - 1, promenadeEnd[1] - 4)).toBe(true)
    expect(reachable(BRIDGE[0], BRIDGE[1])).toBe(true)
    expect(reachable(BRIDGE[0], BRIDGE_APPROACH_FEET.north - 2)).toBe(true)
    /*
     * THE JETTY, which is the whole point of it. A flood fill from the spawn
     * has to arrive at the head and then at the pontoon 1.55 m below it — which
     * it can only do if the promenade's sea-wall railing and the shoreline are
     * both gapped at the gate and the deck is a standing surface. Any one of
     * those three missing and the pier is decoration.
     */
    expect(reachable(...jetty(2, 0))).toBe(true)
    expect(reachable(...jetty(NECK_S, 0))).toBe(true)
    expect(reachable(...jetty(PONTOON_S, 0))).toBe(true)
    expect(reachable(...jetty(GANGWAY_S, -10))).toBe(true)
    expect(reachable(...jetty(PONTOON_S, -15.5))).toBe(true)
  })
})

/* ------------------------------------------------------------------ *
 * The client's own check, walked.
 * ------------------------------------------------------------------ */

describe("the client's route: tree -> walkway -> bridge -> park gate", () => {
  /**
   * Walks the real solver, waypoint to waypoint, and fails if the body ever
   * stops making progress.
   *
   * "Walk tree -> walkway -> bridge -> park gate without getting stuck" is
   * written out in the change request. The park is back on Tree Side, so the
   * bridge leg is a crossing and back before the gate. A flood fill proves the ground is
   * connected; this proves a body that holds the stick down actually gets
   * there, which is a different question once there is a hedge, a gateway 5.2 m wide and a pair
   * of masonry piers in the way.
   */
  it('walks it end to end, at a sprint, without getting stuck', () => {
    const out = createPlayerMove()
    const dt = 1 / 60
    const speed = 5.4
    /* The ground between the tree and the water is the open festival maidan
     * now, with a frontage of food stalls along its east edge and three
     * published walking lanes through it to the promenade. The route takes the
     * middle lane, by its own waypoints, rather than a straight line that would
     * walk into the back of an ice-cream stall — and the promenade's landward
     * hedge is broken where that lane arrives, which is what the lane is for. */
    const lane = maidanLanes()[1].map((p) => W(p[0], p[1]))

    const laneEnd = lane[lane.length - 1]
    // Up the promenade by its own centre line, from the lane's end to the bridge.
    const promenade = WALKWAY.filter(
      (p) => p[1] < laneEnd[1] - 4 && p[1] > BRIDGE_APPROACH_FEET.south + 6,
    )
      .map((p): [number, number] => [p[0], p[1]])
      .sort((a, b) => b[1] - a[1])

    // The crowd's own published way from the tree, round the fun-fair's fence.
    const fromTree = veliExtraWays()
      .find((way) => way.points.some((p) => p[0] === maidanLanes()[1][0][0] && p[1] === maidanLanes()[1][0][1]))!
      .points.map((p) => W(p[0], p[1]))
      .slice(2, -lane.length)

    const legs: readonly (readonly [string, number, number])[] = [
      // Out of the market ring by its open east side.
      ['east out of the market ring', RAIN_TREE[0] + 16, RAIN_TREE[1] + 18],
      ...fromTree.map((p, i) => [`the way from the tree, point ${i}`, ...p] as const),
      ...lane.map((p, i) => [`the middle lane, point ${i}`, ...p] as const),
      ...promenade.map((p, i) => [`the promenade, point ${i}`, ...p] as const),
      ['the bridge, Tree Side foot', BRIDGE[0], BRIDGE_APPROACH_FEET.south + 2],
      ['mid-span, over the channel', BRIDGE[0], BRIDGE[1]],
      ['the Party Side foot', BRIDGE[0], BRIDGE_APPROACH_FEET.north - 1],
      ['back over mid-span', BRIDGE[0], BRIDGE[1]],
      ['back at the Tree Side foot', BRIDGE[0], BRIDGE_APPROACH_FEET.south + 1],
      ['the head of the approach walk', ...W(...APPROACH_PATHS[1].to)],
      ['the park gate', ...W(GATE.at[0], GATE.at[1])],
      ['the corner, inside the park', ...W(...placePoint(...PARK_CORNER))],
      ['the spine, inside the park', ...spine(1)],
    ]

    // The scene's own spawn: 44 m south of the rain tree.
    let [x, z] = safeSpawn(RAIN_TREE[0], RAIN_TREE[1] + 44)
    const log: string[] = []
    for (const [label, tx, tz] of legs) {
      let frames = 0
      let stalled = 0
      let best = Math.hypot(tx - x, tz - z)
      // 1.4 m: the body's own radius plus the slack a waypoint on a 4 m path
      // needs. Arriving is standing on it, not hitting it.
      while (Math.hypot(tx - x, tz - z) > 1.4 && frames < 2400) {
        const dx = tx - x
        const dz = tz - z
        const len = Math.hypot(dx, dz) || 1
        nav.move(x, z, (dx / len) * speed * dt, (dz / len) * speed * dt, R, out)
        const moved = Math.hypot(out.x - x, out.z - z)
        x = out.x
        z = out.z
        frames += 1
        const left = Math.hypot(tx - x, tz - z)
        // "Stuck" is the real failure mode and it is not the same as "slow":
        // sliding along the hedge towards the gate is fine, standing against it
        // is not. 90 consecutive frames (1.5 s) of neither moving nor closing.
        if (moved < speed * dt * 0.08 && left > best - 1e-4) stalled += 1
        else stalled = 0
        best = Math.min(best, left)
        expect(
          stalled,
          `stuck at (${x.toFixed(1)}, ${z.toFixed(1)}) on the way to ${label}`,
        ).toBeLessThan(90)
        expect(nav.canStand(x, z, R), `standing in something at (${x.toFixed(1)}, ${z.toFixed(1)})`).toBe(true)
      }
      expect(
        Math.hypot(tx - x, tz - z),
        `never reached ${label} from (${x.toFixed(1)}, ${z.toFixed(1)}) in ${frames} frames`,
      ).toBeLessThanOrEqual(1.4)
      log.push(`${label}: ${frames} frames`)
    }
    console.log(`tree -> walkway -> bridge -> park gate -> spine\n  ${log.join('\n  ')}`)
    // And the walk back out, which is the half that a one-way gate would fail.
    const gate = W(GATE.at[0], GATE.at[1])
    let frames = 0
    while (Math.hypot(gate[0] - x, gate[1] - z) > 1.4 && frames < 2400) {
      const dx = gate[0] - x
      const dz = gate[1] - z
      const len = Math.hypot(dx, dz) || 1
      nav.move(x, z, (dx / len) * speed * dt, (dz / len) * speed * dt, R, out)
      x = out.x
      z = out.z
      frames += 1
    }
    expect(Math.hypot(gate[0] - x, gate[1] - z)).toBeLessThanOrEqual(1.4)
  })
})
