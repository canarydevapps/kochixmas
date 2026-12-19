/**
 * THE PARK'S L OUTLINE, asserted.
 *
 * The client's acceptance test for this shape is a LOOK: "from above, the park
 * clearly reads as an L hugging the canal and the walkway, not a box." A look
 * cannot be run in CI, so every property that makes that look true is written
 * here as a number instead — the arms, the bends, the corners, the concavity,
 * the clearance to the rain tree's lights, the open bank facing the Pappanji,
 * and the ground being flat and dry under all of it.
 *
 * Several of these carry a NEGATIVE CONTROL: an assertion that fails if the
 * outline quietly becomes a rectangle, or if the one measured number in the
 * whole contract — how far the tree's lights reach — stops being measured.
 */

import { describe, expect, it } from 'vitest'
import {
  APPROACH_LENGTH,
  DEFAULT_SPAN,
  deckLength,
} from '../../src/world/marine/bridge/bridgeGeometry'
import { BRIDGE, ISLAND_CENTRE, PARK_NORTH_LIMIT } from '../../src/world/marine/composition'
import { standingSurfaceY } from '../../src/world/crowd/sites'
import { buildLights } from '../../src/world/raintree/lights'
import {
  ARM_DEPTH,
  ARM_LANE,
  BRIDGE_FOOT_TREE_SIDE,
  CANAL_ARM_EAST,
  CANAL_ARM_WEST,
  CANAL_EDGE_Z,
  MIN_ARM_DEPTH,
  PAPPANJI_X,
  PARK_BOUNDS,
  PARK_GATES,
  PARK_GROUND_Y,
  PARK_LENGTH,
  PARK_OUTLINE,
  TREE,
  TREE_KEEPOUT_RADIUS,
  TREE_LIGHT_CLEARANCE,
  TREE_LIGHT_REACH,
  WALKWAY_ARM_SOUTH,
  buildParkOutline,
  canalArmReport,
  distanceToTrunk,
  isInsideOutline,
  parkArea,
  parkEastEdgeAt,
  parkToWorld,
  walkwayArmReport,
  worldToPark,
} from '../../src/world/veli/park/outline'

type P = readonly [number, number]

/** Turn at every vertex, degrees, and the length of the leg into it. */
function vertexTurns(points: readonly P[]): { turn: number; legIn: number; legOut: number }[] {
  const n = points.length
  const out: { turn: number; legIn: number; legOut: number }[] = []
  for (let i = 0; i < n; i++) {
    const a = points[(i - 1 + n) % n]
    const v = points[i]
    const c = points[(i + 1) % n]
    const ax = v[0] - a[0]
    const az = v[1] - a[1]
    const bx = c[0] - v[0]
    const bz = c[1] - v[1]
    const la = Math.hypot(ax, az)
    const lb = Math.hypot(bx, bz)
    if (la < 1e-9 || lb < 1e-9) continue
    const cross = (ax * bz - az * bx) / (la * lb)
    const dot = (ax * bx + az * bz) / (la * lb)
    out.push({ turn: (Math.abs(Math.atan2(cross, dot)) * 180) / Math.PI, legIn: la, legOut: lb })
  }
  return out
}

/** Longest run of boundary that holds a single bearing, metres. */
function longestStraightRun(points: readonly P[], toleranceDeg = 3): number {
  const turns = vertexTurns(points)
  let best = 0
  let run = 0
  for (const t of turns) {
    if (t.turn < toleranceDeg) run += t.legOut
    else {
      best = Math.max(best, run + t.legIn)
      run = 0
    }
  }
  return Math.max(best, run)
}

function shoelace(points: readonly P[]): number {
  let twice = 0
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    twice += points[j][0] * points[i][1] - points[i][0] * points[j][1]
  }
  return Math.abs(twice) / 2
}

function convexHull(points: readonly P[]): P[] {
  const s = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const cross = (o: P, a: P, b: P) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lower: P[] = []
  for (const p of s) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop()
    }
    lower.push(p)
  }
  const upper: P[] = []
  for (let i = s.length - 1; i >= 0; i--) {
    const p = s[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop()
    }
    upper.push(p)
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1))
}

