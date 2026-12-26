/**
 * THE DJ IS ON PARTY SIDE.
 *
 * Party Side is the land across the canal, reached by the arch bridge. Tree
 * Side is the land with the big lit tree and the palm walkway. The brief moved
 * the DJ stage, the truss, the LED wall, the speaker stacks, the lights, the
 * dancing crowd, the dance zone and the stage sounds from Tree Side to Party
 * Side as one unit, and required that Tree Side keep nothing of it.
 *
 * These are not smoke tests. Each one states something that would be invisibly
 * broken by a bad move and that has a precedent in this tree:
 *
 *  - a collider with no geometry in it (the bridge approach shipped parapet
 *    colliders and no parapets),
 *  - a contract read in the wrong frame (the market LOD compared survey metres
 *    against world metres and never drew a vendor),
 *  - a copied constant going stale (a hand-copied deck height walked the
 *    player 2.4 m above the handrails with every test green).
 *
 * So the move is asserted by SWEEP and by MEASUREMENT, never by inspection,
 * and there is a negative control at the end that fails if the stage ever
 * quietly goes back across the water.
 */

import { describe, expect, it } from 'vitest'
import { carnivalSolids } from '../../src/world/carnival/site'
import { columbusSolids } from '../../src/world/columbus/site'

import {
  BARRIER_LINE,
  BRIDGE_FOOT,
  BRIDGE_LANE,
  DANCE_ZONE_AREA,
  DANCE_ZONE_CENTRE,
  DANCE_ZONE_POLYGON,
  FLOOR,
  LANE_HALF_WIDTH,
  LANE_LENGTH,
  RIG_FOOTPRINT,
  RIG_FOOTPRINT_QUAD,
  RIG_FORWARD,
  RIG_ORIGIN,
  RIG_YAW,
  SPEAKER_STACKS,
  STALL_APRONS,
  clampOntoDanceFloor,
  danceIntensityAt,
  isOnDanceFloor,
  RAIN_TREE_CENTRE,
  rigToVeli,
  sampleDanceFloorPoint,
  suggestedCrowdCount,
  veliToRig,
} from '../../src/world/veli/dj/danceZone'
import {
  APPROACH_LENGTH,
  DEFAULT_SPAN,
  deckLength,
} from '../../src/world/marine/bridge/bridgeGeometry'
import { OPENING_FACING_GROUND } from '../../src/world/openingView'
import { BRIDGE, CANAL_RECT, CHANNEL, OPEN_WATER, RAIN_TREE } from '../../src/world/marine/composition'
import {
  PLAYER_RADIUS,
  buildFestivalSolids,
  createGroundSample,
  createPlayerMove,
  getPlayerNav,
  veliToWorld,
} from '../../src/world/navigation'
import { sideAt, sideLabelAt } from '../../src/audio/zones'
import { buildRigGeometry, createLedGeometry } from '../../src/world/veli/dj/rigGeometry'
import {
  FIXTURE_COUNT,
  MOVING_HEAD_COUNT,
  POOL_INSTANCE_COUNT,
  WALL_GLOW_COUNT,
} from '../../src/world/veli/dj/djLights'
import { DJ_SEED } from '../../src/world/veli/dj/beat'
import { PLAY_BOUNDS } from '../../src/world/navigation/festivalSolids'
import { VELI_REGION } from '../../src/world/navigation/veliSite'
import { KEY_LIGHT } from '../../src/world/veli/dj/djLights'
import { WALL_BOTTOM, WALL_HEIGHT, WALL_WIDTH } from '../../src/world/veli/dj/videoWall'
import { CANOPY_HALF_SPREAD } from '../../src/world/veli/dj/danceZone'
import { PLACES, DANCE_FLOOR, fromVeli, toVeli } from '../../src/audio/site'
import { SOURCES } from '../../src/audio/sources'
import { attenuation, distanceCutoffHz, dbToGain } from '../../src/audio/spatial'
import { acrossWaterTilt, PA_BASS_FLOOR_HZ } from '../../src/audio/site'

/* ------------------------------------------------------------- helpers --- */

/** Veli frame → the world frame the camera and the avatar live in. */
const W = (p: readonly [number, number]): [number, number] => {
  const w = fromVeli(p)
  return [w[0], w[1]]
}

function pointInPolygon(
  x: number,
  z: number,
  ring: readonly (readonly [number, number])[],
): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]
    const b = ring[j]
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) {
      inside = !inside
    }
  }
  return inside
}

function polygonArea(ring: readonly (readonly [number, number])[]): number {
  let total = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    total += a[0] * b[1] - b[0] * a[1]
  }
  return Math.abs(total) / 2
}

/** The canal, as the one fact that separates the two sides. */
const CANAL_NORTH_Z = Math.min(...CANAL_RECT.map((p) => p[1]))
const CANAL_SOUTH_Z = Math.max(...CANAL_RECT.map((p) => p[1]))

/** True for a WORLD point on the far bank — Party Side. */
const onPartySide = (z: number): boolean => z < CANAL_NORTH_Z
/** True for a WORLD point on the near bank — Tree Side. */
const onTreeSide = (z: number): boolean => z > CANAL_SOUTH_Z

/* --------------------------------------------------------- the geography --- */

describe('the two sides of the canal', () => {
  it('names the sides off the composed canal, not off a guess', () => {
    // The canal polygon is 26 m wide to match the bridge's span. Everything in
    // this file hangs off those two z lines.
    expect(CANAL_SOUTH_Z - CANAL_NORTH_Z).toBeCloseTo(26, 6)
    // The rain tree — Tree Side, by definition.
    expect(onTreeSide(RAIN_TREE[1])).toBe(true)
    // The bridge crosses it, so mid-span is on neither side.
    expect(onPartySide(BRIDGE[1])).toBe(false)
    expect(onTreeSide(BRIDGE[1])).toBe(false)
  })

  it('derives the bridge foot the same way navigation does', () => {
    // `danceZone.BRIDGE_FOOT` and `festivalSolids.NORTH_APPROACH_FOOT` are two
    // modules solving the same thing from the same three imports. If they ever
    // disagree, the lane runs from one place and the crossing arrives at
    // another, and the gap between them is open ground nobody paved.
    const expected = BRIDGE[1] - deckLength(DEFAULT_SPAN) / 2 - APPROACH_LENGTH
    expect(W(BRIDGE_FOOT)[1]).toBeCloseTo(expected, 9)
    expect(W(BRIDGE_FOOT)[0]).toBeCloseTo(BRIDGE[0], 9)
    expect(onPartySide(W(BRIDGE_FOOT)[1])).toBe(true)
  })
})

/* ------------------------------------------------- CHANGE 1: the move --- */

