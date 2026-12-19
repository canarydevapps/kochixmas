/**
 * Festival behaviour: who goes where, and why, across the evening.
 *
 * A `phase` (derived from the Kochi hour) sets how many people are out, what
 * they are drawn to, how long they linger and how fast they walk:
 *
 *   18:00  thin — a few families on the beach, shops still open
 *   20:00  the stall rows fill up; eating and browsing dominate
 *   22:00  heavy — the streets to the waterfront are busy
 *   23:30  everybody converges on the Parade Ground; people hurry
 *   00:00  nobody moves: the whole crowd is watching the sky
 *   00:30  thinning out, but the beach stays lively
 *   02:00  stragglers only
 *
 * Realism comes from four things layered on top of the navigation:
 *
 *  - GROUPS. Most people are not alone. A group has one leader who holds the
 *    route; the others hold station beside and behind them. If a straggler
 *    falls more than 5 m back the leader stops and waits — which is where much
 *    of the natural bunching in a festival crowd actually comes from.
 *  - QUEUES. A stall has a queue anchor and a direction pointing at open floor.
 *    People claim the next slot, shuffle forward as the front is served, and
 *    leave with food. A busy stall therefore grows a real tail across the
 *    footpath and makes a bottleneck other people have to squeeze past.
 *  - DWELL. Arriving somewhere is not the goal; standing there is. People watch
 *    the nets, sit on the sand, browse, dance, then pick somewhere new.
 *  - ARRIVAL AND DEPARTURE. The crowd grows and thins through real entry points
 *    (the roads and ferry jetties at the edge of the surveyed region), not by
 *    popping into existence in front of the camera.
 *
 * COST: thinking is cheap and amortised — see useCrowdSimulation, which gives
 * every agent a "think" roughly 4× a second near the camera and once a second
 * far away, and caps route planning at a handful of searches per simulation
 * step so a mass repath at 23:30 is spread over a second rather than a frame.
 */

import { createRng } from '../layout'
import type { FortKochiLayout, LayoutPoi } from './layoutSource'
import type { NavGraph } from './navGraph'
import { createRouteBuffer, findRoute } from './routing'
import type { RouteBuffer } from './routing'
import { createAgentMotion, headingOf } from './steering'
import type { AgentMotion } from './steering'
import {
  DANCE_ENTRY,
  DANCE_LOOK,
  DANCE_ZONE_CENTRE,
  DANCE_BEHIND,
  VELI_CORE,
  activityAt,
  buildDanceSlots,
  danceFloorTarget,
  playDestinations,
  veliPhase,
  zonePopulation,
} from './veliSite'
import type { DanceSlot } from './veliSite'
import type { PlayZone } from '../veli/park/playZones'
import type { WalkableField } from './walkable'

/** What a person is doing. The renderer maps these onto limb animation. */
export type Behaviour =
  | 'walking'
  | 'strolling'
  | 'hurrying'
  | 'queueing'
  | 'browsing'
  | 'watching'
  | 'waiting'
  | 'idling'
  | 'dancing'
  | 'sitting'
  | 'leaving'

/** Index in this array is the byte written into the `behaviour` output buffer. */
export const BEHAVIOURS: readonly Behaviour[] = [
  'walking',
  'strolling',
  'hurrying',
  'queueing',
  'browsing',
  'watching',
  'waiting',
  'idling',
  'dancing',
  'sitting',
  'leaving',
]

/**
 * What the body should be doing, for whoever animates it.
 *
 * Deliberately named for ANIMATION rather than intent, and declared here as
 * plain string literals rather than imported from the renderer, so that the
 * dependency keeps running one way: the renderer consumes navigation, never the
 * reverse. `src/world/crowd/gait.ts` currently uses exactly these names.
 */
export type AnimationHint =
  | 'walk'
  | 'idle'
  | 'watch'
  | 'sit'
  | 'eat'
  | 'bargain'
  | 'chat'
  | 'dance'

/**
 * The animation each behaviour should read as. Several intents share a pose —
 * a person browsing a stall and a person eating look the same from six metres —
 * so the renderer is free to pick a livelier variant (selfie, filming,
 * sparkler) from its own per-person randomness.
 */
const ANIMATION: Record<Behaviour, AnimationHint> = {
  walking: 'walk',
  strolling: 'walk',
  hurrying: 'walk',
  leaving: 'walk',
  queueing: 'bargain',
  browsing: 'eat',
  watching: 'watch',
  waiting: 'chat',
  idling: 'idle',
  dancing: 'dance',
  sitting: 'sit',
}

/** Animation hint for a behaviour code from the simulation's output buffer. */
export function animationFor(behaviourCode: number): AnimationHint {
  return ANIMATION[BEHAVIOURS[behaviourCode] ?? 'idling']
}

const B_WALKING = 0
const B_STROLLING = 1
const B_HURRYING = 2
const B_QUEUEING = 3
const B_BROWSING = 4
const B_WATCHING = 5
const B_WAITING = 6
const B_IDLING = 7
const B_DANCING = 8
const B_SITTING = 9
const B_LEAVING = 10

export type AttractorKind =
  | 'stall'
  | 'eatery'
  | 'shop'
  | 'viewpoint'
  | 'landmark'
  | 'church'
  | 'ground'
  | 'stage'
  | 'beach'
  /** The Veli DJ floor. One attractor, hundreds of pre-placed standing slots. */
  | 'dancefloor'
  /** One of the 37 zones the Veli play park publishes. */
  | 'playzone'

export interface Attractor {
  id: number
  name: string
  kind: AttractorKind
  /** Walkable anchor, already snapped off the building it belongs to. */
  x: number
  z: number
  /** Radius people mill about in once they arrive, m. */
  spread: number
  /** Where the tail of the queue starts, and which way it grows. */
  queueX: number
  queueZ: number
  queueDirX: number
  queueDirZ: number
  /** Agent ids, front of queue first. */
  queue: number[]
  /** Longest tail before the stall stops taking anyone else. */
  maxQueue: number
  /** Seconds left serving the person at the front. */
  serveTimer: number
  /** People currently here, queueing or dwelling. */
  occupancy: number
  /** Soft cap on dwellers, from the floor area around the anchor. */
  capacity: number
  /** Something to look at while standing here. */
  faceX: number
  faceZ: number
  /** Which festival core this belongs to — an index into `cores`. */
  core: number
  /**
   * Behaviour code to adopt on arrival, or -1 to let `arrive` decide by kind.
   * The play park publishes what each of its zones is FOR (queue, watch, sit),
   * and that is better information than anything this layer could infer.
   */
  behaviourHint: number
}

export type PhaseName = 'early' | 'stalls' | 'heavy' | 'converge' | 'midnight' | 'thinning' | 'late'

export interface CrowdPhase {
  name: PhaseName
  /** Fraction of `maxAgents` that should be out. */
  population: number
  /** Destination appeal per attractor kind. */
  weights: Record<AttractorKind, number>
  /** Fraction of the crowd pinned to the Parade Ground / stage. */
  convergence: number
  /** Mean seconds spent at a destination before moving on. */
  dwell: number
  /** Walking-speed multiplier — people hurry as midnight closes in. */
  pace: number
}

interface PhaseKey extends CrowdPhase {
  /** Hour on a monotonic evening clock: 18 → 26 (= 02:00). */
  at: number
}

const weightsOf = (
  stall: number,
  eatery: number,
  shop: number,
  viewpoint: number,
  landmark: number,
  church: number,
  ground: number,
  stage: number,
  beach: number,
): Record<AttractorKind, number> => ({
  stall,
  eatery,
  shop,
  viewpoint,
  landmark,
  church,
  ground,
  stage,
  beach,
  // Veli's two kinds are shaped by the curves `danceZone` and `playZones`
  // publish, not by these keyframes — see `siteAppeal` in `createCrowdFlow`.
  // Base 1 so the published curve is the whole of the shaping, and so a change
  // to either contract moves the crowd without an edit here.
  dancefloor: 1,
  playzone: 1,
})

/**
 * Keyframes on an evening clock that runs 18:00 → 02:00 without wrapping, so
 * interpolating across midnight is a straight lerp, as in `daylight.ts`.
 */
const PHASE_KEYS: readonly PhaseKey[] = [
  {
    at: 18,
    name: 'early',
    population: 0.16,
    weights: weightsOf(0.4, 0.7, 0.9, 1, 0.9, 0.7, 0.5, 0.1, 1.2),
    convergence: 0.02,
    dwell: 80,
    pace: 1,
  },
  {
    at: 20,
    name: 'stalls',
    population: 0.5,
    weights: weightsOf(2.3, 1.4, 1.1, 1, 0.8, 0.6, 0.6, 0.3, 1),
    convergence: 0.06,
    dwell: 95,
    pace: 0.97,
  },
  {
    at: 22,
    name: 'heavy',
    population: 0.88,
    weights: weightsOf(1.9, 1.1, 0.7, 1.4, 0.8, 0.4, 1, 0.9, 1),
    convergence: 0.18,
    dwell: 85,
    pace: 1,
  },
  {
    at: 23.5,
    name: 'converge',
    population: 1,
    weights: weightsOf(0.8, 0.6, 0.2, 1.3, 0.5, 0.3, 2.4, 2.2, 0.8),
    convergence: 0.6,
    dwell: 120,
    pace: 1.14,
  },
  {
    at: 24,
    name: 'midnight',
    population: 1,
    weights: weightsOf(0.4, 0.3, 0.1, 1.4, 0.4, 0.2, 2.8, 2.6, 0.9),
    convergence: 0.82,
    // Nobody wanders off mid-fireworks: a long dwell is what makes the whole
    // crowd stand still and look up at the turn of the year.
    dwell: 520,
    pace: 1.05,
  },
  {
    at: 24.5,
    name: 'thinning',
    population: 0.68,
    weights: weightsOf(0.9, 1.1, 0.2, 1.1, 0.5, 0.3, 1.1, 0.9, 1.9),
    convergence: 0.3,
    dwell: 120,
    pace: 0.95,
  },
  {
    at: 26,
    name: 'late',
    population: 0.22,
    weights: weightsOf(0.4, 0.7, 0.1, 0.8, 0.4, 0.2, 0.5, 0.3, 1.6),
    convergence: 0.1,
    dwell: 140,
    pace: 0.9,
  },
]

