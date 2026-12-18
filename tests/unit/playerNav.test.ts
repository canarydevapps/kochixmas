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
  veliToWorld,
} from '../../src/world/navigation'
import { BRIDGE, TREE, WALKWAY } from '../../src/world/marine/composition'
import {
  JETTY_ZONES,
  fromJettyFrame,
  toJettyFrame,
} from '../../src/world/marine/jetty/jettySite'
import { DANCE_ZONE_CENTRE, SPEAKER_STACKS } from '../../src/world/veli/dj/danceZone'
import { CANOPIES, PARK, equipmentById, parkEastEdgeAt } from '../../src/world/veli/park/site'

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
    ['the rain tree trunk', TREE[0], TREE[1], false],
    ['open ground 6 m from the trunk, under the crown', TREE[0], TREE[1] - 6, true],
    ['the scene spawn', TREE[0], TREE[1] + 44, true],
    ['the dance floor', ...W(DANCE_ZONE_CENTRE[0], DANCE_ZONE_CENTRE[1]), true],
    ['the DJ rig deck', ...W(242, 1577), false],
    ['a speaker stack', ...W(SPEAKER_STACKS[0][0], SPEAKER_STACKS[0][1]), false],
    ['the play fort', ...W(336.5, 1540.5), false],
    ['a fort tube-slide corridor', ...W(336.5, 1543.1), false],
    ['under shade canopy c3 — a ROOF, not a wall', ...W(331, 1570), true],
    ['a canopy post', ...W(333.18, 1571.26), false],
    ['the park spine walk', ...W(322.3, 1577), true],
    /* THE PARK IS OPEN ON ALL FOUR SIDES. Its west edge used to be a compound
     * wall with three gates: on a gate line you could stand, a metre either
     * side of it you could not. All four edges are now just park ground. */
    ['the park boundary — there is no wall there any more', ...W(PARK.west, 1540), true],
    ['the park north edge, on the channel bank', ...W(331, PARK.north), true],
    ['the park east edge, off the promenade', ...W(parkEastEdgeAt(1600) - 0.2, 1600), true],
    ['the park south edge', ...W(330, PARK.south), true],
    ['the sandpit — sand is a surface, not an obstacle', ...W(336, 1631), true],
    ['the bridge deck', BRIDGE[0], BRIDGE[1], true],
    ['the channel, clear of the bridge', BRIDGE[0] + 20, BRIDGE[1], false],
    ['the open backwaters', 200, 0, false],
    // The jetty: a standing surface over the same backwaters that are not one.
    ['the jetty forecourt, at the gate', ...jetty(2, 0), true],
    ['the jetty deck, 20 m out over the water', ...jetty(20, 0), true],
    ['the jetty head', ...jetty(40, 0), true],
    ['half way down the gangway', ...jetty(31.2, -10), true],
    ['the boarding pontoon', ...jetty(40, -15.5), true],
    ['the water a metre off the deck edge', ...jetty(20, 4), false],
    ['the basin between the head and the pontoon', ...jetty(40, -10), false],
    ['the promenade', 46.3, -100, true],
    ['past the edge of the terrain the scene fills', 46, 200, false],
  ] as const)('%s: standable = %s', (_label, x, z, want) => {
    expect(nav.canStand(x as number, z as number, R)).toBe(want)
  })
})

describe('the bridge', () => {
  it('carries the path 2.4 m over the channel and back down to the ground', () => {
    expect(bridgeHeightAt(BRIDGE[0], BRIDGE[1])).toBeCloseTo(BRIDGE_NAV.deckY, 6)
    expect(bridgeHeightAt(BRIDGE[0], BRIDGE_APPROACH_FEET.south)).toBeCloseTo(0, 6)
    expect(bridgeHeightAt(BRIDGE[0], BRIDGE_APPROACH_FEET.north)).toBeCloseTo(0, 6)
    // Half way up a ramp is half the deck height, by construction.
    const mid = BRIDGE_APPROACH_FEET.south - BRIDGE_NAV.approachLength / 2
    expect(bridgeHeightAt(BRIDGE[0], mid)).toBeCloseTo(BRIDGE_NAV.deckY / 2, 6)
    // And nothing off the corridor is on the bridge at all.
    expect(bridgeHeightAt(BRIDGE[0] + BRIDGE_NAV.halfWidth + 0.01, BRIDGE[1])).toBeNull()
    expect(bridgeHeightAt(BRIDGE[0], BRIDGE_APPROACH_FEET.south + 0.01)).toBeNull()
  })

  it('is walkable end to end at sprint speed, with no step the feet can feel', () => {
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
    // A 1:5 ramp at 5.4 m/s rises 1.8 cm a frame. Anything over 5 cm would
    // read as a stair rather than a slope.
    expect(worstStep).toBeLessThan(0.05)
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
    expect(x).toBeLessThanOrEqual(BRIDGE_NAV.x + BRIDGE_NAV.halfWidth - R)
  })
})