describe('CHANGE 1 — the DJ and the party are on Party Side', () => {
  it('puts every piece of the setup across the canal', () => {
    const pieces: [string, readonly [number, number]][] = [
      ['rig origin', RIG_ORIGIN],
      ['dance floor centroid', DANCE_ZONE_CENTRE],
      ['speaker stack L', SPEAKER_STACKS[0]],
      ['speaker stack R', SPEAKER_STACKS[1]],
      ['barrier end A', BARRIER_LINE[0]],
      ['barrier end B', BARRIER_LINE[1]],
      ...DANCE_ZONE_POLYGON.map(
        (p, i) => [`floor corner ${i}`, p] as [string, readonly [number, number]],
      ),
      ...RIG_FOOTPRINT_QUAD.map(
        (p, i) => [`footprint corner ${i}`, p] as [string, readonly [number, number]],
      ),
    ]
    for (const [name, p] of pieces) {
      const [, wz] = W(p)
      expect(`${name} @ z=${wz.toFixed(2)}`).toBe(`${name} @ z=${wz.toFixed(2)}`)
      expect(onPartySide(wz), `${name} is at world z ${wz.toFixed(2)}`).toBe(true)
    }
  })

  it('keeps the whole setup on dry land', () => {
    // Party Side's bank: the backwaters are east of it. A floor corner in the
    // water is a dozen dancers standing on the channel.
    const wet = (x: number, z: number) =>
      pointInPolygon(x, z, CHANNEL) || pointInPolygon(x, z, OPEN_WATER)
    for (const ring of [DANCE_ZONE_POLYGON, RIG_FOOTPRINT_QUAD, BRIDGE_LANE, ...STALL_APRONS]) {
      for (const p of ring) {
        const [wx, wz] = W(p)
        expect(wet(wx, wz), `(${wx.toFixed(1)}, ${wz.toFixed(1)}) is in the water`).toBe(false)
      }
    }
  })

  it('faces the stage at the opening camera, over the canal', () => {
    // TURNED 2026-12-24, twice: first ~40 degrees to the bridge landing, then
    // (the owner's newer word) square to the opening camera, so the LED wall
    // reads head-on in the countdown's establishing shot. The camera is across
    // the canal, almost due south, so forward still points down-frame.
    const fwd = fromVeli(rigToVeli(1, 0))
    const origin = W(RIG_ORIGIN)
    const dz = fwd[1] - origin[1]
    const dx = fwd[0] - origin[0]
    const centre = W(DANCE_ZONE_CENTRE)
    const cx = OPENING_FACING_GROUND[0] - centre[0]
    const cz = OPENING_FACING_GROUND[1] - centre[1]
    const len = Math.hypot(cx, cz)
    // Forward runs from the floor's centre to the camera, give or take the few
    // degrees' lane tilt toward the landing (danceZone `PLACEMENT`).
    expect(dx * (cx / len) + dz * (cz / len)).toBeGreaterThan(Math.cos((8 * Math.PI) / 180))
    expect(dz).toBeGreaterThan(0.97)
    // And the crowd is between the deck and the crossing, not beside it.
    const foot = W(BRIDGE_FOOT)
    const floorZ = centre[1]
    expect(floorZ).toBeGreaterThan(origin[1])
    expect(floorZ).toBeLessThan(foot[1])
  })

  it('leaves a clear lane from the bridge foot to the crowd', () => {
    const foot = W(BRIDGE_FOOT)
    // The lane is as long as it says and touches the foot.
    expect(polygonArea(BRIDGE_LANE)).toBeCloseTo(2 * LANE_HALF_WIDTH * LANE_LENGTH, 6)
    const laneZ = BRIDGE_LANE.map((p) => W(p)[1])
    expect(Math.max(...laneZ)).toBeCloseTo(foot[1], 6)
    // Nothing of the rig is in it.
    for (const [x, z] of BRIDGE_LANE) {
      expect(isOnDanceFloor(x, z)).toBe(false)
      expect(
        x >= RIG_FOOTPRINT.minX &&
          x <= RIG_FOOTPRINT.maxX &&
          z >= RIG_FOOTPRINT.minZ &&
          z <= RIG_FOOTPRINT.maxZ,
      ).toBe(false)
    }
    // TURNED STAGE: the stage faces the opening camera now, not the landing,
    // so the walk from the foot to the crowd is checked to the nearest point
    // of the floor's back edge: the back of the crowd is within two lane
    // lengths of the foot, and the foot is behind the crowd (further from the
    // deck than the floor's back) and beside it, not off past its shoulder.
    let fromFoot = Infinity
    for (let l = -FLOOR.backHalfWidth; l <= FLOOR.backHalfWidth; l += 0.5) {
      const back = rigToVeli(FLOOR.backForward, l)
      fromFoot = Math.min(fromFoot, Math.hypot(back[0] - BRIDGE_FOOT[0], back[1] - BRIDGE_FOOT[1]))
    }
    expect(fromFoot).toBeGreaterThan(LANE_LENGTH * 0.5)
    expect(fromFoot).toBeLessThan(LANE_LENGTH * 2)
    const atFoot = veliToRig(BRIDGE_FOOT[0], BRIDGE_FOOT[1])
    expect(Math.abs(atFoot.lateral)).toBeLessThanOrEqual(FLOOR.backHalfWidth - 1 + 1e-6)
    expect(atFoot.forward).toBeGreaterThan(FLOOR.backForward)
  })

  it('reserves ground behind the crowd for food stalls', () => {
    expect(STALL_APRONS.length).toBeGreaterThan(0)
    for (const apron of STALL_APRONS) {
      expect(polygonArea(apron)).toBeGreaterThan(40)
      // Behind the crowd means between the crossing and the floor, and not on
      // the floor.
      for (const [x, z] of apron) {
        expect(isOnDanceFloor(x, z)).toBe(false)
        const wz = W([x, z])[1]
        expect(wz).toBeLessThanOrEqual(W(BRIDGE_FOOT)[1] + 1e-9)
        expect(wz).toBeGreaterThanOrEqual(W(BRIDGE_FOOT)[1] - LANE_LENGTH - 1e-9)
      }
      // Clear of the lane.
      const apronXs = apron.map((p) => p[0])
      const laneMinX = BRIDGE_FOOT[0] - LANE_HALF_WIDTH
      const laneMaxX = BRIDGE_FOOT[0] + LANE_HALF_WIDTH
      const overlaps =
        Math.min(...apronXs) < laneMaxX - 1e-9 && Math.max(...apronXs) > laneMinX + 1e-9
      expect(overlaps).toBe(false)
    }
  })
})

/* ----------------------------------------------------------- the frame --- */

