/**
 * The contract between this DJ setup and whatever fills the floor in front of
 * it. The crowd simulation is another agent's; this module is the only thing
 * either side has to agree on.
 *
 * COORDINATES — everything here is WORLD metres, not rig-local:
 *   1 unit = 1 metre, origin = Parade Ground centre, +x = east, +z = south.
 *   Veli Ground (OSM way/90344043) spans x 220.5..368.2, z 1490.6..1752.0.
 *   The great rain tree stands at RAIN_TREE_CENTRE with a 34.6 m half-spread.
 *
 * This setup occupies the strip WEST of the tree. Its western edge is set by the
 * real park boundary, which is not axis-aligned: the outline runs
 * (220.5, 1495.6) -> (235.2, 1570.3) -> (242.9, 1743.8), so across our z range
 * the fence sits at x ~229 (z 1540) to x ~237 (z 1615). Nothing we place goes
 * west of x = 239, which clears the fence everywhere in the strip.
 *
 * CANOPY CLEARANCE — the crown reaches 34.6 m from the trunk and its rim hangs
 * between 6.97 m and 10.56 m above the ground, so anything taller than ~7 m
 * inside that radius punches through it. The rig is deliberately parked
 * RIG_OFFSET_FROM_TREE = 52.9 m west of the trunk, 18.3 m clear of the crown,
 * which is what lets it stand 12.85 m tall without fouling anything. The BACK
 * of the dance floor does run under the rim, which is intended: see
 * DANCE_ZONE_POLYGON.
 *
 * NOTHING IN THIS FILE MAY CHANGE WITHOUT TELLING THE OTHER TWO SYSTEMS. The
 * crowd layer (`world/crowd/behaviours.ts`) and the navigation layer
 * (`world/navigation/veliSite.ts`) both read these numbers; the rig is built to
 * fit them, not the other way round. The one value that has moved since the
 * contract was first published is RIG_MAX_HEIGHT — see the note on it.
 */

export type Vec2 = readonly [number, number]

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)
const smoothstep01 = (v: number): number => {
  const t = clamp01(v)
  return t * t * (3 - 2 * t)
}

/* ------------------------------------------------------------------ rig --- */

/**
 * The rain tree, surveyed. Everything here is derived from it rather than from
 * absolute numbers, so if the trunk is re-surveyed again the whole corner moves
 * with it instead of drifting apart.
 */
export const RAIN_TREE_CENTRE: Vec2 = [294.9, 1576.8]

/** Half-spread of the crown, and the lowest point of its lumpy rim. */
export const CANOPY_HALF_SPREAD = 34.6
export const CANOPY_RIM_MIN_HEIGHT = 6.97

/**
 * Where the rig stands relative to the trunk: 52.9 m due west, on the tree's own
 * z line.
 *
 * WEST, because the park east of the tree is the playground. ON THE Z LINE, so
 * the setup faces the trunk square on and the moving beams sweep straight up the
 * dance floor and in under the crown — the shot the whole corner exists for.
 * 52.9 m, because that is 18.3 m clear of the 34.6 m crown: the 4.55 m truss and
 * the 2.9 m speaker stacks are nowhere near the 6.97 m rim.
 */
export const RIG_OFFSET_FROM_TREE: Vec2 = [-52.9, 0.2]

/** Absolute rig origin. Prefer the offset above; this is the resolved value. */
export const RIG_ORIGIN: Vec2 = [
  RAIN_TREE_CENTRE[0] + RIG_OFFSET_FROM_TREE[0],
  RAIN_TREE_CENTRE[1] + RIG_OFFSET_FROM_TREE[1],
]

/**
 * The tallest thing in the whole setup, in metres above the ground: the sky-beam
 * fixture in the yoke on top of a tower. Asserted here so a later change to
 * `djLights` that grows the structure shows up as an obviously wrong number next
 * to the clearance figures above.
 *
 * CHANGED from 5.1 when the setup was rebuilt around a 13.2 x 7.2 m LED video
 * wall: the towers went from 4.55 m to 11.6 m, and the top of this figure is
 * the kingpost standing 1.5 m over a tower head to guy the header's cantilever.
 * Nothing in the codebase reads this value — it is here to be checked against
 * the canopy figures by a human — and the clearance still holds with 15.7 m of
 * horizontal margin between the rig's east face and the crown's west rim. Every
 * number below it, including RIG_FOOTPRINT, is UNCHANGED: the rig is wide by
 * cantilevering its header truss and flying its side structure off that
 * cantilever, not by planting more feet.
 */
export const RIG_MAX_HEIGHT = 12.85

/**
 * Rig heading in radians, as a Y rotation for a model whose forward is local
 * +X. Zero: the rig faces due east, straight at the tree, so rig-local +x is
 * world +x and rig-local +z is world +z. Everything in `DjSetup` is authored in
 * that frame, which is why no rotation is applied anywhere.
 */
export const RIG_YAW = 0