const KINDS: readonly AttractorKind[] = [
  'stall',
  'eatery',
  'shop',
  'viewpoint',
  'landmark',
  'church',
  'ground',
  'stage',
  'beach',
  'dancefloor',
  'playzone',
]

/** Map a 24 h clock onto the monotonic evening clock the keyframes use. */
export function eveningHour(hour: number): number {
  return hour < 12 ? hour + 24 : hour
}

/** Interpolated phase for a Kochi hour (decimal, e.g. 23.5 for 23:30). */
export function phaseAt(hour: number): CrowdPhase {
  const first = PHASE_KEYS[0].at
  const last = PHASE_KEYS[PHASE_KEYS.length - 1].at
  const h = Math.max(first, Math.min(last, eveningHour(hour)))
  let next = 1
  while (next < PHASE_KEYS.length - 1 && PHASE_KEYS[next].at < h) next++
  const a = PHASE_KEYS[next - 1]
  const b = PHASE_KEYS[next]
  const t = b.at === a.at ? 0 : (h - a.at) / (b.at - a.at)
  const weights = {} as Record<AttractorKind, number>
  for (const kind of KINDS) weights[kind] = a.weights[kind] + (b.weights[kind] - a.weights[kind]) * t
  return {
    name: t < 0.5 ? a.name : b.name,
    population: a.population + (b.population - a.population) * t,
    weights,
    convergence: a.convergence + (b.convergence - a.convergence) * t,
    dwell: a.dwell + (b.dwell - a.dwell) * t,
    pace: a.pace + (b.pace - a.pace) * t,
  }
}

// --- attractors -------------------------------------------------------------

/** Real POI kinds that behave like somewhere to eat. */
const EATERY_POI = new Set([
  'amenity:restaurant',
  'amenity:cafe',
  'amenity:fast_food',
  'amenity:bar',
  'amenity:pub',
  'amenity:ice_cream',
  'amenity:food_court',
])
const SHOP_POI = /^shop:/
const STALL_LANDMARKS = ['beach_market', 'vasco_da_gama_square', 'chinese_fishing_nets']

function makeAttractor(
  field: WalkableField,
  rng: () => number,
  id: number,
  name: string,
  kind: AttractorKind,
  x: number,
  z: number,
  spread: number,
  faceX: number,
  faceZ: number,
  core: number,
  behaviourHint: number,
): Attractor | null {
  const snapped = { x: 0, z: 0 }
  if (!field.snap(x, z, snapped, 40)) return null
  const gradient = { x: 0, z: 0 }
  field.clearanceGradient(snapped.x, snapped.z, gradient)
  // Queues grow toward open floor. In the middle of a square the gradient is
  // flat, so pick a stable pseudo-random direction instead.
  let dirX = gradient.x
  let dirZ = gradient.z
  if (Math.abs(dirX) + Math.abs(dirZ) < 0.2) {
    const angle = rng() * Math.PI * 2
    dirX = Math.cos(angle)
    dirZ = Math.sin(angle)
  }
  const clearance = field.clearanceAt(snapped.x, snapped.z)
  const serves = kind === 'stall' || kind === 'eatery'
  return {
    id,
    name,
    kind,
    x: snapped.x,
    z: snapped.z,
    spread,
    queueX: snapped.x + dirX * 1.2,
    queueZ: snapped.z + dirZ * 1.2,
    queueDirX: dirX,
    queueDirZ: dirZ,
    queue: [],
    maxQueue: serves ? 9 : 0,
    serveTimer: 0,
    occupancy: 0,
    capacity: Math.max(4, Math.round(spread * spread * 0.22 * Math.min(2, clearance))),
    faceX,
    faceZ,
    core,
    behaviourHint,
  }
}

function buildAttractors(
  layout: FortKochiLayout,
  field: WalkableField,
  rng: () => number,
  coreX: number,
  coreZ: number,
  coreRadius: number,
  core: number,
  attractors: Attractor[],
): Attractor[] {
  const push = (
    name: string,
    kind: AttractorKind,
    x: number,
    z: number,
    spread: number,
    faceX = x,
    faceZ = z,
  ) => {
    const made = makeAttractor(
      field,
      rng,
      attractors.length,
      name,
      kind,
      x,
      z,
      spread,
      faceX,
      faceZ,
      core,
      -1,
    )
    if (made) attractors.push(made)
  }

  // Inside the SAME region rectangle as this core's anchor. With two cores a
  // kilometre apart the field's bounding box also spans the water between
  // them, so "inside the field" no longer means "inside this core's ground".
  // Testing the rectangle rather than a radius keeps the peninsula's set of
  // destinations exactly as it was, and gives Veli its own without overlap.
  const home = field.regions.find(
    (region) =>
      coreX >= region.minX && coreX <= region.maxX && coreZ >= region.minZ && coreZ <= region.maxZ,
  )
  const inRegion = (x: number, z: number) => {
    if (!home) return false
    return (
      x > home.minX + 8 && x < home.maxX - 8 && z > home.minZ + 8 && z < home.maxZ - 8
    )
  }

  // --- the set pieces -------------------------------------------------------
  for (const mark of layout.landmarks) {
    if (!inRegion(mark.x, mark.z)) continue
    if (mark.key === 'parade_ground') {
      // The stage end of the ground, plus loose standing room across it: three
      // anchors so the midnight crowd fills the ground instead of a single pile.
      push('Parade Ground stage', 'stage', mark.x - 10, mark.z - 18, 15, mark.x, mark.z - 40)
      push('Parade Ground', 'ground', mark.x, mark.z, 26)
      push('Parade Ground north', 'ground', mark.x - 34, mark.z + 24, 18)
    } else if (mark.key === 'chinese_fishing_nets') {
      push('Chinese fishing nets', 'viewpoint', mark.x, mark.z, 16, mark.x - 30, mark.z - 40)
    } else if (mark.key === 'fort_kochi_beach') {
      push('Fort Kochi Beach', 'beach', mark.x, mark.z, 34, mark.x - 60, mark.z - 60)
    } else if (mark.key === 'vasco_da_gama_square') {
      push('Vasco da Gama Square', 'viewpoint', mark.x, mark.z, 20, mark.x - 40, mark.z - 30)
    } else if (mark.key === 'beach_breakwater') {
      push('Breakwater', 'viewpoint', mark.x, mark.z, 14, mark.x - 50, mark.z - 10)
    } else if (mark.key === 'santa_cruz_basilica' || mark.key === 'st_francis_church') {
      push(mark.name, 'church', mark.x, mark.z, 14)
    } else if (
      mark.key === 'nehru_childrens_park' ||
      mark.key === 'santa_cruz_ground' ||
      mark.key === 'cochin_united_club' ||
      mark.key === 'cabral_yard'
    ) {
      push(mark.name, 'ground', mark.x, mark.z, 22)
    } else {
      push(mark.name, 'landmark', mark.x, mark.z, 12)
    }
  }

  // --- real businesses ------------------------------------------------------
  // Fort Kochi has 95 places to eat and 100-odd shops inside the region. Making
  // every one a destination scatters the crowd one person to a doorway, so only
  // the handful nearest the heart of the festival are used: people repeat
  // destinations, and repetition is what makes a busy frontage.
  const eateries: LayoutPoi[] = []
  const shops: LayoutPoi[] = []
  for (const poi of layout.pois) {
    if (!inRegion(poi.x, poi.z)) continue
    if (Math.hypot(poi.x - coreX, poi.z - coreZ) > coreRadius) continue
    if (EATERY_POI.has(poi.kind)) eateries.push(poi)
    else if (SHOP_POI.test(poi.kind)) shops.push(poi)
  }
  const byCore = (a: LayoutPoi, b: LayoutPoi) =>
    Math.hypot(a.x - coreX, a.z - coreZ) - Math.hypot(b.x - coreX, b.z - coreZ)
  eateries.sort(byCore)
  shops.sort(byCore)
  const anchor = { x: 0, z: 0 }
  for (const poi of eateries.slice(0, 16)) {
    if (!field.snap(poi.x, poi.z, anchor, 22)) continue
    push(poi.name, 'eatery', anchor.x, anchor.z, 4.5, poi.x, poi.z)
  }
  for (const poi of shops.slice(0, 18)) {
    if (!field.snap(poi.x, poi.z, anchor, 22)) continue
    push(poi.name, 'shop', anchor.x, anchor.z, 4.5, poi.x, poi.z)
  }

  // --- festival stalls --------------------------------------------------------
  // Nothing in OSM says "New Year stall", so rows are scattered on walkable
  // ground around the three places Fort Kochi actually puts them, keeping to
  // spots with a kerb's worth of clearance rather than the middle of a field.
  const point = { x: 0, z: 0 }
  for (const key of STALL_LANDMARKS) {
    const mark = layout.landmarks.find((entry) => entry.key === key)
    if (!mark || !inRegion(mark.x, mark.z)) continue
    const placed: number[] = []
    for (let attempt = 0; attempt < 240 && placed.length < 5; attempt += 1) {
      if (!field.randomPointNear(rng, mark.x, mark.z, 55, point)) continue
      const clearance = field.clearanceAt(point.x, point.z)
      if (clearance < 1.6 || clearance > 7) continue
      let tooClose = false
      for (let k = 0; k < placed.length; k += 2) {
        if (Math.hypot(placed[k] - point.x, placed[k + 1] - point.z) < 7) {
          tooClose = true
          break
        }
      }
      if (tooClose) continue
      placed.push(point.x, point.z)
      push(`${mark.name} stall ${placed.length / 2}`, 'stall', point.x, point.z, 3.5)
    }
  }

  return attractors
}