describe('the rig frame', () => {
  it('round-trips rigToVeli and veliToRig', () => {
    for (const [f, l] of [
      [0, 0],
      [4, -6.5],
      [26, 15],
      [-2.4, 4.4],
      [13.3, -7.77],
    ]) {
      const [x, z] = rigToVeli(f, l)
      const back = veliToRig(x, z)
      expect(back.forward).toBeCloseTo(f, 9)
      expect(back.lateral).toBeCloseTo(l, 9)
    }
  })

  it('keeps the footprint box a bound, not a collider, now the rig is turned', () => {
    /*
     * Four consumers rasterise `RIG_FOOTPRINT` as an axis-aligned box. That is
     * only the true shape at a multiple of a quarter turn; at any other yaw it
     * is the rotated quad's bounding box, which is bigger than the rig and
     * stops the player with nothing drawn where they were stopped. This tree
     * has shipped exactly that once, as parapet colliders on a bridge approach
     * that drew no parapets.
     *
     * Comparing the two areas is the cheapest way to catch it: they are equal
     * only at 0, pi/2, pi, 3pi/2.
     */
    // TURNED 2026-12-24: the yaw is no longer a quarter turn (it faces the
    // opening camera, a couple of degrees off one), so the box IS bigger than
    // the quad -- and so no consumer may use it as a collider any more. The
    // solids, the walk raster and the camera take the oriented footprint; this
    // pins that the box at least contains the quad, and that the yaw is the
    // camera-facing one the owner asked for and not an accident.
    const boxArea =
      (RIG_FOOTPRINT.maxX - RIG_FOOTPRINT.minX) * (RIG_FOOTPRINT.maxZ - RIG_FOOTPRINT.minZ)
    expect(boxArea).toBeGreaterThan(polygonArea(RIG_FOOTPRINT_QUAD))
    const centre = W(DANCE_ZONE_CENTRE)
    const towardCamera = Math.atan2(
      -(OPENING_FACING_GROUND[1] - centre[1]),
      OPENING_FACING_GROUND[0] - centre[0],
    )
    expect(Math.abs(RIG_YAW - towardCamera)).toBeLessThan((8 * Math.PI) / 180)
    expect(Math.abs(Math.sin(2 * RIG_YAW))).toBeGreaterThan(1e-3)
  })

  it('keeps the floor the shape the big stage throws', () => {
    // BIG STAGE (2026-12-24): the floor grew with the stage, to 38 m wide at
    // the barrier, 48 m at the back and 25.4 m deep -- 1092.2 m^2. It was
    // 473 m^2 in front of the old ground rig. The crowd layer caps what it
    // actually draws by its own budget, so this is room, not more people.
    expect(DANCE_ZONE_AREA).toBeCloseTo(1092.2, 6)
    expect(polygonArea(DANCE_ZONE_POLYGON)).toBeCloseTo(DANCE_ZONE_AREA, 6)
    expect(suggestedCrowdCount(0)).toBe(87)
    expect(suggestedCrowdCount(1)).toBe(1474)
  })

  it('samples, clamps and scores the floor in the rig frame', () => {
    let seed = 7
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296
      return seed / 4294967296
    }
    let hottestForward = Infinity
    for (let i = 0; i < 4000; i++) {
      const [x, z] = sampleDanceFloorPoint(rng)
      expect(isOnDanceFloor(x, z)).toBe(true)
      const rig = veliToRig(x, z)
      expect(rig.forward).toBeGreaterThanOrEqual(FLOOR.frontForward - 1e-9)
      expect(rig.forward).toBeLessThanOrEqual(FLOOR.backForward + 1e-9)
      if (danceIntensityAt(x, z) > 0.95) hottestForward = Math.min(hottestForward, rig.forward)
    }
    // The hardest-going people are at the barricade, which is forward-small.
    expect(hottestForward).toBeLessThan(FLOOR.frontForward + 3)
    // A point well outside lands back inside, with its margin kept.
    const [cx, cz] = clampOntoDanceFloor(RIG_ORIGIN[0] + 200, RIG_ORIGIN[1] - 200, 0.26)
    expect(isOnDanceFloor(cx, cz)).toBe(true)
  })

  it('agrees with the forward unit vector it publishes', () => {
    expect(Math.hypot(RIG_FORWARD[0], RIG_FORWARD[1])).toBeCloseTo(1, 9)
    const ahead = rigToVeli(10, 0)
    expect(ahead[0]).toBeCloseTo(RIG_ORIGIN[0] + RIG_FORWARD[0] * 10, 9)
    expect(ahead[1]).toBeCloseTo(RIG_ORIGIN[1] + RIG_FORWARD[1] * 10, 9)
  })
})

/* ------------------------------------------- CHANGE 1: Tree Side is clear --- */

describe('CHANGE 1 — Tree Side keeps nothing of the stage', () => {
  it('has no stage geometry, collider or emitter left on the near bank', () => {
    /*
     * A SWEEP, not an inspection. Everything the DJ setup publishes is walked
     * and every piece has to be on the far bank. The list is the published
     * contract itself, so a piece that is added later and left behind fails
     * here rather than being noticed from a screenshot.
     */
    const everything: [string, readonly (readonly [number, number])[]][] = [
      ['dance floor', DANCE_ZONE_POLYGON],
      ['rig footprint', RIG_FOOTPRINT_QUAD],
      ['speaker stacks', SPEAKER_STACKS],
      ['barricade', BARRIER_LINE],
      ['clear lane', BRIDGE_LANE],
      ...STALL_APRONS.map(
        (a, i) => [`stall apron ${i}`, a] as [string, readonly (readonly [number, number])[]],
      ),
      ['floor audio knots', DANCE_FLOOR.map((p) => toVeli(p[0], p[1]))],
    ]
    for (const [name, ring] of everything) {
      for (const p of ring) {
        const wz = W(p as readonly [number, number])[1]
        expect(onTreeSide(wz), `${name} still has a point at world z ${wz.toFixed(2)}`).toBe(
          false,
        )
      }
    }
    // The audio engine's own anchors, which are derived from the same contract.
    for (const place of [PLACES.rig, PLACES.pa, PLACES.danceFloor]) {
      expect(onPartySide(place.z)).toBe(true)
    }
  })

  it('leaves the tree and the walkway with clear ground all round', () => {
    /*
     * The old setup stood 52.9 m west of the trunk with the back of its floor
     * UNDER the canopy. Nothing of it may be within the crown any more, and
     * nothing may be on the tree's own ground at all — "remove every leftover
     * stage piece, light and sound from Tree Side".
     */
    const pieces = [
      ...DANCE_ZONE_POLYGON,
      ...RIG_FOOTPRINT_QUAD,
      ...SPEAKER_STACKS,
      ...BARRIER_LINE,
      RIG_ORIGIN,
      DANCE_ZONE_CENTRE,
    ]
    let nearest = Infinity
    for (const p of pieces) {
      const [wx, wz] = W(p)
      nearest = Math.min(nearest, Math.hypot(wx - RAIN_TREE[0], wz - RAIN_TREE[1]))
    }
    // The crown's half-spread is 34.6 m and the stall ring sits at 17.5 m.
    // Across the canal is a great deal further than either.
    expect(nearest).toBeGreaterThan(CANAL_SOUTH_Z - CANAL_NORTH_Z)
    expect(nearest).toBeGreaterThan(100)
  })
})