/** Deck height of the platform, in metres above the ground. */
export const RIG_DECK_HEIGHT = 0.9

/**
 * Keep-out box for the rig itself, in world coordinates: platform, speaker
 * stacks, tower feet and ballast, and the banner behind. Nobody should be
 * simulated inside it. Given as min/max because it is axis-aligned at
 * `RIG_YAW = 0`.
 *
 * This box is the binding constraint on how the rig is built, not a description
 * of it after the fact. The towers sit at z = ±3.95 rig-local with 0.86 m base
 * plates, so their feet reach ±4.38 against the ±4.4 allowed here, and their
 * ballast is stacked inboard for the same reason. The wide side structure — the
 * header's 3.35 m cantilever, the wing ladders and the line arrays — is FLOWN
 * and touches nothing.
 */
export const RIG_FOOTPRINT = {
  minX: 239.6,
  maxX: 244.6,
  minZ: 1572.6,
  maxZ: 1581.4,
} as const

/**
 * The two speaker stacks, world centres at the ground. Useful for the crowd
 * agent in two ways: nobody stands inside ~1.2 m of a stack, and people in the
 * first few metres directly in front of one shout rather than talk.
 */
export const SPEAKER_STACKS: readonly Vec2[] = [
  [242.45, 1573.95],
  [242.45, 1580.05],
]

/**
 * The barricade line. A real ground setup fences off a metre or two in front of
 * the speakers so the stacks do not get pushed over; the front row leans on it.
 * Given as the two end points of the line, world coordinates.
 */
export const BARRIER_LINE: readonly [Vec2, Vec2] = [
  [244.6, 1572.6],
  [244.6, 1581.4],
]

/* ----------------------------------------------------------- dance zone --- */

/** Near edge of the floor: 1.4 m of working space past the barricade. */
const FRONT_X = 246.0
/**
 * Far edge. The crown's nearest rim is at x = 260.3, so the back 7.7 m of the
 * floor is UNDER the canopy — deliberately: the rim hangs 6.97 m up, which is
 * four metres of headroom over a dancing crowd, and the reference photographs
 * show the ground used right in under the crown. It also puts the back rows
 * directly beneath the patch of canopy the moving heads rake, which is the best
 * place on the floor to stand.
 */
const BACK_X = 268.0
/** The floor is symmetric about the rig's own z line. */
const AXIS_Z = 1577.0
/** Half width at the barricade — the crush in front of the decks. */
const FRONT_HALF_WIDTH = 6.5
/** Half width at the back — the floor fans out as the sound spreads. */
const BACK_HALF_WIDTH = 15.0

/**
 * The dance floor, as a closed convex quadrilateral in world [x, z], wound in
 * order front-left, back-left, back-right, front-right.
 *
 * It is a trapezoid, not a rectangle, because that is the shape a pair of
 * speaker stacks actually throws: 13 m wide pressed against the barricade,
 * fanning to 30 m at the back, 22 m deep. 473 m² in all.
 *
 * Entirely inside the real park polygon and inside the zone assigned to this
 * setup (x 225..272, z 1540..1615). It stops 26.9 m short of the trunk, so no
 * part of it fouls the tree itself, but its back third does sit under the
 * overhanging rim — see BACK_X.
 */
export const DANCE_ZONE_POLYGON: readonly Vec2[] = [
  [FRONT_X, AXIS_Z - FRONT_HALF_WIDTH], // 246.0, 1570.5
  [BACK_X, AXIS_Z - BACK_HALF_WIDTH], //  268.0, 1562.0
  [BACK_X, AXIS_Z + BACK_HALF_WIDTH], //  268.0, 1592.0
  [FRONT_X, AXIS_Z + FRONT_HALF_WIDTH], // 246.0, 1583.5
]

/** Area of the floor in square metres (trapezoid, exact). */
export const DANCE_ZONE_AREA =
  (FRONT_HALF_WIDTH + BACK_HALF_WIDTH) * (BACK_X - FRONT_X)

/** Centroid of the floor — a reasonable place to aim a camera or a beam. */
export const DANCE_ZONE_CENTRE: Vec2 = [
  FRONT_X + ((BACK_X - FRONT_X) * (FRONT_HALF_WIDTH + 2 * BACK_HALF_WIDTH)) /
    (3 * (FRONT_HALF_WIDTH + BACK_HALF_WIDTH)),
  AXIS_Z,
]

/** Point-in-polygon, for a crowd agent that wants to reject a sampled point. */
export function isOnDanceFloor(x: number, z: number): boolean {
  let inside = false
  for (
    let i = 0, j = DANCE_ZONE_POLYGON.length - 1;
    i < DANCE_ZONE_POLYGON.length;
    j = i++
  ) {
    const [xi, zi] = DANCE_ZONE_POLYGON[i]
    const [xj, zj] = DANCE_ZONE_POLYGON[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) {
      inside = !inside
    }
  }
  return inside
}