describe('the jetty', () => {
  it('publishes an axis that matches the surveyed centreline', () => {
    expect(JETTY_NAV.length).toBeCloseTo(46, 6)
    expect(JETTY_NAV.deckY).toBe(0)
    expect(JETTY_NAV.pontoonY).toBeLessThan(JETTY_NAV.deckY)
    // The two raised structures must not claim the same ground, or whichever
    // `groundAt` tests first silently wins.
    expect(jettyHeightAt(BRIDGE[0], BRIDGE[1])).toBeNull()
    expect(bridgeHeightAt(...jetty(20, 0))).toBeNull()
  })

  it('is walkable from the promenade to the head at sprint speed', () => {
    const out = createPlayerMove()
    const start = jetty(-5, 0)
    let x = start[0]
    let z = start[1]
    let previousY = 0
    let worstStep = 0
    // Straight out along the deck. 420 frames at 5.4 m/s is 37.8 m, which from
    // 5 m behind the root lands well onto the head (which starts at s = 28).
    for (let frame = 0; frame < 420; frame += 1) {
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
    expect(frame[0]).toBeGreaterThan(30)
    expect(out.onJetty).toBe(true)
    expect(out.y).toBe(JETTY_NAV.deckY)
    // Flush from end to end: the whole walk is level, so there is no step at
    // all, not merely a small one.
    expect(worstStep).toBe(0)
  })

  it('carries the player down the gangway onto the pontoon', () => {
    const out = createPlayerMove()
    const start = jetty(31.2, -5)
    let x = start[0]
    let z = start[1]
    let previousY = 0
    let worstStep = 0
    const down = fromJettyFrame(31.2, -6) 
    const toward = fromJettyFrame(31.2, -7)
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
    const start = jetty(40, -15.5)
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
     * The jetty's deck railing, which is the longest dead-straight run left in
     * the world now that the park has no compound wall. Axis-aligned, 18 m of
     * it, with nothing standing in the lane — so driving at exactly 45 degrees
     * into it gives exactly the cos(45) this test is about.
     */
    const out = createPlayerMove()
    const wall = fromJettyFrame(14, 3)
    let x = wall[0]
    let z = wall[1] + 3
    let travelled = 0
    const step = (5.4 / 60) * Math.SQRT1_2
    for (let frame = 0; frame < 120; frame += 1) {
      const fromX = x
      const fromZ = z
      nav.move(x, z, step, -step, R, out)
      x = out.x
      z = out.z
      if (frame > 40) travelled += Math.hypot(x - fromX, z - fromZ)
    }
    // Driving at 45 degrees into a straight wall should keep cos(45) of the
    // speed. Much less than that and the player catches on the wall; much more
    // and they are going through it.
    const retained = travelled / (79 * Math.hypot(step, step))
    expect(retained).toBeGreaterThan(0.6)
    expect(retained).toBeLessThan(0.78)
  })

  it('settles into a corner without jitter', () => {
    // The jetty head's seaward corner: its outer railing meets its up-frame
    // railing at a true right angle, with 12 m of deck to run at it across.
    const out = createPlayerMove()
    const corner = fromJettyFrame(46, 6)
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
      ['rain tree', TREE[0], TREE[1]],
      ['DJ rig', ...W(242.1, 1577)],
      ['barricade', ...W(244.6, 1577)],
      ['play fort', ...piece('play-fort')],
      ['big swings', ...piece('swings-main')],
      ['tall slide', ...piece('slide-big')],
      ['roundabout', ...piece('roundabout')],
      ['canopy posts', ...W(CANOPIES[0].x, CANOPIES[0].z)],
      ['stall ring', TREE[0] + 19, TREE[1]],
      ['channel shore', BRIDGE[0] - 30, -173],
      ['promenade sea rail', 52, -60],
      ['jetty deck railing', ...jetty(20, 0)],
      ['jetty ticket kiosk', ...jetty(5.5, 4.6)],
      ['jetty head corner', ...jetty(44, 4)],
      ['boarding pontoon', ...jetty(40, -15.5)],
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
    ['the play fort', ...W(336.5, 1540.5)],
    ['the DJ rig deck', ...W(242.1, 1577)],
    ['the rain tree trunk', TREE[0], TREE[1]],
    ['the middle of the channel', BRIDGE[0] + 60, -186],
    ['a long way out to sea', 200, 0],
  ] as const)('gets a body out of %s', (_label, x, z) => {
    const out = { x: 0, z: 0 }
    expect(nav.recover(x as number, z as number, R, out)).toBe(true)
    expect(nav.canStand(out.x, out.z, R)).toBe(true)
  })

  it('escapes from inside the fort on movement alone, with no explicit call', () => {
    const out = createPlayerMove()
    const start = W(336.5, 1540.5)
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
      Math.floor((TREE[1] + 44 - bounds.minZ) / STEP) * w +
      Math.floor((TREE[0] - bounds.minX) / STEP)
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
    expect(reachable(...W(322.3, 1577))).toBe(true)
    expect(reachable(...W(336, 1631))).toBe(true)
    /* All four park edges, because the park is open on all four. The north one
     * is the new riverside walk on the channel bank, which is the whole reason
     * the boundary moved; the other three used to be behind a wall. */
    expect(reachable(...W(PARK.west + 0.4, 1540))).toBe(true)
    expect(reachable(...W(331, PARK.north + 0.4))).toBe(true)
    expect(reachable(...W(parkEastEdgeAt(1600) - 0.4, 1600))).toBe(true)
    expect(reachable(...W(330, PARK.south - 0.4))).toBe(true)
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
    expect(reachable(...jetty(20, 0))).toBe(true)
    expect(reachable(...jetty(44, 0))).toBe(true)
    expect(reachable(...jetty(31.2, -10))).toBe(true)
    expect(reachable(...jetty(44, -15.5))).toBe(true)
  })
})