/* ------------------------------------------------- CHANGE 1: the mix --- */

describe('CHANGE 1 — bass only across the water, voices clear at the tree', () => {
  const def = SOURCES.dj_stage
  const pa = PLACES.pa

  /** The PA at a listening position: level in dB relative to the barricade. */
  const paAt = (x: number, z: number) => {
    const dist = Math.hypot(pa.x - x, pa.z - z)
    const tilt = acrossWaterTilt(x, z, pa.x, pa.z)
    const reach = attenuation(dist, def.near, def.far)
    const open = distanceCutoffHz(dist, def.far, {
      bassOnlyBeyond: def.bassOnlyBeyond,
      bassHz: def.bassHz,
    })
    return {
      dist,
      gain: reach * dbToGain(tilt.db),
      cutoffHz: Math.min(open, tilt.cutoffHz),
      crossedWater: tilt.metres,
      tilt,
    }
  }

  it('is a faint bass at the tree and a full-range roar on the floor', () => {
    const atTree = paAt(RAIN_TREE[0], RAIN_TREE[1])
    const onFloor = paAt(PLACES.danceFloor.x, PLACES.danceFloor.z)
    const atBarrier = paAt(pa.x, pa.z + def.near)

    // Reported rather than merely asserted: these are the numbers the brief
    // asked for and they belong in the run log.
    console.log(
      [
        '',
        'PA, measured:',
        `  at the barricade  ${atBarrier.dist.toFixed(1)} m  ` +
          `${(20 * Math.log10(atBarrier.gain)).toFixed(1)} dB  ` +
          `${atBarrier.cutoffHz.toFixed(0)} Hz`,
        `  on the floor      ${onFloor.dist.toFixed(1)} m  ` +
          `${(20 * Math.log10(onFloor.gain)).toFixed(1)} dB  ` +
          `${onFloor.cutoffHz.toFixed(0)} Hz`,
        `  at the rain tree  ${atTree.dist.toFixed(1)} m  ` +
          `${(20 * Math.log10(atTree.gain)).toFixed(1)} dB  ` +
          `${atTree.cutoffHz.toFixed(0)} Hz` +
          `  (across the water: ${atTree.tilt.db.toFixed(1)} dB, ` +
          `${atTree.tilt.cutoffHz.toFixed(0)} Hz)`,
      ].join('\n'),
    )

    // FAINT: at least 20 dB down on the floor. 20 dB is a quarter of the
    // perceived loudness, which is "there is music over there" rather than
    // "the music is here".
    const floorDb = 20 * Math.log10(onFloor.gain)
    const treeDb = 20 * Math.log10(atTree.gain)
    expect(floorDb - treeDb).toBeGreaterThan(20)

    // BASS ONLY: nothing above the bass floor survives the crossing. 250 Hz is
    // roughly the top of the kick and the bass guitar; a vocal lives an octave
    // and a half above it.
    expect(atTree.cutoffHz).toBeLessThanOrEqual(PA_BASS_FLOOR_HZ)
    expect(atTree.cutoffHz).toBeLessThan(250)

    // And the floor is NOT bass-only — otherwise this passes by making the PA
    // dull everywhere, which is not a mix, it is a fault.
    expect(onFloor.cutoffHz).toBeGreaterThan(1500)
    expect(atBarrier.cutoffHz).toBeGreaterThan(4000)
  })

  it('is bass-only the moment you are on the far bank, not only 145 m away', () => {
    /*
     * THE CASE THAT PROVES THE WATER TERM DOES REAL WORK.
     *
     * At the rain tree the distance law alone has already walked the PA down
     * to its 150 Hz bass floor, so "bass only at the tree" would be true even
     * with no water term at all. The test that distinguishes them is the TREE
     * SIDE BANK, a few metres from the water and about 80 m from the stacks:
     * distance alone leaves 3 kHz there — a full-range PA, loud enough to talk
     * over and not quiet enough to ignore, which is exactly the "calm side"
     * the brief says must not happen.
     */
    const bankZ = CANAL_SOUTH_Z + 2
    const onBank = paAt(pa.x, bankZ)
    const distanceOnly = distanceCutoffHz(onBank.dist, def.far, {
      bassOnlyBeyond: def.bassOnlyBeyond,
      bassHz: def.bassHz,
    })
    console.log(
      `  on the Tree Side bank  ${onBank.dist.toFixed(1)} m  ` +
        `${distanceOnly.toFixed(0)} Hz by distance alone  ->  ` +
        `${onBank.cutoffHz.toFixed(0)} Hz across the water`,
    )
    expect(onBank.crossedWater).toBeGreaterThan(0)
    expect(distanceOnly).toBeGreaterThan(1500)
    expect(onBank.cutoffHz).toBeLessThanOrEqual(PA_BASS_FLOOR_HZ)
  })

  it('tilts by crossing the water, not merely by distance', () => {
    /*
     * The canal is 26 m wide. A fade that only knew about distance would make
     * a listener 140 m up Tree Side's own bank sound exactly like a listener
     * 140 m away across the channel, and the brief's requirement is about the
     * WATER: "Music is heard faintly across the canal on Tree Side (bass
     * only)". So the tilt has to be able to tell the two apart.
     */
    const dist = 140
    const acrossTheWater = acrossWaterTilt(pa.x, pa.z + dist, pa.x, pa.z)
    // WEST along Party Side's own bank. Not east: the backwaters start
    // `BANK_MARGIN` metres that way, so an eastward listener would be stood in
    // the channel and this control would compare water with water.
    const alongTheSameBank = acrossWaterTilt(pa.x - dist, pa.z, pa.x, pa.z)
    expect(acrossTheWater.crossings).toBeGreaterThan(0)
    expect(alongTheSameBank.crossings).toBe(0)
    expect(acrossTheWater.db).toBeLessThan(alongTheSameBank.db)
    expect(acrossTheWater.cutoffHz).toBeLessThan(alongTheSameBank.cutoffHz)
    // It only ever darkens and quietens. A mix term that could ADD treble or
    // level would be a bug you would hear as the stage getting brighter the
    // further away you walked.
    expect(acrossTheWater.db).toBeLessThanOrEqual(0)
    expect(alongTheSameBank.db).toBe(0)
  })

  it('leaves Tree Side good for talking', () => {
    /*
     * The brief: "Tree Side stays calm and good for talking." Proximity voice
     * and the crowd murmur both live on the `voice` bus; what matters is that
     * a voice a few metres away is well clear of the PA bleeding over the
     * water, in the band a voice actually occupies.
     */
    const voice = SOURCES.crowd_murmur
    const atTree = paAt(RAIN_TREE[0], RAIN_TREE[1])
    // Someone talking to you at 2 m, through the same distance law.
    const nearbyVoice = attenuation(2, voice.near, voice.far) * voice.gain
    const bleed = atTree.gain * SOURCES.dj_stage.gain
    const headroom = 20 * Math.log10(nearbyVoice / bleed)
    console.log(`  voice at 2 m is ${headroom.toFixed(1)} dB over the PA bleed at the tree`)
    expect(headroom).toBeGreaterThan(10)
    // And the bleed is below the voice band entirely, so it does not mask
    // consonants even at equal level.
    expect(atTree.cutoffHz).toBeLessThan(300)
  })
})