/**
 * Veli Ground's destinations, from the two contracts that publish them.
 *
 * Nothing is invented here and nothing is re-derived: the dance floor is where
 * `danceZone` says, the 37 play zones are where `playZones` says, and the
 * capacities come from their own curves rather than from this layer's spread
 * arithmetic.
 */
function buildVeliAttractors(
  field: WalkableField,
  rng: () => number,
  core: number,
  attractors: Attractor[],
): { danceId: number; playIds: number[] } {
  const playIds: number[] = []
  let danceId = -1

  const add = (
    name: string,
    kind: AttractorKind,
    x: number,
    z: number,
    spread: number,
    lookX: number,
    lookZ: number,
    behaviourHint: number,
    capacity: number,
  ): number => {
    const made = makeAttractor(
      field,
      rng,
      attractors.length,
      name,
      kind,
      x,
      z,
      spread,
      lookX,
      lookZ,
      core,
      behaviourHint,
    )
    if (!made) return -1
    made.capacity = capacity
    attractors.push(made)
    return made.id
  }

  // The floor. Its anchor is the published centroid and the thing everyone on
  // it looks at is the rig — never a spread point, never each other.
  danceId = add(
    'DJ dance floor',
    'dancefloor',
    DANCE_ZONE_CENTRE[0],
    DANCE_ZONE_CENTRE[1],
    // The spread is only used when a slot could not be reserved; the floor is
    // 22 m deep, so 9 m round the centroid keeps that fallback on the floor.
    9,
    DANCE_LOOK[0],
    DANCE_LOOK[1],
    B_DANCING,
    // Replaced every `setHour` from `suggestedCrowdCount`; this is the phase-0
    // figure so the floor is never empty before the first clock tick.
    38,
  )

  // Behind the floor: the loose ring that watches the decks over the heads of
  // the people dancing. Real, and necessary — a floor at its published density
  // turns people away, and they have to have somewhere to be. It faces the rig
  // like everything else here.
  add(
    'Behind the dance floor',
    'stage',
    // `DANCE_BEHIND`, not `DANCE_ZONE_CENTRE[0] + 24`. Adding 24 to x was
    // "24 m further from the decks" only while the rig faced east; with the
    // rig turned a quarter turn it is 24 m ACROSS the floor, which would have
    // put a 110-person watching ring on top of the dancers' west wing and, at
    // this site, partly in the channel.
    DANCE_BEHIND[0],
    DANCE_BEHIND[1],
    13,
    DANCE_LOOK[0],
    DANCE_LOOK[1],
    B_WATCHING,
    110,
  )

  // Under the rain tree itself: the shade people stand in, 27 m back from the
  // floor's rear edge. Its 4.5 m trunk keep-out is carved in the raster, so a
  // spread of 18 m rings the trunk instead of filling it.
  add(
    'Rain tree',
    'landmark',
    VELI_CORE.x + 12,
    VELI_CORE.z,
    16,
    // Facing the rig, not the bark. Standing under the tree at a New Year DJ
    // night means standing in its shade listening to the music, and pointing
    // the mill zone's look target at the trunk also pushes the crowd inwards
    // against the 4.5 m keep-out — which was most of the handful of
    // off-walkable samples in the sweep.
    DANCE_LOOK[0],
    DANCE_LOOK[1],
    -1,
    26,
  )

  for (const spot of playDestinations()) {
    const hint =
      spot.kind === 'queue'
        ? B_QUEUEING
        : spot.kind === 'seat'
          ? B_SITTING
          : spot.kind === 'gate'
            ? -1
            : B_WATCHING
    // A gate is a way in, not somewhere to stand about; it joins the entry
    // ring instead of the destination pool.
    if (spot.kind === 'gate') continue
    const id = add(
      spot.id,
      'playzone',
      spot.x,
      spot.z,
      Math.max(1.1, spot.radius),
      spot.lookX,
      spot.lookZ,
      hint,
      spot.capacity,
    )
    if (id >= 0) playIds.push(id)
  }

  return { danceId, playIds }
}

// --- the flow ----------------------------------------------------------------

export interface CrowdFlowOptions {
  layout: FortKochiLayout
  field: WalkableField
  graph: NavGraph
  /** Hard ceiling on simulated people. */
  maxAgents?: number
  seed?: number
  /** Starting Kochi hour (decimal). */
  hour?: number
  /**
   * Centre and radius of the festival core, metres. Hundreds of agents spread
   * over 140 000 m² of surveyed streets read as a ghost town, and nothing ever
   * bunches; the real crowd is packed into the waterfront and the Parade
   * Ground. Everyday destinations (stalls, cafés, shops) are therefore only
   * created inside the core, and anything further away keeps a reduced appeal
   * so a trickle of people still walks out to the breakwater.
   */
  coreX?: number
  coreZ?: number
  coreRadius?: number
  /**
   * The festival cores. Defaults to both: the Parade Ground waterfront and
   * Veli Ground. Pass a single core to simulate one site on its own.
   *
   * An agent belongs to exactly one core for its whole life and is never given
   * a destination in the other. That is not a shortcut: the two are 1.8 km
   * apart, which is twenty-four minutes of walking against a six-hour evening,
   * and the walkable raster does not cover the ground between them (see
   * `composeWalkableFields`). People arrive at a core and leave from it.
   */
  cores?: readonly CoreSpec[]
}

/** One festival core: a centre, a reach, and a share of the crowd. */
export interface CoreSpec {
  name: string
  x: number
  z: number
  radius: number
  /**
   * Relative share of `maxAgents` this core takes. Shares are normalised, so
   * 1 and 2 means "a third here, two thirds there".
   */
  share: number
}

/** Midway between the Parade Ground, the beach and the Chinese fishing nets. */
const CORE_X = 60
const CORE_Z = -170
const CORE_RADIUS = 330

/**
 * Both cores.
 *
 * Veli takes the larger share because that is where the rig is: the DJ floor
 * alone asks for 639 people at midnight against the whole peninsula's 420, and
 * a half-empty floor in front of a stack of speakers reads as broken at a
 * glance in a way a quiet side street never does.
 */
const DEFAULT_CORES: readonly CoreSpec[] = [
  { name: 'Parade Ground', x: CORE_X, z: CORE_Z, radius: CORE_RADIUS, share: 1 },
  { name: 'Veli Ground', x: VELI_CORE.x, z: VELI_CORE.z, radius: VELI_CORE.radius, share: 1 },
]

/**
 * What the historic peninsula asks for at full phase.
 *
 * Its destinations have no published head-counts — a café frontage is a POI,
 * not a capacity — so this is the figure the layer was profiled at: 420 agents
 * across 107 000 m² of surveyed street, which is a busy festival evening
 * without being a crush. Veli's demand is read from its contracts instead.
 */
const PENINSULA_DEMAND = 420

/** How many people may be walking on to the DJ floor at any one moment. */
const DANCE_INTAKE = 90

/** Waypoints stored per agent. Longer walks are planned in stages. */
const MAX_WAYPOINTS = 20
const SCRATCH_WAYPOINTS = 72

export interface CrowdFlowStats {
  attractors: number
  stalls: number
  groups: number
  spawned: number
  despawned: number
  routesRequested: number
  routeFailures: number
  /** Times the watchdog had to re-route somebody who had stopped getting anywhere. */
  unstuck: number
  /** Standing places generated on the DJ floor. */
  danceSlots: number
  /** How many of them the current phase permits — the published head-count. */
  danceOpen: number
  /** How many are occupied right now. */
  dancers: number
  /** Play-park zones taken from the park's own contract. */
  playZones: number
}

/** Shared allowance so one simulation step cannot run a hundred A* searches. */
export interface RouteBudget {
  left: number
}

export interface CrowdFlow {
  readonly motion: AgentMotion
  /** Index into `BEHAVIOURS`. */
  readonly behaviourCode: Uint8Array
  readonly groupId: Uint16Array
  /** Which core each agent belongs to — an index into `cores`. */
  readonly coreOf: Uint8Array
  /**
   * 0..1 animation energy. On the dance floor this is `danceIntensityAt` at
   * that person's own slot, so the front rows have their hands up and the back
   * sways; elsewhere it is a low constant by behaviour.
   */
  readonly intensity: Float32Array
  readonly cores: readonly CoreSpec[]
  readonly attractors: readonly Attractor[]
  readonly maxAgents: number
  /** Compacted list of active agent indices, `activeCount` long. */
  readonly active: Int32Array
  activeCount: number
  phase: CrowdPhase
  readonly stats: CrowdFlowStats
  setHour(hour: number): void
  /** Re-think one agent: timers, arrival, next destination. */
  think(index: number, dt: number, budget: RouteBudget): void
  /** Queue service, once per simulation step. */
  tickAttractors(dt: number): void
  /** Grow or thin the crowd toward the phase population. */
  syncPopulation(dt: number, viewerX: number, viewerZ: number, budget: RouteBudget): void
}