/**
 * Crowd density in people per square metre at a given point in the evening.
 *
 * Calibrated against what these numbers mean on the ground, not picked for
 * looks: 0.5/m² is a loose gathering with room to walk, 1.4/m² is shoulder to
 * shoulder but still able to dance, and anything past 2/m² is a crush where
 * people stop dancing. A ground DJ night peaks at the top of the dancing band.
 */
export function crowdDensityForPhase(phase: number): number {
  return 0.08 + 1.27 * smoothstep01(phase)
}

/**
 * How many people this floor actually holds at that density: 38 at phase 0,
 * ~640 by phase 1. This is the honest figure and it is not capped — thinning it
 * to fit a budget would quietly change the shape of the crowd.
 */
export function suggestedCrowdCount(phase: number): number {
  return Math.round(DANCE_ZONE_AREA * crowdDensityForPhase(phase))
}

/**
 * How many of those a mid-range phone can afford as fully articulated figures.
 *
 * Past this, keep the density and make the BACK of the floor cheaper — shared
 * animation phase, fewer joints, billboards at the far edge. Do not thin the
 * front rows: a sparse front row against the barricade is the single thing that
 * gives a fake crowd away, and `danceIntensityAt` already tells you which
 * people those are.
 */
export const ARTICULATED_BUDGET = 320

/**
 * Split `suggestedCrowdCount` into what to render well and what to render
 * cheaply, nearest to the barricade first.
 */
export function crowdTierSplit(phase: number): { articulated: number; simple: number } {
  const total = suggestedCrowdCount(phase)
  const articulated = total > ARTICULATED_BUDGET ? ARTICULATED_BUDGET : total
  return { articulated, simple: total - articulated }
}

/**
 * Yaw, in radians, that turns a figure at (x, z) to face the decks.
 *
 * Returned for three.js' own convention — a model whose forward is local −Z,
 * which is what `Object3D.lookAt` and the drei helpers assume. For a model built
 * facing local +X instead, add `YAW_FORWARD_X_OFFSET`.
 */
export function yawTowardsRig(x: number, z: number): number {
  return Math.atan2(-(RIG_ORIGIN[0] - x), -(RIG_ORIGIN[1] - z))
}

/** Convert a `yawTowardsRig` result for a model whose forward is local +X. */
export const YAW_FORWARD_X_OFFSET = -Math.PI / 2

/**
 * 0..1 — how hard someone at (x, z) is going, before their own personality is
 * applied. The front rows are against the barricade with their hands up; the
 * back is swaying, filming on phones and talking. Use it to scale jump height,
 * arm raising and step rate.
 */
export function danceIntensityAt(x: number, z: number): number {
  const depth = clamp01((x - FRONT_X) / (BACK_X - FRONT_X))
  // Falls off with depth, and also towards the wings where the sound is weaker.
  const halfWidth = FRONT_HALF_WIDTH + (BACK_HALF_WIDTH - FRONT_HALF_WIDTH) * depth
  const across = clamp01(Math.abs(z - AXIS_Z) / halfWidth)
  return clamp01((1 - 0.6 * depth) * (1 - 0.3 * across * across))
}

/**
 * Sample a point on the floor, biased towards the barricade the way a real
 * crowd packs — the front fills first and stays fullest.
 *
 * Pass a deterministic RNG (`createRng` from `world/layout`) so the floor is the
 * same on every reload. Returns world [x, z].
 */
export function sampleDanceFloorPoint(rng: () => number): Vec2 {
  // Square-rooted towards the front: more samples land near FRONT_X.
  const depth = Math.pow(rng(), 1.7)
  const x = FRONT_X + (BACK_X - FRONT_X) * depth
  const halfWidth = FRONT_HALF_WIDTH + (BACK_HALF_WIDTH - FRONT_HALF_WIDTH) * depth
  // Two rolls averaged: a gentle centre bias, because people face the decks.
  const across = rng() + rng() - 1
  return [x, AXIS_Z + across * halfWidth]
}

/**
 * The whole contract in one object, for a consumer that would rather destructure
 * than import a dozen names.
 */
export const DANCE_ZONE = {
  polygon: DANCE_ZONE_POLYGON,
  area: DANCE_ZONE_AREA,
  centre: DANCE_ZONE_CENTRE,
  treeCentre: RAIN_TREE_CENTRE,
  rigOrigin: RIG_ORIGIN,
  rigOffsetFromTree: RIG_OFFSET_FROM_TREE,
  rigYaw: RIG_YAW,
  rigMaxHeight: RIG_MAX_HEIGHT,
  rigFootprint: RIG_FOOTPRINT,
  speakerStacks: SPEAKER_STACKS,
  barrier: BARRIER_LINE,
  articulatedBudget: ARTICULATED_BUDGET,
  contains: isOnDanceFloor,
  densityForPhase: crowdDensityForPhase,
  suggestedCount: suggestedCrowdCount,
  tierSplit: crowdTierSplit,
  yawTowardsRig,
  intensityAt: danceIntensityAt,
  samplePoint: sampleDanceFloorPoint,
} as const