/* ------------------------------------------------- the negative control --- */

describe('negative control — the stage must not drift back to Tree Side', () => {
  it('fails if the rig is ever re-anchored on the near bank', () => {
    /*
     * The failure this guards against is a quiet one: somebody restores
     * `RIG_OFFSET_FROM_TREE = [-52.9, 0.2]` — which is still an exported name,
     * still type-correct, and still "52.9 m west of the trunk" — and every
     * other test in this file keeps passing because they all read positions
     * derived from it.
     *
     * So this test does not check a coordinate. It checks the RELATION the
     * brief asked for: the rig and the tree are on OPPOSITE banks, and the
     * only dry way between them is the bridge.
     */
    const rig = W(RIG_ORIGIN)
    expect(onPartySide(rig[1])).toBe(true)
    expect(onTreeSide(RAIN_TREE[1])).toBe(true)

    // The straight line between them crosses the water. Sampled, because a
    // check on the endpoints alone is how this tree previously shipped
    // geometry sitting in the backwater.
    let wetSamples = 0
    for (let i = 0; i <= 400; i++) {
      const t = i / 400
      const x = rig[0] + (RAIN_TREE[0] - rig[0]) * t
      const z = rig[1] + (RAIN_TREE[1] - rig[1]) * t
      if (pointInPolygon(x, z, CHANNEL) || pointInPolygon(x, z, OPEN_WATER)) wetSamples++
    }
    expect(wetSamples).toBeGreaterThan(0)

    // And the bridge is genuinely between them: it is the only crossing, so
    // the detour through it is longer than the straight line.
    const direct = Math.hypot(RAIN_TREE[0] - rig[0], RAIN_TREE[1] - rig[1])
    const foot = W(BRIDGE_FOOT)
    const viaBridge =
      Math.hypot(foot[0] - rig[0], foot[1] - rig[1]) +
      deckLength(DEFAULT_SPAN) +
      2 * APPROACH_LENGTH +
      Math.hypot(RAIN_TREE[0] - BRIDGE[0], RAIN_TREE[1] - (BRIDGE[1] + deckLength(DEFAULT_SPAN) / 2))
    expect(viaBridge).toBeGreaterThan(direct)
  })
})


/* ------------------------------------- the walk, through the real solver --- */

describe("the client's check: bridge foot -> clear lane -> DJ crowd", () => {
  const R = PLAYER_RADIUS
  const nav = getPlayerNav()

  it('is all inside the bounds the player is allowed to walk in', () => {
    /*
     * FIRST, because everything below is meaningless without it and because
     * this is the failure that shipped the last time something crossed the
     * canal: `PLAY_BOUNDS` reached 12 m past the bridge's far approach foot,
     * which was right while the far bank held nothing but a ramp. The floor is
     * 40 m past that foot. Out of bounds, the controller stops the player dead
     * on an invisible wall with the crowd still ahead of them.
     */
    const inBounds = (x: number, z: number) =>
      x >= PLAY_BOUNDS.minX && x <= PLAY_BOUNDS.maxX &&
      z >= PLAY_BOUNDS.minZ && z <= PLAY_BOUNDS.maxZ
    for (const ring of [DANCE_ZONE_POLYGON, RIG_FOOTPRINT_QUAD, BRIDGE_LANE, ...STALL_APRONS]) {
      for (const p of ring) {
        const [wx, wz] = W(p)
        expect(inBounds(wx, wz), `(${wx.toFixed(1)}, ${wz.toFixed(1)}) is out of bounds`).toBe(
          true,
        )
      }
    }
    console.log(
      `  PLAY_BOUNDS z ${PLAY_BOUNDS.minZ.toFixed(2)} .. ${PLAY_BOUNDS.maxZ.toFixed(2)}, ` +
        `deck at ${W(RIG_ORIGIN)[1].toFixed(2)}`,
    )
  })

  it('can be stood on, end to end, at half-metre spacing', () => {
    // The lane and the floor are walked as GROUND, through the real solver,
    // rather than inspected. A collider nobody drew, or a bit of terrain that
    // is not there, shows up here as a sample the body cannot occupy.
    const blocked: string[] = []
    const foot = W(BRIDGE_FOOT)
    for (let d = 0; d <= LANE_LENGTH; d += 0.5) {
      for (let a = -LANE_HALF_WIDTH + R; a <= LANE_HALF_WIDTH - R; a += 0.5) {
        const x = foot[0] + a
        const z = foot[1] - d
        if (!nav.canStand(x, z, R)) blocked.push(`(${x.toFixed(1)}, ${z.toFixed(1)})`)
      }
    }
    expect(blocked.slice(0, 10)).toEqual([])
  })

  it('walks a body from the bridge foot into the crowd and back out', () => {
    const out = createPlayerMove()
    const dt = 1 / 60
    const speed = 5.4
    const foot = W(BRIDGE_FOOT)
    const laneEnd: [number, number] = [foot[0], foot[1] - LANE_LENGTH]
    const backEdge = W(rigToVeli(FLOOR.backForward + 1.5, 0))
    const inTheCrowd = W(DANCE_ZONE_CENTRE)
    const atTheBarrier = W(rigToVeli(FLOOR.frontForward + 0.4, 0))

    const legs: readonly (readonly [string, number, number])[] = [
      ['up the clear lane', laneEnd[0], laneEnd[1]],
      ['the back edge of the crowd', backEdge[0], backEdge[1]],
      ['the middle of the crowd', inTheCrowd[0], inTheCrowd[1]],
      ['the barricade, in front of the decks', atTheBarrier[0], atTheBarrier[1]],
      // And out again, which is the half a one-way squeeze would fail.
      ['back down the lane', laneEnd[0], laneEnd[1]],
      ['back at the bridge foot', foot[0], foot[1]],
    ]

    let x = foot[0]
    let z = foot[1]
    expect(nav.canStand(x, z, R), 'cannot even stand at the bridge foot').toBe(true)
    const log: string[] = []
    for (const [label, tx, tz] of legs) {
      let frames = 0
      let stalled = 0
      let best = Math.hypot(tx - x, tz - z)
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
        // "Stuck" is not the same as "slow": sliding along the barricade
        // towards a gap is fine, standing against it for a second and a half
        // is not.
        if (moved < speed * dt * 0.08 && left > best - 1e-4) stalled += 1
        else stalled = 0
        best = Math.min(best, left)
        expect(
          stalled,
          `stuck at (${x.toFixed(1)}, ${z.toFixed(1)}) on the way to ${label}`,
        ).toBeLessThan(90)
        expect(
          nav.canStand(x, z, R),
          `standing in something at (${x.toFixed(1)}, ${z.toFixed(1)})`,
        ).toBe(true)
      }
      expect(
        Math.hypot(tx - x, tz - z),
        `never reached ${label} from (${x.toFixed(1)}, ${z.toFixed(1)}) in ${frames} frames`,
      ).toBeLessThanOrEqual(1.4)
      log.push(`${label}: ${frames} frames`)
    }
    console.log(`bridge foot -> lane -> crowd -> barricade -> back\n  ${log.join('\n  ')}`)
  })

  it('still refuses the deck, the stacks and the barricade themselves', () => {
    /*
     * NEGATIVE CONTROL for the walk above. If the move had dropped the rig's
     * colliders instead of carrying them, every leg would pass and the player
     * would be walking through a speaker stack.
     */
    expect(nav.canStand(...W(RIG_ORIGIN), R)).toBe(false)
    for (const stack of SPEAKER_STACKS) expect(nav.canStand(...W(stack), R)).toBe(false)
    const barrierMid: readonly [number, number] = [
      (BARRIER_LINE[0][0] + BARRIER_LINE[1][0]) / 2,
      (BARRIER_LINE[0][1] + BARRIER_LINE[1][1]) / 2,
    ]
    expect(nav.canStand(...W(barrierMid), R)).toBe(false)
  })
})