describe('the park sits on Tree Side as an L', () => {
  it('hangs the whole outline off published facts, not off copied numbers', () => {
    // The canal bank is the composition's, converted — not a literal 1528.
    expect(parkToWorld(0, CANAL_EDGE_Z)[1]).toBeCloseTo(PARK_NORTH_LIMIT, 6)
    // The walkway arm is as long as the park has always been, less the lane
    // the brief asks to be left across its far end.
    expect(WALKWAY_ARM_SOUTH - CANAL_EDGE_Z).toBeCloseTo(PARK_LENGTH - ARM_LANE, 6)
    // The Pappanji's longitude is the island's own centre, converted.
    expect(parkToWorld(PAPPANJI_X, 0)[0]).toBeCloseTo(ISLAND_CENTRE[0], 6)
    // And the corner is the bridge's TREE-SIDE apron foot, derived the way the
    // navigation solids derive theirs. The sign on this is the one that put a
    // whole park across the water last time.
    const foot = parkToWorld(BRIDGE_FOOT_TREE_SIDE[0], BRIDGE_FOOT_TREE_SIDE[1])
    expect(foot[0]).toBeCloseTo(BRIDGE[0], 6)
    expect(foot[1]).toBeCloseTo(BRIDGE[1] + deckLength(DEFAULT_SPAN) / 2 + APPROACH_LENGTH, 6)
    expect(foot[1]).toBeGreaterThan(BRIDGE[1]) // down-frame: Tree Side, not Party Side
  })

  it('reads as an L and not as a box', () => {
    const area = parkArea()
    const hull = shoelace(convexHull(PARK_OUTLINE))
    // SOLIDITY is the measurable form of "not a box": a rectangle, however
    // wobbly its edges, fills its own convex hull. An L cannot.
    expect(area / hull).toBeLessThan(0.75)
    // And the bite is in the right place — the inside corner of the L, which
    // is the south-west of the bounding box, is open ground.
    expect(isInsideOutline(PARK_BOUNDS.west + 2, PARK_BOUNDS.south - 2)).toBe(false)
    // While both ends of both arms are park.
    expect(isInsideOutline(CANAL_ARM_WEST + 3, CANAL_EDGE_Z + 3)).toBe(true)
    expect(isInsideOutline(parkEastEdgeAt(WALKWAY_ARM_SOUTH - 6) - 6, WALKWAY_ARM_SOUTH - 6)).toBe(
      true,
    )
  })

  it('NEGATIVE CONTROL: the same test fails on a rectangle', () => {
    // If the outline ever silently becomes its own bounding box, the solidity
    // assertion above has to catch it. This proves it would.
    const boxed: P[] = [
      [PARK_BOUNDS.west, PARK_BOUNDS.north],
      [PARK_BOUNDS.east, PARK_BOUNDS.north],
      [PARK_BOUNDS.east, PARK_BOUNDS.south],
      [PARK_BOUNDS.west, PARK_BOUNDS.south],
    ]
    expect(shoelace(boxed) / shoelace(convexHull(boxed))).toBeGreaterThan(0.99)
    // ... and so does a merely-wobbly rectangle, which is the sneakier failure.
    const wobbly: P[] = []
    for (let i = 0; i < 80; i++) {
      const t = (i / 80) * 4
      const wob = 1.4 + Math.sin(i * 0.7)
      if (t < 1) wobbly.push([PARK_BOUNDS.west + t * 38, PARK_BOUNDS.north + wob])
      else if (t < 2) wobbly.push([PARK_BOUNDS.east - wob, PARK_BOUNDS.north + (t - 1) * 119])
      else if (t < 3) wobbly.push([PARK_BOUNDS.east - (t - 2) * 38, PARK_BOUNDS.south - wob])
      else wobbly.push([PARK_BOUNDS.west + wob, PARK_BOUNDS.south - (t - 3) * 119])
    }
    expect(shoelace(wobbly) / shoelace(convexHull(wobbly))).toBeGreaterThan(0.9)
  })

  it('has two arms, one on the canal and one on the walkway, and reports their size', () => {
    const canal = canalArmReport()
    const walkway = walkwayArmReport()
    // Both arms exist and both are longer than they are deep, which is what
    // makes each an arm rather than a block.
    expect(canal.length).toBeGreaterThan(canal.meanDepth)
    expect(walkway.length).toBeGreaterThan(walkway.meanDepth * 3)
    // Depth stays between the floor the brief's furniture needs and the cap
    // the arms are drawn to, everywhere along both runs.
    for (const arm of [canal, walkway]) {
      expect(arm.minDepth).toBeGreaterThanOrEqual(MIN_ARM_DEPTH - 2)
      expect(arm.maxDepth).toBeLessThanOrEqual(ARM_DEPTH + 2.5)
    }
    // The canal arm runs along the bank, east to the bridge-foot corner.
    expect(CANAL_ARM_EAST).toBeCloseTo(parkEastEdgeAt(CANAL_EDGE_Z), 6)
    expect(CANAL_ARM_EAST - CANAL_ARM_WEST).toBeGreaterThan(20)
  })

  it('bends: no long straight run, no right angle, rounded corners', () => {
    // No run of boundary holds one bearing for more than this, so no edge
    // reads as drawn with a ruler.
    expect(longestStraightRun(PARK_OUTLINE)).toBeLessThan(14)
    const turns = vertexTurns(PARK_OUTLINE)
    // NO SHARP RIGHT ANGLES anywhere — the brief's own words. A corner within
    // 12 degrees of square is a corner somebody drew rather than grew.
    const square = turns.filter((t) => t.turn > 78 && t.turn < 102)
    expect(square, `right-angled corners: ${square.map((t) => t.turn.toFixed(1)).join(', ')}`)
      .toEqual([])
    // Nothing doubles back on itself either.
    expect(Math.max(...turns.map((t) => t.turn))).toBeLessThan(120)
    // UNEVEN WIDTHS: the walkway arm's depth varies by metres along its run,
    // rather than holding one width like a corridor.
    const walkway = walkwayArmReport()
    expect(walkway.maxDepth - walkway.minDepth).toBeGreaterThan(4)
  })

  it('keeps 15 m of open ground outside the tree\'s hanging lights', () => {
    /*
     * THE ONE MEASURED NUMBER IN THE CONTRACT, measured here rather than
     * trusted: the furthest bulb in the built rig, as a radius from the trunk.
     * `TREE_LIGHT_REACH` is the lit crown's half-spread, and the whole
     * clearance hangs off it being an upper bound on where the lights get to.
     */
    let seed = 20231218
    const rng = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
    const rig = buildLights(rng)
    let furthest = 0
    for (let i = 0; i < rig.positions.length; i += 3) {
      furthest = Math.max(furthest, Math.hypot(rig.positions[i], rig.positions[i + 2]))
    }
    expect(furthest).toBeGreaterThan(30) // the rig really is a wide one
    expect(
      furthest,
      `the rig reaches ${furthest.toFixed(2)} m, past the ${TREE_LIGHT_REACH} m the park keeps clear of`,
    ).toBeLessThanOrEqual(TREE_LIGHT_REACH)

    // Now the clearance itself, against the finished polygon rather than
    // against the circle it was generated from.
    expect(TREE_KEEPOUT_RADIUS).toBeCloseTo(TREE_LIGHT_REACH + TREE_LIGHT_CLEARANCE, 6)
    let closest = Number.POSITIVE_INFINITY
    for (const p of PARK_OUTLINE) closest = Math.min(closest, distanceToTrunk(p[0], p[1]))
    expect(
      closest - furthest,
      `the park comes within ${(closest - furthest).toFixed(2)} m of the lights`,
    ).toBeGreaterThanOrEqual(TREE_LIGHT_CLEARANCE)
    // The tree is OUTSIDE the park, on open ground, in the inside corner.
    expect(isInsideOutline(TREE.x, TREE.z)).toBe(false)
    // Clear all ROUND, not just on one bearing: sixteen bearings off the trunk.
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2
      const r = furthest + TREE_LIGHT_CLEARANCE - 0.5
      expect(
        isInsideOutline(TREE.x + Math.cos(a) * r, TREE.z + Math.sin(a) * r),
        `park found ${r.toFixed(1)} m off the trunk on bearing ${((a * 180) / Math.PI).toFixed(0)}`,
      ).toBe(false)
    }
  })

  it('leaves the bank facing the Pappanji open to stand and watch on', () => {
    // Two separate strips of open ground, and the brief asks for both.
    //
    // ALONG the bank: the park's north edge is PARK_NORTH_LIMIT, which is the
    // canal's south edge plus a 5.2 m berm, so there is standing room the whole
    // length of the arm without the park giving any up.
    const bankWorld = parkToWorld(0, CANAL_EDGE_Z)[1]
    expect(bankWorld).toBeCloseTo(PARK_NORTH_LIMIT, 6)
    for (let x = CANAL_ARM_WEST; x <= CANAL_ARM_EAST; x += 2) {
      expect(isInsideOutline(x, CANAL_EDGE_Z - 1)).toBe(false)
    }
    // AND short of the effigy: the arm stops well east of it, so the ground
    // facing the Pappanji is a place to stand back in, not a hedge.
    expect(CANAL_ARM_WEST - PAPPANJI_X).toBeGreaterThanOrEqual(20)
    for (let z = CANAL_EDGE_Z; z <= CANAL_EDGE_Z + ARM_DEPTH; z += 2) {
      expect(isInsideOutline(PAPPANJI_X + 10, z)).toBe(false)
    }
  })

  it('stands on level, dry land, nothing floating or sinking', () => {
    // Every vertex, and a 3 m lattice over the whole interior, has to be on
    // land the crowd's own surface query answers for, at the one height.
    let samples = 0
    for (const p of PARK_OUTLINE) {
      const w = parkToWorld(p[0], p[1])
      expect(standingSurfaceY(w[0], w[1]), `outline vertex (${p[0]}, ${p[1]}) is not on land`)
        .toBe(PARK_GROUND_Y)
    }
    for (let x = PARK_BOUNDS.west; x <= PARK_BOUNDS.east; x += 3) {
      for (let z = PARK_BOUNDS.north; z <= PARK_BOUNDS.south; z += 3) {
        if (!isInsideOutline(x, z)) continue
        const w = parkToWorld(x, z)
        expect(standingSurfaceY(w[0], w[1]), `park ground at (${x}, ${z}) is not land`)
          .toBe(PARK_GROUND_Y)
        samples++
      }
    }
    expect(samples).toBeGreaterThan(100)
  })

  it('stays clear of the bridge approach, so nothing of it crosses the deck', () => {
    /*
     * The park's hedge used to run straight across this. Derived from the
     * bridge's own published approach rather than from a measured x: the
     * corridor a person walks down to reach the deck is the deck's width
     * either side of BRIDGE[0], the whole length of the apron.
     */
    const corridorHalf = 8
    const apronFrom = BRIDGE[1] + deckLength(DEFAULT_SPAN) / 2
    const apronTo = apronFrom + APPROACH_LENGTH + 6
    for (let wz = apronFrom; wz <= apronTo; wz += 1) {
      for (let wx = BRIDGE[0] - corridorHalf; wx <= BRIDGE[0] + corridorHalf; wx += 1) {
        const [x, z] = worldToPark(wx, wz)
        expect(
          isInsideOutline(x, z, -0.5),
          `the park reaches the bridge approach at world (${wx}, ${wz})`,
        ).toBe(false)
      }
    }
  })

  it('puts the three gates the brief asks for on the outline', () => {
    expect(PARK_GATES.map((g) => g.id)).toEqual(['gate-corner', 'gate-tree', 'gate-far'])
    for (const gate of PARK_GATES) {
      // On the boundary, and the way in actually leads in.
      const inside = isInsideOutline(
        gate.x + Math.cos(gate.into) * 2.5,
        gate.z + Math.sin(gate.into) * 2.5,
      )
      expect(inside, `${gate.id} does not open into the park`).toBe(true)
      const outside = isInsideOutline(
        gate.x - Math.cos(gate.into) * 2.5,
        gate.z - Math.sin(gate.into) * 2.5,
      )
      expect(outside, `${gate.id} opens onto more park, not onto the way in`).toBe(false)
    }
    const corner = PARK_GATES[0]
    const walk = Math.hypot(
      corner.x - BRIDGE_FOOT_TREE_SIDE[0],
      corner.z - BRIDGE_FOOT_TREE_SIDE[1],
    )
    expect(walk, `the corner gate is ${walk.toFixed(1)} m from the bridge foot`).toBeLessThan(18)
    const tree = PARK_GATES[1]
    // The tree gate sits on the nearest point of the outline to the trunk,
    // which is the keep-out arc itself plus whatever the bend and the corner
    // rounding put between them — a couple of metres, never less than nothing.
    const reach = distanceToTrunk(tree.x, tree.z)
    expect(reach).toBeGreaterThanOrEqual(TREE_KEEPOUT_RADIUS)
    expect(reach, `the tree gate stands ${reach.toFixed(1)} m out, not on the arc`)
      .toBeLessThan(TREE_KEEPOUT_RADIUS + 5)
    expect(PARK_GATES[2].z).toBeGreaterThan(WALKWAY_ARM_SOUTH - 8)
  })

  it('tracks its dials: a different clearance draws a different L', () => {
    /*
     * The one thing that must not happen to this module is the outline
     * becoming a stored table while `TREE_LIGHT_CLEARANCE` and `ARM_DEPTH`
     * stay as decoration. Rebuild with a bigger keep-out and the park has to
     * get smaller; the day this passes with both the same, the dials are dead.
     */
    const tighter = buildParkOutline(TREE_KEEPOUT_RADIUS + 11)
    expect(shoelace(tighter)).toBeLessThan(parkArea())
    let closest = Number.POSITIVE_INFINITY
    for (const p of tighter) closest = Math.min(closest, distanceToTrunk(p[0], p[1]))
    expect(closest).toBeGreaterThan(TREE_KEEPOUT_RADIUS + 1)
  })
})