export function createCrowdFlow(options: CrowdFlowOptions): CrowdFlow {
  const { layout, field, graph } = options
  // Twelve hundred, not the old 420: the DJ floor's own curve asks for 639 at
  // midnight and the play park for another ~90, on top of the peninsula's 420.
  // Simulation cost is not what this buys — a pinned dancer is O(1) and 900
  // agents measured 0.068 ms a frame — but the renderer has to cull and tier
  // them, which is what `crowdTierSplit` in the dance contract is for.
  const maxAgents = options.maxAgents ?? 1200
  const rng = createRng(options.seed ?? 20261231)
  // `coreX/coreZ/coreRadius` still work and now mean "one core, there".
  const cores: readonly CoreSpec[] =
    options.cores ??
    (options.coreX !== undefined || options.coreZ !== undefined
      ? [
          {
            name: 'core',
            x: options.coreX ?? CORE_X,
            z: options.coreZ ?? CORE_Z,
            radius: options.coreRadius ?? CORE_RADIUS,
            share: 1,
          },
        ]
      : DEFAULT_CORES)

  const motion = createAgentMotion(maxAgents)
  const behaviourCode = new Uint8Array(maxAgents)
  const groupId = new Uint16Array(maxAgents)
  const groupLeader = new Int32Array(maxAgents).fill(-1)
  const groupSlot = new Float32Array(maxAgents * 2)
  const target = new Int16Array(maxAgents).fill(-1)
  const timer = new Float32Array(maxAgents)
  const queueSlot = new Int16Array(maxAgents).fill(-1)
  const routeX = new Float32Array(maxAgents * MAX_WAYPOINTS)
  const routeZ = new Float32Array(maxAgents * MAX_WAYPOINTS)
  const routeCount = new Uint8Array(maxAgents)
  const routeIndex = new Uint8Array(maxAgents)
  /** 1 = the stored route is only the first leg of a longer walk. */
  const routePartial = new Uint8Array(maxAgents)
  const finalX = new Float32Array(maxAgents)
  const finalZ = new Float32Array(maxAgents)
  const leaving = new Uint8Array(maxAgents)
  /** 1 = on the dance floor, walking the last metres to a reserved place. */
  const settling = new Uint8Array(maxAgents)
  /** Speed on an empty street before any follower catch-up boost. */
  const baseSpeed = new Float32Array(maxAgents)
  /** Watchdog: seconds spent trying to walk without getting anywhere. */
  const stallTime = new Float32Array(maxAgents)
  const stallX = new Float32Array(maxAgents)
  const stallZ = new Float32Array(maxAgents)
  const stallStrikes = new Uint8Array(maxAgents)
  const active = new Int32Array(maxAgents)
  const freeList: number[] = []
  for (let i = maxAgents - 1; i >= 0; i -= 1) freeList.push(i)

  const attractors: Attractor[] = []
  /** Which core each agent belongs to for its whole life. */
  const coreOf = new Uint8Array(maxAgents)
  /** 0..1 animation energy, published per agent for the renderer. */
  const intensity = new Float32Array(maxAgents)
  let danceId = -1
  /** Which core carries the Veli contracts, or -1 if none does. */
  let veliCore = -1
  const playIds: number[] = []
  for (let c = 0; c < cores.length; c += 1) {
    const core = cores[c]
    buildAttractors(layout, field, rng, core.x, core.z, core.radius, c, attractors)
    // Veli's own two contracts, added to whichever core sits on Veli Ground.
    if (Math.hypot(core.x - VELI_CORE.x, core.z - VELI_CORE.z) < 60) {
      const veli = buildVeliAttractors(field, rng, c, attractors)
      veliCore = c
      danceId = veli.danceId
      playIds.push(...veli.playIds)
    }
  }

  /**
   * Standing places on the dance floor, front row first. Built once: ~730 of
   * them, 23 KB, against re-sampling a packed floor every time somebody walks
   * on to it.
   */
  const danceSlots: DanceSlot[] = danceId >= 0 ? buildDanceSlots(field) : []
  /** slot -> agent index, or -1. */
  const danceOwner = new Int32Array(danceSlots.length).fill(-1)
  /** agent -> slot index, or -1. */
  const danceSlotOf = new Int32Array(maxAgents).fill(-1)
  /** How many slots the phase currently permits — a prefix of the front-first order. */
  let danceOpen = danceSlots.length
  /** Occupied slots, kept as a counter so nothing has to scan 700 of them. */
  let danceOccupied = 0

  /** Appeal multiplier for places outside the core, so most of the crowd stays. */
  const coreAppeal = new Float32Array(attractors.length)
  for (let i = 0; i < attractors.length; i += 1) {
    const core = cores[attractors[i].core]
    const out = Math.hypot(attractors[i].x - core.x, attractors[i].z - core.z) - core.radius
    coreAppeal[i] = out <= 0 ? 1 : 1 / (1 + out / 90)
  }
  /**
   * Multiplier from a site's OWN published curve, refreshed on `setHour`.
   *
   * The DJ floor and the play park each publish how busy they are through the
   * evening, and those two curves run in opposite directions — the floor fills
   * as the families leave. Fitting a second curve to either in this file is
   * exactly what their authors asked consumers not to do, so the phase
   * keyframes hold these two kinds at 1 and the published curve does the
   * shaping here.
   */
  const siteAppeal = new Float32Array(attractors.length).fill(1)
  /** Zone id -> the published zone, so capacities can be re-read on the clock. */
  const playZoneById = new Map<string, PlayZone>()
  if (playIds.length > 0) {
    for (const spot of playDestinations()) playZoneById.set(spot.id, spot.zone)
  }
  let stallCount = 0
  for (const attractor of attractors) if (attractor.kind === 'stall') stallCount += 1
  const scratch: RouteBuffer = createRouteBuffer(SCRATCH_WAYPOINTS)

  // Entry points: graph nodes near the edge of the surveyed region, plus the
  // ferry jetties. People walk into and out of the world, they do not blink in.
  // One ring per core: an agent arrives at its own core and leaves by it.
  const entryX: number[][] = cores.map(() => [])
  const entryZ: number[][] = cores.map(() => [])
  for (let c = 0; c < cores.length; c += 1) {
    const core = cores[c]
    // A ring around the edge of the core rather than the edge of the survey:
    // people should be walking into the party within a minute of appearing,
    // not trudging 600 m of empty residential street first. Spawning is still
    // kept well away from the camera, which is what actually matters.
    const inner = core.radius * 0.55
    for (let i = 0; i < graph.nodeCount; i += 1) {
      const x = graph.nodeX[i]
      const z = graph.nodeZ[i]
      const d = Math.hypot(x - core.x, z - core.z)
      if (d >= inner && d <= core.radius * 1.15) {
        entryX[c].push(x)
        entryZ[c].push(z)
      }
    }
    const jetty = { x: 0, z: 0 }
    for (const poi of layout.pois) {
      if (poi.kind !== 'amenity:ferry_terminal') continue
      if (Math.hypot(poi.x - core.x, poi.z - core.z) > core.radius * 1.3) continue
      if (!field.snap(poi.x, poi.z, jetty, 30)) continue
      entryX[c].push(jetty.x)
      entryZ[c].push(jetty.z)
    }
    if (entryX[c].length === 0) {
      // No graph node in the ring — happens if a core is given a radius much
      // smaller than the spacing of the surveyed streets around it. Fall back
      // to the nearest nodes there are, so the core still fills.
      const order: number[] = []
      for (let i = 0; i < graph.nodeCount; i += 1) order.push(i)
      order.sort(
        (a, b) =>
          Math.hypot(graph.nodeX[a] - core.x, graph.nodeZ[a] - core.z) -
          Math.hypot(graph.nodeX[b] - core.x, graph.nodeZ[b] - core.z),
      )
      for (const i of order.slice(0, 16)) {
        entryX[c].push(graph.nodeX[i])
        entryZ[c].push(graph.nodeZ[i])
      }
    }
  }

  const stats: CrowdFlowStats = {
    attractors: attractors.length,
    stalls: stallCount,
    groups: 0,
    spawned: 0,
    despawned: 0,
    routesRequested: 0,
    routeFailures: 0,
    unstuck: 0,
    danceSlots: 0,
    danceOpen: 0,
    dancers: 0,
    playZones: 0,
  }

  let nextGroupId = 1
  /** Target head-count per core, refreshed on the clock. */
  const coreWanted = new Int32Array(cores.length)
  /** Live head-count per core, refreshed with the active list. */
  const coreCount = new Int32Array(cores.length)
  const groupMembers = new Map<number, number[]>()
  // What each core's crowd converges on at midnight. At Fort Kochi that is the
  // Parade Ground and its stage; at Veli it is the dance floor in front of the
  // rig, which is the thing with the countdown coming out of it.
  const convergeIds: number[][] = cores.map(() => [])
  for (const attractor of attractors) {
    if (
      attractor.kind === 'ground' ||
      attractor.kind === 'stage' ||
      attractor.kind === 'dancefloor'
    ) {
      convergeIds[attractor.core].push(attractor.id)
    }
  }

  const flow: CrowdFlow = {
    motion,
    behaviourCode,
    groupId,
    coreOf,
    intensity,
    cores,
    attractors,
    maxAgents,
    active,
    activeCount: 0,
    phase: phaseAt(options.hour ?? 22),
    stats,
    setHour,
    think,
    tickAttractors,
    syncPopulation,
  }
  refreshSiteCurves(veliPhase(options.hour ?? 22))

  function setHour(hour: number): void {
    flow.phase = phaseAt(hour)
    refreshSiteCurves(veliPhase(hour))
  }

  /**
   * Re-read the two Veli contracts at the new phase.
   *
   * Cost: one pass over the 38 Veli attractors, once per clock change — not
   * per frame and not per agent.
   */
  function refreshSiteCurves(phase: number): void {
    if (danceId >= 0) {
      const floor = attractors[danceId]
      danceOpen = danceFloorTarget(phase, danceSlots.length)
      // Capacity IS the published head-count. `pickAttractor` turns people
      // away once occupancy reaches it, so the floor fills along the contract's
      // own curve — 38 at six o'clock, 639 by midnight — with no second curve
      // fitted here.
      floor.capacity = Math.max(1, danceOpen)
      // Appeal climbs with the floor so that, once the rig is the loudest thing
      // at Veli, it is also the most likely place to be sent.
      siteAppeal[danceId] = 0.5 + 3.5 * (danceOpen / Math.max(1, danceSlots.length))
    }
    if (playIds.length > 0) {
      // `activityAt` is the park's single shared busyness number: its swings
      // slow down at exactly the rate its children leave, and the crowd has to
      // use the same figure or the two drift apart.
      const activity = activityAt(phase)
      for (const id of playIds) {
        const attractor = attractors[id]
        const zone = playZoneById.get(attractor.name)
        attractor.capacity = Math.max(1, zone ? zonePopulation(zone, phase) : attractor.capacity)
        siteAppeal[id] = activity
      }
    }
    stats.danceSlots = danceSlots.length
    stats.danceOpen = danceOpen
    stats.playZones = playIds.length
    refreshCoreTargets()
  }

  /**
   * How many people each core should be holding right now.
   *
   * ABSOLUTE DEMAND, not a split of the ceiling. A core whose destinations
   * publish their own head-counts — Veli does, for every one of its 36 — asks
   * for the sum of those, so the DJ floor's 38 → 639 and the play park's slow
   * emptying move the crowd directly. A core without published counts, which
   * is the peninsula, asks for `PENINSULA_DEMAND` scaled by the phase; that is
   * the figure this layer was measured at and holds 30 fps on a mid Android.
   *
   * `maxAgents` is then only a ceiling: if the two cores together ask for more
   * than it allows, both are scaled down in proportion rather than one being
   * starved. An earlier version split the ceiling by each core's raw attractor
   * capacity, which handed Veli 429 of 1200 against the 751 its own contracts
   * asked for, and left a floor that should have held 639 holding 221.
   */
  function refreshCoreTargets(): void {
    const demand = new Float64Array(cores.length)
    for (let c = 0; c < cores.length; c += 1) {
      demand[c] = c === veliCore ? veliDemand() : PENINSULA_DEMAND * flow.phase.population
      demand[c] *= cores[c].share
    }
    let total = 0
    for (let c = 0; c < cores.length; c += 1) total += demand[c]
    const scale = total > maxAgents ? maxAgents / total : 1
    for (let c = 0; c < cores.length; c += 1) coreWanted[c] = Math.round(demand[c] * scale)
  }

  /** The sum of what Veli's own contracts say they are holding right now. */
  function veliDemand(): number {
    let total = 0
    for (const attractor of attractors) {
      if (attractor.core === veliCore) total += attractor.capacity
    }
    return total
  }

  // --- destinations ----------------------------------------------------------

  function pickAttractor(
    fromX: number,
    fromZ: number,
    forceConverge: boolean,
    core: number,
  ): number {
    const converge = convergeIds[core]
    const pool = forceConverge && converge.length > 0 ? converge : null
    const count = pool ? pool.length : attractors.length
    if (count === 0) return -1
    // Weighted reservoir sample — one pass, no allocation, honouring both the
    // phase appeal and "I am not walking 600 m for a samosa".
    let chosen = -1
    let total = 0
    for (let k = 0; k < count; k += 1) {
      const id = pool ? pool[k] : k
      const attractor = attractors[id]
      // Somebody at Veli is not sent to a café in Fort Kochi: there is no
      // walkable ground between the two and the route would simply fail.
      if (attractor.core !== core) continue
      if (attractor.occupancy >= attractor.capacity + attractor.maxQueue) continue
      // A floor that can hold 639 cannot ABSORB 639 at once. Its capacity
      // counts everybody whose destination it is, including the ones still
      // walking, and six hundred people converging on a 30 m back edge is a
      // standing jam rather than a crowd — measured at four thousand watchdog
      // firings per five minutes. Capping the intake at the number already
      // standing plus `DANCE_INTAKE` turns it into a steady trickle: the floor
      // still reaches its full published head-count, over about five minutes,
      // and everybody turned away in the meantime stands and watches from
      // behind, which is what a full floor actually produces.
      if (attractor.kind === 'dancefloor' && attractor.occupancy >= danceOccupied + DANCE_INTAKE) {
        continue
      }
      const appeal = flow.phase.weights[attractor.kind] * coreAppeal[id] * siteAppeal[id]
      if (appeal <= 0.001) continue
      const distance = Math.hypot(attractor.x - fromX, attractor.z - fromZ)
      // Gravity model with a 60 m "free" zone, so the next street along is not
      // unfairly penalised against the one you are standing in.
      const weight = appeal / (1 + Math.max(0, distance - 60) / 180)
      total += weight
      if (rng() * total < weight) chosen = id
    }
    return chosen
  }

  function clearRoute(i: number): void {
    routeCount[i] = 0
    routeIndex[i] = 0
    routePartial[i] = 0
  }

  /** Plan a walk and store it. False when the budget is spent or it failed. */
  function planRoute(i: number, tx: number, tz: number, budget: RouteBudget): boolean {
    if (budget.left <= 0) return false
    budget.left -= 1
    stats.routesRequested += 1
    finalX[i] = tx
    finalZ[i] = tz
    if (!findRoute(graph, field, motion.x[i], motion.z[i], tx, tz, scratch)) {
      stats.routeFailures += 1
      clearRoute(i)
      return false
    }
    const stored = Math.min(scratch.count, MAX_WAYPOINTS)
    const base = i * MAX_WAYPOINTS
    for (let k = 0; k < stored; k += 1) {
      routeX[base + k] = scratch.points[k * 2]
      routeZ[base + k] = scratch.points[k * 2 + 1]
    }
    routeCount[i] = stored
    // Skip waypoint 0: it is where we already stand.
    routeIndex[i] = stored > 1 ? 1 : 0
    routePartial[i] = scratch.count > stored ? 1 : 0
    return true
  }

  /**
   * The published way on to the floor nearest this person — its back edge.
   *
   * Not the nearest point of the rim: walking in from a wing puts somebody
   * level with the front rows, where there is never a gap, and they wedge
   * against the side of the pack. `DANCE_ENTRY` says where a body can
   * actually get on.
   */
  function danceEntryFor(fromX: number, fromZ: number, out: { x: number; z: number }): void {
    let best = 0
    let bestD = Infinity
    for (let k = 0; k < DANCE_ENTRY.length; k += 1) {
      const d = Math.hypot(DANCE_ENTRY[k][0] - fromX, DANCE_ENTRY[k][1] - fromZ)
      if (d < bestD) {
        bestD = d
        best = k
      }
    }
    out.x = DANCE_ENTRY[best][0]
    out.z = DANCE_ENTRY[best][1]
    if (!field.isWalkable(out.x, out.z)) field.snap(out.x, out.z, out, 8)
  }

  /**
   * Take the nearest free place to where this person is standing, front-first
   * among equals.
   *
   * Scans the open prefix once — 743 slots, a handful of times a second, which
   * is nothing — and weights by distance so somebody at the back edge takes a
   * back-edge gap instead of one twenty rows in. The `0.35 *` on depth is the
   * front bias: a gap near the barricade is worth walking three metres further
   * for, but not twenty.
   */
  function nearestFreeSlot(i: number): number {
    let best = -1
    let bestScore = Infinity
    const px = motion.x[i]
    const pz = motion.z[i]
    for (let k = 0; k < danceOpen; k += 1) {
      if (danceOwner[k] >= 0) continue
      const place = danceSlots[k]
      const distance = Math.hypot(place.x - px, place.z - pz)
      // Nobody crosses eighteen metres of packed bodies for a better spot;
      // they take what is near and shuffle forward later. Without this cap,
      // somebody standing at the back edge of a full floor is handed a gap
      // twenty rows in and spends the rest of the night pressed against the
      // people in between.
      if (distance > 18) continue
      const score = distance - 3.5 * place.intensity
      if (score < bestScore) {
        bestScore = score
        best = k
      }
    }
    if (best < 0) return -1
    danceOwner[best] = i
    danceSlotOf[i] = best
    danceOccupied += 1
    return best
  }

  /** Stand exactly on a reserved place, facing the decks. */
  function pinOnDanceFloor(i: number, slot: number, faceX: number, faceZ: number): void {
    const place = danceSlots[slot]
    motion.x[i] = place.x
    motion.z[i] = place.z
    motion.vx[i] = 0
    motion.vz[i] = 0
    motion.pinned[i] = 1
    motion.squeeze[i] = 0
    motion.hold[i] = 1
    // 1.35 people/m² at the peak, from the floor's own density curve.
    motion.density[i] = 6
    behaviourCode[i] = B_DANCING
    intensity[i] = place.intensity
    motion.faceX[i] = faceX
    motion.faceZ[i] = faceZ
    // Face the decks from the first frame. Turning into line over a second
    // would be a room full of people pivoting in unison, and anyone caught
    // mid-turn has their back to the DJ, which reads as broken instantly.
    motion.yaw[i] = headingOf(faceX - motion.x[i], faceZ - motion.z[i])
  }

  /**
   * One step of filtering into the crowd: hold a place, walk the last couple
   * of metres to it, then stand in it. Returns false when the floor is full.
   */
  function settleOnDanceFloor(i: number, attractor: Attractor): boolean {
    let slot = danceSlotOf[i]
    if (slot >= 0) {
      // Re-aim at the nearest gap as you inch in. Without this the floor
      // plateaus at about three quarters full: somebody who reserved a place
      // ten metres deep spends the rest of the night pressed against the
      // people in between, and blocks the way in behind them while they do.
      // Releasing first is safe — the place they held goes back into the pool
      // and is simply re-taken if it is still the nearest.
      const held = danceSlots[slot]
      if (Math.hypot(motion.x[i] - held.x, motion.z[i] - held.z) > 3) {
        releaseDanceSlot(i)
        slot = -1
      }
    }
    if (slot < 0) slot = nearestFreeSlot(i)
    if (slot < 0) return false
    const place = danceSlots[slot]
    if (Math.hypot(motion.x[i] - place.x, motion.z[i] - place.z) < 0.55) {
      pinOnDanceFloor(i, slot, attractor.faceX, attractor.faceZ)
      settling[i] = 0
      // Nobody leaves a floor they walked across a park to get onto after
      // ninety seconds.
      timer[i] = flow.phase.dwell * (1 + rng() * 1.8)
      return true
    }
    settling[i] = 1
    motion.squeeze[i] = 1
    motion.goalX[i] = place.x
    motion.goalZ[i] = place.z
    // NOT a final goal: the arrival easing zeroes desired speed inside 1.1 m,
    // which would leave somebody frozen just short of their own place for the
    // rest of the night. The pack does the decelerating here.
    motion.goalIsFinal[i] = 0
    motion.hold[i] = 0
    motion.pinned[i] = 0
    behaviourCode[i] = B_WALKING
    motion.prefSpeed[i] = baseSpeed[i] * 0.55
    return true
  }

  function releaseDanceSlot(i: number): void {
    const slot = danceSlotOf[i]
    if (slot < 0) return
    if (danceOwner[slot] === i) {
      danceOwner[slot] = -1
      danceOccupied -= 1
    }
    danceSlotOf[i] = -1
  }

  function leaveAttractor(i: number): void {
    releaseDanceSlot(i)
    motion.pinned[i] = 0
    motion.squeeze[i] = 0
    settling[i] = 0
    const id = target[i]
    if (id < 0) return
    const attractor = attractors[id]
    attractor.occupancy = Math.max(0, attractor.occupancy - 1)
    if (queueSlot[i] >= 0) {
      const at = attractor.queue.indexOf(i)
      if (at >= 0) attractor.queue.splice(at, 1)
      queueSlot[i] = -1
    }
    target[i] = -1
  }

  const aim = { x: 0, z: 0 }

  /** Choose and commit to the next destination. */
  function chooseDestination(i: number, budget: RouteBudget): void {
    leaveAttractor(i)
    const converge = rng() < flow.phase.convergence
    const id = pickAttractor(motion.x[i], motion.z[i], converge, coreOf[i])
    if (id < 0) {
      behaviourCode[i] = B_IDLING
      motion.hold[i] = 1
      timer[i] = 4 + rng() * 6
      return
    }
    const attractor = attractors[id]
    if (attractor.kind === 'dancefloor') {
      // Walk to the RIM, on the side you are coming from, and take a place
      // once you are there.
      //
      // The first version of this reserved a numbered slot before setting off
      // and walked straight at it. That does not work and it is worth saying
      // why: at the midnight density the floor is 639 people in 473 m², and a
      // slot handed out near the barricade is behind twenty rows of people who
      // are pinned and will not move. Agents wedged against the back of the
      // pack and the watchdog fired six thousand times in ten minutes. A real
      // person walks to the edge of the crowd and takes the nearest gap, which
      // is what `settleOnDanceFloor` now does.
      danceEntryFor(motion.x[i], motion.z[i], aim)
    } else if (attractor.maxQueue > 0) {
      aim.x = attractor.queueX
      aim.z = attractor.queueZ
    } else if (!field.randomPointNear(rng, attractor.x, attractor.z, attractor.spread, aim)) {
      aim.x = attractor.x
      aim.z = attractor.z
    }
    if (!planRoute(i, aim.x, aim.z, budget)) {
      // Budget spent this step — stand a moment and try again on the next think.
      behaviourCode[i] = B_IDLING
      motion.hold[i] = 1
      timer[i] = 0.6 + rng() * 1.5
      return
    }
    target[i] = id
    attractor.occupancy += 1
    motion.hold[i] = 0
    behaviourCode[i] =
      flow.phase.pace > 1.08 ? B_HURRYING : rng() < 0.3 ? B_STROLLING : B_WALKING
    timer[i] = 0
  }

  /** What someone does once they get where they were going. */
  function arrive(i: number): void {
    const id = target[i]
    motion.vx[i] *= 0.3
    motion.vz[i] *= 0.3
    if (id < 0) {
      behaviourCode[i] = B_IDLING
      motion.hold[i] = 1
      timer[i] = 5 + rng() * 10
      return
    }
    const attractor = attractors[id]
    const dwell = flow.phase.dwell * (0.45 + rng() * 1.3)
    motion.faceX[i] = attractor.faceX
    motion.faceZ[i] = attractor.faceZ

    if (attractor.kind === 'dancefloor') {
      if (settleOnDanceFloor(i, attractor)) return
      // The floor filled while this person was walking to it. Stand at the
      // rim and watch, which is what the overflow of a full floor actually
      // does, rather than standing inside the pack with nowhere to be.
      behaviourCode[i] = B_WATCHING
      motion.hold[i] = 1
      intensity[i] = 0.45
      timer[i] = dwell
      return
    }

    if (attractor.kind === 'playzone') {
      // The park says what each zone is FOR, and that beats anything this
      // layer could infer from a radius.
      behaviourCode[i] = attractor.behaviourHint >= 0 ? attractor.behaviourHint : B_WATCHING
      motion.hold[i] = 1
      // A bench is a seat, not a patch of ground: hold it exactly.
      motion.pinned[i] = behaviourCode[i] === B_SITTING ? 1 : 0
      intensity[i] = behaviourCode[i] === B_QUEUEING ? 0.35 : 0.2
      timer[i] = behaviourCode[i] === B_SITTING ? dwell * 2 : dwell
      return
    }

    if (attractor.maxQueue > 0 && attractor.queue.length < attractor.maxQueue) {
      attractor.queue.push(i)
      queueSlot[i] = attractor.queue.length - 1
      behaviourCode[i] = B_QUEUEING
      motion.hold[i] = 1
      timer[i] = 0
      return
    }

    if (attractor.kind === 'stage' || attractor.kind === 'ground') {
      behaviourCode[i] = flow.phase.convergence > 0.5 && rng() < 0.35 ? B_DANCING : B_WATCHING
    } else if (attractor.kind === 'viewpoint' || attractor.kind === 'landmark') {
      behaviourCode[i] = B_WATCHING
    } else if (attractor.kind === 'church') {
      behaviourCode[i] = rng() < 0.5 ? B_WATCHING : B_IDLING
    } else if (attractor.kind === 'beach') {
      behaviourCode[i] = rng() < 0.45 ? B_SITTING : B_STROLLING
    } else {
      behaviourCode[i] = B_BROWSING
    }
    // Strollers keep drifting; everybody else stands.
    motion.hold[i] = behaviourCode[i] === B_STROLLING ? 0 : 1
    intensity[i] = behaviourCode[i] === B_DANCING ? 0.7 : 0.25
    timer[i] = dwell
  }

  // --- per-agent think ---------------------------------------------------------

  function followRoute(i: number): boolean {
    const count = routeCount[i]
    if (count === 0) return false
    const base = i * MAX_WAYPOINTS
    let index = routeIndex[i]
    // Consume every waypoint already within reach, so a tight pair of corner
    // points does not make somebody walk backwards to touch one.
    while (index < count) {
      const dx = routeX[base + index] - motion.x[i]
      const dz = routeZ[base + index] - motion.z[i]
      const reach = index === count - 1 ? 1.4 : 2.2
      if (dx * dx + dz * dz > reach * reach) break
      index += 1
    }
    routeIndex[i] = index
    if (index >= count) return false
    motion.goalX[i] = routeX[base + index]
    motion.goalZ[i] = routeZ[base + index]
    // Only ease off at the end of the whole walk, not at every rounded corner.
    motion.goalIsFinal[i] = index === count - 1 && routePartial[i] === 0 ? 1 : 0
    return true
  }

  /**
   * Metres from the furthest-behind member of this group who is still trying to
   * keep up. Somebody who has stopped at a stall is not a straggler — waiting
   * for them would freeze the whole group for as long as they stand there.
   */
  function straggler(i: number): number {
    const members = groupMembers.get(groupId[i])
    if (!members || members.length < 2) return 0
    let worst = 0
    for (const member of members) {
      if (member === i || motion.active[member] === 0) continue
      if (motion.hold[member] === 1) continue
      const d = Math.hypot(motion.x[member] - motion.x[i], motion.z[member] - motion.z[i])
      if (d > worst) worst = d
    }
    return worst
  }

  function think(i: number, dt: number, budget: RouteBudget): void {
    if (motion.active[i] === 0) return
    timer[i] -= dt

    const leader = groupLeader[i]
    if (leader >= 0 && motion.active[leader] === 1) {
      thinkFollower(i, leader)
      return
    }

    motion.prefSpeed[i] = baseSpeed[i] * flow.phase.pace
    const behaviour = behaviourCode[i]

    // Watchdog. A surveyed centreline can still disagree with a footprint by a
    // metre, and a goal can end up on the wrong side of a wall; rather than
    // leave somebody pressed against it for the rest of the evening, notice the
    // lack of progress and give them somewhere else to be.
    if (motion.hold[i] === 0) {
      const moved = Math.hypot(motion.x[i] - stallX[i], motion.z[i] - stallZ[i])
      if (moved > 2) {
        stallX[i] = motion.x[i]
        stallZ[i] = motion.z[i]
        stallTime[i] = 0
        stallStrikes[i] = 0
      } else {
        stallTime[i] += dt
        // Filtering into a packed floor is legitimately slow — a couple of
        // metres through four rows of people takes a while — so give that case
        // a much longer leash before calling it stuck.
        if (stallTime[i] > (settling[i] === 1 ? 40 : 11)) {
          stallTime[i] = 0
          stallX[i] = motion.x[i]
          stallZ[i] = motion.z[i]
          stallStrikes[i] += 1
          stats.unstuck += 1
          clearRoute(i)
          if (stallStrikes[i] >= 3 && field.snap(motion.x[i], motion.z[i], aim, 10)) {
            // Third strike: step them onto clear floor. A metre of cheating is
            // worth more than a statue standing in a doorway all night.
            motion.x[i] = aim.x
            motion.z[i] = aim.z
            stallStrikes[i] = 0
          }
          chooseDestination(i, budget)
          return
        }
      }
    } else {
      stallTime[i] = 0
      stallX[i] = motion.x[i]
      stallZ[i] = motion.z[i]
    }

    if (behaviour === B_QUEUEING) {
      const id = target[i]
      if (id < 0) {
        chooseDestination(i, budget)
        return
      }
      const attractor = attractors[id]
      const slot = attractor.queue.indexOf(i)
      if (slot < 0) {
        // Served, or the stall gave up on us — wander off with the food.
        motion.hold[i] = 0
        behaviourCode[i] = B_BROWSING
        timer[i] = 10 + rng() * 20
        return
      }
      queueSlot[i] = slot
      // 0.75 m a head: a real queue at a Kochi stall, not a distanced one.
      const gx = attractor.queueX + attractor.queueDirX * slot * 0.75
      const gz = attractor.queueZ + attractor.queueDirZ * slot * 0.75
      motion.goalX[i] = gx
      motion.goalZ[i] = gz
      motion.goalIsFinal[i] = 1
      motion.hold[i] = Math.hypot(gx - motion.x[i], gz - motion.z[i]) < 0.6 ? 1 : 0
      motion.faceX[i] = attractor.x
      motion.faceZ[i] = attractor.z
      return
    }

    if (
      behaviour === B_WATCHING ||
      behaviour === B_DANCING ||
      behaviour === B_SITTING ||
      behaviour === B_IDLING ||
      behaviour === B_BROWSING
    ) {
      motion.hold[i] = 1
      if (timer[i] <= 0) chooseDestination(i, budget)
      return
    }

    if (behaviour === B_STROLLING) {
      // Drifting about near the current attractor rather than standing at it.
      if (followRoute(i)) return
      if (timer[i] <= 0) {
        chooseDestination(i, budget)
        return
      }
      const id = target[i]
      const cx = id >= 0 ? attractors[id].x : motion.x[i]
      const cz = id >= 0 ? attractors[id].z : motion.z[i]
      const spread = id >= 0 ? attractors[id].spread : 12
      if (field.randomPointNear(rng, cx, cz, spread, aim)) {
        planRoute(i, aim.x, aim.z, budget)
      }
      return
    }

    if (behaviour === B_WAITING) {
      // Hold until the group closes up, but never for ever.
      if (straggler(i) < 3.5 || timer[i] <= -14) {
        motion.hold[i] = 0
        behaviourCode[i] = B_WALKING
      }
      return
    }

    if (behaviour === B_LEAVING) {
      if (!followRoute(i)) releaseAgent(i)
      return
    }

    // Walking or hurrying.
    motion.hold[i] = 0

    // On the floor, or at the edge of it, with the floor as your destination:
    // take a place now. Waiting for the route to finish does not work, because
    // the route's last waypoint is on ground that four hundred people are
    // standing on — the walker stops dead at the crowd's edge, the waypoint is
    // never reached, `arrive` is never called, and the watchdog fires instead.
    // Measured: 4 114 watchdog firings in five simulated minutes, against 7
    // for the whole of Fort Kochi.
    const destination = target[i]
    if (destination >= 0 && attractors[destination].kind === 'dancefloor') {
      const floor = attractors[destination]
      // 20 m from the centroid reaches a dozen metres past the floor's back
      // edge. It has to be generous, because `DANCE_ENTRY` is five points and
      // 380 people heading for them funnel into a standing jam well short of
      // the floor — measured, and it gridlocked at four thousand watchdog
      // firings every five minutes. Letting anyone within reach take a place
      // dissolves the funnel; the 18 m cap in `nearestFreeSlot` is what stops
      // that becoming a walk through the pack.
      const distance = Math.hypot(motion.x[i] - floor.x, motion.z[i] - floor.z)
      if (settling[i] === 1 || distance < 20) {
        if (settleOnDanceFloor(i, floor)) {
          clearRoute(i)
          return
        }
        // No place within reach. Only give up and watch once actually AT the
        // floor: somebody still fifteen metres out should keep walking in, not
        // stop dead because the nearest gap is beyond their reach from there.
        if (distance < 13) {
          clearRoute(i)
          behaviourCode[i] = B_WATCHING
          motion.hold[i] = 1
          motion.faceX[i] = floor.faceX
          motion.faceZ[i] = floor.faceZ
          intensity[i] = 0.45
          timer[i] = flow.phase.dwell * 0.6
          return
        }
      }
    }

    if (followRoute(i)) {
      if (straggler(i) > 7) {
        behaviourCode[i] = B_WAITING
        motion.hold[i] = 1
        timer[i] = 0
      }
    } else if (routePartial[i] === 1) {
      // Long walk stored in legs — continue from where this one ended.
      planRoute(i, finalX[i], finalZ[i], budget)
    } else {
      arrive(i)
    }
  }

  /** Followers hold a slot beside and behind their leader. */
  function thinkFollower(i: number, leader: number): void {
    // --- the dance floor is slotted, so a follower needs a place of their own
    // rather than a formation slot beside somebody standing in one. A
    // formation slot on a packed floor is somebody standing inside four other
    // people.
    if (behaviourCode[leader] === B_DANCING && motion.pinned[leader] === 1) {
      let slot = danceSlotOf[i]
      if (slot < 0) slot = nearestFreeSlot(i)
      if (slot >= 0) {
        const place = danceSlots[slot]
        if (Math.hypot(motion.x[i] - place.x, motion.z[i] - place.z) < 0.55) {
          pinOnDanceFloor(i, slot, motion.faceX[leader], motion.faceZ[leader])
        } else {
          motion.goalX[i] = place.x
          motion.goalZ[i] = place.z
          motion.goalIsFinal[i] = 0
          motion.pinned[i] = 0
          motion.squeeze[i] = 1
          motion.hold[i] = 0
          behaviourCode[i] = B_WALKING
          motion.prefSpeed[i] = baseSpeed[i] * 0.55
        }
        return
      }
      // No place left on the floor: fall through and stand beside the group.
    } else if (danceSlotOf[i] >= 0) {
      // The leader has moved on; give the place back rather than leak it.
      releaseDanceSlot(i)
      motion.pinned[i] = 0
    }

    const yaw = motion.yaw[leader]
    const forwardX = Math.sin(yaw)
    const forwardZ = Math.cos(yaw)
    // Right of travel is (forwardZ, -forwardX) with x east and z south.
    const side = groupSlot[i * 2]
    const back = groupSlot[i * 2 + 1]
    const gx = motion.x[leader] + forwardZ * side - forwardX * back
    const gz = motion.z[leader] - forwardX * side - forwardZ * back
    if (field.isWalkable(gx, gz)) {
      motion.goalX[i] = gx
      motion.goalZ[i] = gz
    } else if (field.snap(gx, gz, aim, 6)) {
      motion.goalX[i] = aim.x
      motion.goalZ[i] = aim.z
    } else {
      motion.goalX[i] = motion.x[leader]
      motion.goalZ[i] = motion.z[leader]
    }

    const leaderBehaviour = behaviourCode[leader]
    const leaderMoving =
      leaderBehaviour === B_WALKING ||
      leaderBehaviour === B_HURRYING ||
      leaderBehaviour === B_STROLLING ||
      leaderBehaviour === B_LEAVING
    // A slot beside a moving leader is a thing you TRACK, not a destination you
    // arrive at: easing off near it leaves followers trudging at a third of
    // their pace for the whole walk, which then has the leader waiting for them
    // for ever. Only the final settling-in beside a stopped leader is an
    // arrival.
    motion.goalIsFinal[i] = leaderMoving ? 0 : 1
    const distance = Math.hypot(motion.x[i] - motion.goalX[i], motion.z[i] - motion.goalZ[i])
    // Walk at your group's pace, lengthening your stride when you fall behind.
    motion.prefSpeed[i] = leaderMoving
      ? Math.max(motion.speed[leader], baseSpeed[i] * 0.5) * (1 + Math.min(0.45, distance * 0.1))
      : baseSpeed[i] * flow.phase.pace

    if (leaderBehaviour === B_LEAVING) {
      behaviourCode[i] = B_LEAVING
      motion.hold[i] = 0
      return
    }

    if (
      leaderBehaviour === B_WATCHING ||
      leaderBehaviour === B_DANCING ||
      leaderBehaviour === B_SITTING ||
      leaderBehaviour === B_IDLING ||
      leaderBehaviour === B_BROWSING ||
      leaderBehaviour === B_QUEUEING ||
      leaderBehaviour === B_WAITING
    ) {
      // Settle in beside them, then do what they are doing. Somebody waiting at
      // a stall gets company standing idle, not a second person in the queue.
      if (distance < 1.2) {
        behaviourCode[i] = leaderBehaviour === B_QUEUEING ? B_IDLING : leaderBehaviour
        motion.hold[i] = 1
        motion.pinned[i] = motion.pinned[leader] === 1 && leaderBehaviour === B_SITTING ? 1 : 0
        intensity[i] = intensity[leader]
        motion.faceX[i] = motion.faceX[leader]
        motion.faceZ[i] = motion.faceZ[leader]
      } else {
        behaviourCode[i] = B_WALKING
        motion.hold[i] = 0
      }
      return
    }

    behaviourCode[i] = distance > 8 ? B_HURRYING : B_WALKING
    motion.hold[i] = 0
    motion.pinned[i] = 0
    motion.squeeze[i] = 0
  }

  // --- attractor bookkeeping ------------------------------------------------

  function tickAttractors(dt: number): void {
    for (const attractor of attractors) {
      if (attractor.queue.length === 0) continue
      attractor.serveTimer -= dt
      if (attractor.serveTimer > 0) continue
      const front = attractor.queue[0]
      if (motion.active[front] === 0) {
        attractor.queue.shift()
        continue
      }
      // Only start serving once the front of the queue has actually arrived.
      const reach = Math.hypot(
        attractor.queueX - motion.x[front],
        attractor.queueZ - motion.z[front],
      )
      if (reach > 1.6) {
        attractor.serveTimer = 0.5
        continue
      }
      attractor.queue.shift()
      queueSlot[front] = -1
      motion.hold[front] = 0
      behaviourCode[front] = B_BROWSING
      timer[front] = 12 + rng() * 25
      // A plate of food off a griddle takes the best part of a minute, and that
      // service time is what decides queue length: arrivals per stall are
      // roughly one every half minute at the busy hour, so anything quicker and
      // no tail ever forms.
      attractor.serveTimer = attractor.kind === 'stall' ? 18 + rng() * 28 : 22 + rng() * 38
    }
  }

  // --- population -------------------------------------------------------------

  function releaseAgent(i: number): void {
    const group = groupId[i]
    const members = groupMembers.get(group)
    if (members) {
      const at = members.indexOf(i)
      if (at >= 0) members.splice(at, 1)
      if (groupLeader[i] < 0) {
        // The leader is going: everybody left in the group goes independent,
        // otherwise they would follow whoever recycles this agent slot next.
        for (const member of members) groupLeader[member] = -1
      }
      if (members.length === 0) groupMembers.delete(group)
    }
    leaveAttractor(i)
    groupLeader[i] = -1
    groupId[i] = 0
    queueSlot[i] = -1
    leaving[i] = 0
    clearRoute(i)
    motion.active[i] = 0
    motion.hold[i] = 0
    motion.vx[i] = 0
    motion.vz[i] = 0
    motion.speed[i] = 0
    freeList.push(i)
    stats.groups = groupMembers.size
    stats.despawned += 1
  }

  function spawnGroup(
    core: number,
    viewerX: number,
    viewerZ: number,
    budget: RouteBudget,
  ): boolean {
    if (freeList.length === 0) return false
    const ringX = entryX[core]
    const ringZ = entryZ[core]
    if (ringX.length === 0) return false
    // Arrive from the edge, preferring a way in that is not under the camera.
    let entry = Math.floor(rng() * ringX.length)
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (Math.hypot(ringX[entry] - viewerX, ringZ[entry] - viewerZ) > 120) break
      entry = Math.floor(rng() * ringX.length)
    }
    // rng()*rng() skews small: most people are alone or in a pair, a few in a
    // family of five.
    const size = Math.min(freeList.length, 1 + Math.floor(rng() * rng() * 5))
    const group = nextGroupId
    nextGroupId = nextGroupId >= 65000 ? 1 : nextGroupId + 1
    const members: number[] = []
    let leader = -1

    for (let k = 0; k < size; k += 1) {
      const i = freeList.pop()
      if (i === undefined) break
      if (!field.randomPointNear(rng, ringX[entry], ringZ[entry], 6 + k * 1.5, aim)) {
        freeList.push(i)
        continue
      }
      motion.x[i] = aim.x
      motion.z[i] = aim.z
      motion.vx[i] = 0
      motion.vz[i] = 0
      motion.speed[i] = 0
      motion.yaw[i] = rng() * Math.PI * 2
      motion.density[i] = 0
      motion.hold[i] = 0
      motion.pinned[i] = 0
      motion.squeeze[i] = 0
      motion.active[i] = 1
      coreOf[i] = core
      danceSlotOf[i] = -1
      settling[i] = 0
      intensity[i] = 0.25
      // 1.2-1.5 m/s is the brief; the phase pace nudges the whole crowd.
      baseSpeed[i] = 1.2 + rng() * 0.32
      motion.prefSpeed[i] = baseSpeed[i] * flow.phase.pace
      motion.radius[i] = 0.21 + rng() * 0.07
      motion.goalX[i] = aim.x
      motion.goalZ[i] = aim.z
      motion.faceX[i] = aim.x
      motion.faceZ[i] = aim.z
      behaviourCode[i] = B_WALKING
      groupId[i] = group
      target[i] = -1
      queueSlot[i] = -1
      leaving[i] = 0
      timer[i] = 0
      stallTime[i] = 0
      stallStrikes[i] = 0
      stallX[i] = aim.x
      stallZ[i] = aim.z
      motion.goalIsFinal[i] = 0
      clearRoute(i)
      if (leader < 0) {
        leader = i
        groupLeader[i] = -1
      } else {
        groupLeader[i] = leader
        // Abreast of the leader and slightly behind — a family walking together.
        const rank = members.length
        groupSlot[i * 2] = (rank % 2 === 0 ? 1 : -1) * (0.7 + 0.35 * Math.floor(rank / 2))
        groupSlot[i * 2 + 1] = 0.45 + 0.5 * Math.floor(rank / 2) + rng() * 0.3
      }
      members.push(i)
      stats.spawned += 1
    }

    if (members.length === 0) return false
    groupMembers.set(group, members)
    stats.groups = groupMembers.size
    if (leader >= 0) chooseDestination(leader, budget)
    return true
  }

  function sendHome(i: number, budget: RouteBudget): void {
    const ringX = entryX[coreOf[i]]
    const ringZ = entryZ[coreOf[i]]
    if (ringX.length === 0) {
      releaseAgent(i)
      return
    }
    let best = 0
    let bestD = Infinity
    for (let k = 0; k < ringX.length; k += 1) {
      const d = Math.hypot(ringX[k] - motion.x[i], ringZ[k] - motion.z[i])
      if (d < bestD) {
        bestD = d
        best = k
      }
    }
    leaveAttractor(i)
    motion.hold[i] = 0
    if (planRoute(i, ringX[best], ringZ[best], budget)) {
      leaving[i] = 1
      behaviourCode[i] = B_LEAVING
    }
  }

  let spawnCredit = 0
  let departCredit = 0

  function refreshActive(): number {
    let count = 0
    stats.dancers = danceOccupied
    coreCount.fill(0)
    for (let i = 0; i < maxAgents; i += 1) {
      if (motion.active[i] === 1) {
        active[count++] = i
        coreCount[coreOf[i]] += 1
      }
    }
    flow.activeCount = count
    return count
  }

  function syncPopulation(
    dt: number,
    viewerX: number,
    viewerZ: number,
    budget: RouteBudget,
  ): void {
    let count = refreshActive()
    let wanted = 0
    for (let c = 0; c < cores.length; c += 1) wanted += coreWanted[c]
    // The cores are filled independently, so one that is already full does not
    // starve one that is empty. `neediest` is recomputed per group so a big
    // deficit at Veli is not filled 400 groups before Fort Kochi gets any.
    const neediest = (): number => {
      let best = -1
      let worstGap = 0
      for (let c = 0; c < cores.length; c += 1) {
        const gap = coreWanted[c] - coreCount[c]
        if (gap > worstGap) {
          worstGap = gap
          best = c
        }
      }
      return best
    }

    if (count < wanted) {
      // Let people in at a believable rate. The floor asks for 639 by midnight
      // and the whole world for twelve hundred, so the rate scales with how
      // many are wanted: a fixed 2.5 groups a second takes eight minutes of
      // wall clock to fill Veli, and the first visitor sees an empty field.
      spawnCredit += dt * Math.max(2.5, wanted * 0.02)
      let changed = false
      while (spawnCredit >= 1 && count < wanted && budget.left > 0) {
        const core = neediest()
        if (core < 0) break
        spawnCredit -= 1
        if (!spawnGroup(core, viewerX, viewerZ, budget)) break
        changed = true
        count += 1
        coreCount[core] += 1
      }
      if (changed) refreshActive()
    } else if (count > wanted + 8) {
      // Thin out: send whole groups to the exits, the furthest away first, so
      // people disappear off-camera rather than in front of the visitor. Rate
      // limited like arrivals — a crowd drains over minutes, not in one step.
      spawnCredit = 0
      departCredit += dt * 0.6
      if (departCredit < 1) return
      departCredit -= 1
      let worst = -1
      let worstD = 0
      for (let k = 0; k < count; k += 1) {
        const i = active[k]
        if (groupLeader[i] >= 0 || leaving[i] === 1) continue
        // Only thin a core that is actually over its own target, or Veli's
        // surplus is paid for out of Fort Kochi's crowd.
        if (coreCount[coreOf[i]] <= coreWanted[coreOf[i]]) continue
        const d = Math.hypot(motion.x[i] - viewerX, motion.z[i] - viewerZ)
        if (d > worstD) {
          worstD = d
          worst = i
        }
      }
      if (worst >= 0) sendHome(worst, budget)
    }
  }

  return flow
}