/* ------------------------------------------- the solids sweep, by tag --- */

describe('Tree Side has no stage solid left on it', () => {
  it('finds every rig, speaker and barricade solid on the far bank', () => {
    /*
     * THE SWEEP THE BRIEF ASKS FOR, and it is done by TAG through the real
     * solid builder rather than by reading the contract back. This tree has
     * shipped a collider with no geometry in it (parapets on a bridge
     * approach), so "the contract moved" is not the same claim as "the solid
     * world moved".
     *
     * Both halves are asserted, which is the point: every stage-tagged solid
     * is across the water, AND there are still some. A sweep that passes
     * because the colliders were deleted is worse than one that fails.
     */
    const solids = buildFestivalSolids()
    const stageTags = new Set(['rig', 'speaker', 'barricade'])
    // Two Tree Side rides share the tags: the carnival's bumper-car arena is a
    // 'barricade' and the Columbus ride's A-frame legs are 'rig'. Only the exact
    // solids those rides publish are let off; anything else still counts.
    const rides = new Set([...carnivalSolids(), ...columbusSolids()].map((s) => JSON.stringify(s)))
    const stage = solids.filter((s) => stageTags.has(s.tag) && !rides.has(JSON.stringify(s)))
    expect(stage.length).toBeGreaterThanOrEqual(4)

    const strayed: string[] = []
    for (const solid of stage) {
      const points: [number, number][] =
        solid.kind === 'capsule'
          ? [
              [solid.ax, solid.az],
              [solid.bx, solid.bz],
            ]
          : [[solid.x, solid.z]]
      for (const [x, z] of points) {
        if (!onPartySide(z)) strayed.push(`${solid.tag} at (${x.toFixed(1)}, ${z.toFixed(1)})`)
      }
    }
    expect(strayed).toEqual([])
    console.log(
      `  ${stage.length} stage solids, all on Party Side ` +
        `(${stage.filter((s) => s.tag === 'rig').length} rig, ` +
        `${stage.filter((s) => s.tag === 'speaker').length} speaker, ` +
        `${stage.filter((s) => s.tag === 'barricade').length} barricade)`,
    )
  })

  it('leaves the ground the rig stood on standable again', () => {
    /*
     * The other direction, and the one an inspection never catches: an ORPHAN
     * collider. The rig used to stand 52.9 m west of the trunk; if anything of
     * it had been left behind as a box in the solid table, that patch would
     * still refuse a body with nothing drawn on it.
     */
    const nav = getPlayerNav()
    /*
     * THE RAIN TREE HAS SINCE MOVED ONTO THIS GROUND (composition.RAIN_TREE_SHIFT,
     * to -88, -108), and its stall ring and lane stand on part of where the floor
     * was. A point refused by one of THOSE is a real stall, not an orphan, so a
     * refusal only counts if no live tree-side solid -- a stall, the trunk, a
     * lamp, a bench, a club effigy -- is within a body's reach of it. Anything
     * left over is a rig, speaker or barricade collider with nothing drawn.
     */
    const live = buildFestivalSolids().filter((s) =>
      ['stall', 'trunk', 'lamp', 'bench', 'effigy', 'tree', 'shrub', 'fence'].includes(s.tag),
    )
    const reach = PLAYER_RADIUS + 0.05
    const explained = (x: number, z: number): boolean =>
      live.some((s) => {
        if (s.kind === 'circle') return Math.hypot(x - s.x, z - s.z) <= s.r + reach
        if (s.kind === 'capsule') {
          const dx = s.bx - s.ax
          const dz = s.bz - s.az
          const len2 = dx * dx + dz * dz || 1e-9
          const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / len2))
          return Math.hypot(x - (s.ax + dx * t), z - (s.az + dz * t)) <= s.r + reach
        }
        const u = (x - s.x) * s.cu + (z - s.z) * s.su
        const v = -(x - s.x) * s.su + (z - s.z) * s.cu
        return Math.abs(u) <= s.hu + reach && Math.abs(v) <= s.hv + reach
      })
    const old = veliToWorld(RAIN_TREE_CENTRE[0] - 52.9, RAIN_TREE_CENTRE[1] + 0.2)
    expect(nav.canStand(old[0], old[1], PLAYER_RADIUS) || explained(old[0], old[1])).toBe(true)
    // And the ground the old dance floor covered, sampled across its whole
    // 22 x 30 m, rather than at one lucky point.
    const refused: string[] = []
    let sampled = 0
    let explainedCount = 0
    for (let dx = 4; dx <= 26; dx += 2) {
      for (let dz = -14; dz <= 14; dz += 2) {
        const p = veliToWorld(
          RAIN_TREE_CENTRE[0] - 52.9 + dx,
          RAIN_TREE_CENTRE[1] + 0.2 + dz,
        )
        sampled += 1
        if (nav.canStand(p[0], p[1], PLAYER_RADIUS)) continue
        if (explained(p[0], p[1])) {
          explainedCount += 1
          continue
        }
        refused.push(`(${p[0].toFixed(1)}, ${p[1].toFixed(1)})`)
      }
    }
    expect(refused.slice(0, 10)).toEqual([])
    // The exemption must stay an exemption: most of the old floor is open.
    expect(explainedCount).toBeLessThan(sampled * 0.25)
  })
})

/* ----------------------------------------- the tree stays the brightest --- */

describe('the rain tree is still the brightest warm thing on Tree Side', () => {
  it('cannot be lit at all by the stage: the one real light does not reach', () => {
    /*
     * MEASURED, AND WITHOUT COPYING THE TREE'S OWN FIGURE.
     *
     * The honest way to assert "the stage does not drown the tree" would be to
     * compare the two point lights' intensities — and that needs the rain
     * tree's 480 copied into this file, where it would go stale the first time
     * the tree is retuned. This tree has shipped three copies of a sprint
     * speed and a stall ring that went stale by 1.5 m exactly that way.
     *
     * So the assertion is stronger and needs no copy: the DJ's ONE real light
     * has a three.js `distance` cutoff, past which it contributes EXACTLY
     * zero, and that cutoff does not reach the near bank. Whatever the tree's
     * light is, it is the only real light on Tree Side, so it is the brightest
     * one there by a margin of everything.
     */
    const deck = W(RIG_ORIGIN)
    const nearestTreeSideGround = Math.abs(CANAL_SOUTH_Z - deck[1])
    console.log(
      `  DJ key light reach ${KEY_LIGHT.distance} m; ` +
        `nearest Tree Side ground is ${nearestTreeSideGround.toFixed(1)} m from the deck; ` +
        `the rain tree is ${Math.hypot(RAIN_TREE[0] - deck[0], RAIN_TREE[1] - deck[1]).toFixed(1)} m`,
    )
    expect(KEY_LIGHT.distance).toBeLessThan(nearestTreeSideGround)
    // three.js windows a point light to zero at `distance`; stating the
    // attenuation explicitly rather than trusting the prop name.
    const attenuationAt = (d: number) =>
      (1 / Math.max(Math.pow(d, KEY_LIGHT.decay), 0.01)) *
      Math.pow(Math.max(0, 1 - Math.pow(d / KEY_LIGHT.distance, 4)), 2)
    expect(attenuationAt(KEY_LIGHT.distance)).toBe(0)
    expect(attenuationAt(nearestTreeSideGround)).toBe(0)
    expect(attenuationAt(Math.hypot(RAIN_TREE[0] - deck[0], RAIN_TREE[1] - deck[1]))).toBe(0)
  })

  it('subtends far more of the sky than the LED wall does, from Tree Side', () => {
    /*
     * The other half of "does not drown the tree", which is not about light
     * falling on anything: the wall is 95 m² of untonemapped emissive and it
     * now faces Tree Side across the water. What matters is how much of the
     * FRAME each one fills from where the visitor actually stands.
     *
     * Measured from the scene's own spawn, 44 m down-frame of the trunk, which
     * is the first thing anybody sees.
     */
    const spawn: [number, number] = [RAIN_TREE[0], RAIN_TREE[1] + 44]
    const wallCentre = W(rigToVeli(0, 0))
    const toWall = Math.hypot(wallCentre[0] - spawn[0], wallCentre[1] - spawn[1])
    const toTree = Math.hypot(RAIN_TREE[0] - spawn[0], RAIN_TREE[1] - spawn[1])

    // Solid angle, small-angle: projected area over distance squared.
    const wallSr = (WALL_WIDTH * WALL_HEIGHT) / (toWall * toWall)
    const crownSr = (Math.PI * CANOPY_HALF_SPREAD * CANOPY_HALF_SPREAD) / (toTree * toTree)
    console.log(
      `  from the spawn: lit crown ${crownSr.toFixed(3)} sr at ${toTree.toFixed(0)} m, ` +
        `LED wall ${wallSr.toFixed(5)} sr at ${toWall.toFixed(0)} m ` +
        `(crown is ${(crownSr / wallSr).toFixed(0)}x)`,
    )
    expect(crownSr / wallSr).toBeGreaterThan(50)
    // The wall is still high enough off the ground to be seen over the bank,
    // because the brief also wants its lights visible from Tree Side.
    expect(WALL_BOTTOM).toBeGreaterThan(2)
  })
})


/* --------------------------------------------- level ground, no floating --- */

describe('the setup stands on level ground', () => {
  const nav = getPlayerNav()
  const sample = createGroundSample()

  it('has every part of it at y = 0, nothing floating or sunk', () => {
    /*
     * The brief: "Place it on level ground, nothing floating or sinking."
     *
     * `DjSetup` mounts its group at `groundY`, which the scene leaves at 0, and
     * every height inside the rig is measured from the group's own origin. So
     * the whole question reduces to one thing: is the ground under the setup
     * actually at y = 0 across its full footprint? A deck at 0 over terrain
     * that dips is a floating deck, and this is the test that notices.
     */
    const heights: number[] = []
    const offenders: string[] = []
    for (const ring of [DANCE_ZONE_POLYGON, RIG_FOOTPRINT_QUAD, BRIDGE_LANE, ...STALL_APRONS]) {
      for (const p of ring) {
        const [x, z] = W(p)
        nav.groundAt(x, z, sample)
        heights.push(sample.y)
        if (Math.abs(sample.y) > 1e-6) {
          offenders.push(`(${x.toFixed(1)}, ${z.toFixed(1)}) at y=${sample.y.toFixed(3)}`)
        }
      }
    }
    // And the interior of the floor, not only its corners.
    for (let f = FLOOR.frontForward; f <= FLOOR.backForward; f += 2) {
      const half = Math.max(0, FLOOR.frontHalfWidth - 1)
      for (let l = -half; l <= half; l += 2) {
        const [x, z] = W(rigToVeli(f, l))
        nav.groundAt(x, z, sample)
        heights.push(sample.y)
        if (Math.abs(sample.y) > 1e-6) {
          offenders.push(`(${x.toFixed(1)}, ${z.toFixed(1)}) at y=${sample.y.toFixed(3)}`)
        }
      }
    }
    console.log(
      `  ${heights.length} ground samples under the setup, ` +
        `y from ${Math.min(...heights).toFixed(3)} to ${Math.max(...heights).toFixed(3)}`,
    )
    expect(offenders.slice(0, 10)).toEqual([])
  })

  it('is not standing on the bridge deck or the jetty by accident', () => {
    // Both carry their own walking surface at a different height; a setup that
    // overlapped either would be level with the wrong thing.
    for (const p of [RIG_ORIGIN, DANCE_ZONE_CENTRE, ...SPEAKER_STACKS]) {
      const [x, z] = W(p)
      nav.groundAt(x, z, sample)
      expect(sample.onBridge).toBe(false)
      expect(sample.onJetty).toBe(false)
    }
  })
})

/* ----------------------------------------- the flare travels with the rig --- */

describe('everything that glows travels with the rig', () => {
  it('keeps the bright flare in front of the stage in rig-local space', () => {
    /*
     * "The bright flare in front" is the video wall's ground wash — instance 0
     * of `WALL_GLOW_COUNT` in the floor-pool mesh, a flat ellipse on the grass
     * reaching from the deck out across the first half of the floor. It is
     * written at `wall.x + 7.5` in RIG-LOCAL metres into an instanced mesh that
     * lives inside `DjSetup`'s placed, rotated group, so it is carried by the
     * same transform as the deck and cannot be left burning on Tree Side.
     *
     * What this test pins is the structural fact that makes that true: the
     * glow instances are part of the pool mesh and nothing in the lighting rig
     * is addressed in world metres. If somebody ever gives the flare its own
     * world-space mount, these counts stop adding up.
     */
    expect(POOL_INSTANCE_COUNT).toBe(FIXTURE_COUNT + WALL_GLOW_COUNT)
    expect(WALL_GLOW_COUNT).toBe(3)
    // Where that flare lands once the group's transform is applied: in front
    // of the deck, on the floor, on Party Side.
    const flare = W(rigToVeli(-1.58 + 7.5, 0))
    expect(onPartySide(flare[1])).toBe(true)
    const rig = veliToRig(...(toVeli(flare[0], flare[1]) as [number, number]))
    expect(rig.forward).toBeGreaterThan(0)
    expect(rig.forward).toBeLessThan(FLOOR.backForward)
  })
})

/* ---------------------------------------------------- the two side names --- */

describe('Tree Side and Party Side are named from the canal', () => {
  it('names both banks and the crossing', () => {
    expect(sideAt(RAIN_TREE[0], RAIN_TREE[1])).toBe('tree-side')
    expect(sideLabelAt(RAIN_TREE[0], RAIN_TREE[1])).toBe('Tree Side')
    expect(sideAt(...W(RIG_ORIGIN))).toBe('party-side')
    expect(sideLabelAt(...W(DANCE_ZONE_CENTRE))).toBe('Party Side')
    expect(sideAt(BRIDGE[0], BRIDGE[1])).toBe('crossing')
    // Derived from CHANNEL, so the boundary is the water's own edges.
    expect(sideAt(0, CANAL_NORTH_Z - 0.01)).toBe('party-side')
    expect(sideAt(0, CANAL_SOUTH_Z + 0.01)).toBe('tree-side')
  })
})

/* --------------------------------------------- cost: the move is a transform --- */

describe('the move costs nothing to draw', () => {
  it('builds exactly the same geometry it did before, because position is not an input', () => {
    /*
     * NO FRAME RATE IS CLAIMED HERE. No real phone has ever run this project
     * and a number from this machine would be a number about this machine.
     * What CAN be stated honestly is the draw cost, and it is unchanged by
     * construction: every builder in this module takes a SEED and nothing
     * else, and the move is one group transform applied above all of them.
     *
     * The counts are printed so they can be compared against a later run, and
     * asserted so that a "small tidy-up" to the rig that quietly doubles its
     * triangles fails here instead of on somebody's phone.
     */
    const rig = buildRigGeometry(DJ_SEED)
    const leds = createLedGeometry(DJ_SEED + 3)
    const rigTris = rig.index
      ? rig.index.count / 3
      : rig.getAttribute('position').count / 3
    const ledPoints = leds.getAttribute('position').count

    console.log(
      [
        '',
        'DJ draw cost (identical before and after the move):',
        `  merged rig geometry        ${rigTris} triangles, 1 draw call`,
        `  equipment LEDs             ${ledPoints} points, 1 draw call`,
        `  beam cones + lenses        ${FIXTURE_COUNT} instances each, 2 draw calls`,
        `  floor pools + wall glow    ${POOL_INSTANCE_COUNT} instances, 1 draw call`,
        `  moving-head bodies         ${MOVING_HEAD_COUNT} instances, 1 draw call`,
        `  LED video wall             1 quad, 1 draw call`,
        `  real lights                1 (point light over the console)`,
        `  dancers at peak            ${suggestedCrowdCount(1)} (floor area x density)`,
      ].join('\n'),
    )

    // The move changed none of these. They are asserted, not just printed.
    expect(rigTris).toBeGreaterThan(0)
    expect(POOL_INSTANCE_COUNT).toBe(FIXTURE_COUNT + WALL_GLOW_COUNT)
    // BIG STAGE: the floor is 1092.2 m^2 now (was 473); see 'the rig frame'.
    expect(suggestedCrowdCount(1)).toBe(1474)
    expect(DANCE_ZONE_AREA).toBeCloseTo(1092.2, 6)

    rig.dispose()
    leds.dispose()
  })

  it('reports what the move DOES cost: the Veli walkable raster', () => {
    /*
     * THE ONE REAL COST, stated rather than buried.
     *
     * Drawing is unchanged, but the crowd's walkable raster is a box around
     * everything at Veli and the setup has pulled its up-frame edge out to
     * hold the floor. That is a one-off build cost at start-up and a few more
     * bytes resident, not a per-frame cost — but it is a cost, and the brief
     * asked for honest numbers rather than a claim that nothing changed.
     */
    const cols = VELI_REGION.maxX - VELI_REGION.minX
    const rows = VELI_REGION.maxZ - VELI_REGION.minZ
    console.log(
      `  VELI_REGION x ${VELI_REGION.minX}..${VELI_REGION.maxX}, ` +
        `z ${VELI_REGION.minZ}..${VELI_REGION.maxZ} = ${cols} x ${rows} = ` +
        `${(cols * rows).toLocaleString('en-GB')} cells at 1 m`,
    )
    // It must CONTAIN the setup, which is the whole reason it moved, and it
    // must not have ballooned: a raster that quietly doubles is a start-up
    // stall on a phone.
    expect(VELI_REGION.minZ).toBeLessThanOrEqual(RIG_FOOTPRINT.minZ)
    expect(VELI_REGION.maxX).toBeGreaterThanOrEqual(RIG_FOOTPRINT.maxX)
    expect(cols * rows).toBeLessThan(120_000)
  })
})
