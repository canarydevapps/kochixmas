import { CANAL_RECT as CHANNEL } from '../world/marine/composition'
import { DANCE_FLOOR, PLACES } from './site'
import { PARK_ZONE_SPOTS } from '../world/veli/parkSounds'
import { smoothstep } from './spatial'

/**
 * WHERE YOU ARE, BY EAR.
 *
 * The brief's test is that a player with their eyes shut should know where
 * they are standing. On the composed site that is delivered mostly by
 * POSITIONED sound — the canopy over the tree, the water along the channel,
 * the crowd thickening towards the dance floor, the PA throwing down the floor
 * — because a thing you can walk round and hear pan is worth more than a bed
 * that crossfades under you.
 *
 * What zones are still for, therefore, is two smaller jobs:
 *
 *  1. The NAME of the place, for the HUD and for debugging ("why is it quiet
 *     here?" is much easier to answer when the overlay says `bridge`).
 *  2. Trimming the one global bed. The air is not the same in all six places:
 *     under 69 m of canopy it is hushed and the leaves take over, out on the
 *     bridge deck you are exposed over open water, and on the dance floor you
 *     cannot hear air at all.
 *
 * An earlier revision had four zone beds on Fort Kochi's coordinates — Veli
 * Ground 1.6 km north, a beach that is not in this scene — so three of the
 * four could never play and the fourth played everywhere. These are the
 * composed site's own places, derived from the modules that render them.
 */

export type ZoneId = 'dance_floor' | 'tree_ground' | 'park' | 'promenade' | 'bridge' | 'open'

/* ------------------------------------------------------------------ *
 * The two sides of the canal
 * ------------------------------------------------------------------ */

/**
 * TREE SIDE and PARTY SIDE — the client's own names for the two banks, and the
 * only naming of them in the codebase.
 *
 *   Tree Side  = the land with the big lit tree and the palm walkway.
 *   Party Side = the land across the canal, reached by the arch bridge.
 *
 * Published HERE because this module's stated first job is "the NAME of the
 * place, for the HUD and for debugging", and because it is the only module
 * that already answers "where am I?" in words. It is deliberately NOT a
 * `ZoneDef`: the zones carry a `bedTrim` and adding two 200 m zones over the
 * top of the existing six would re-trim the ambience bed everywhere and change
 * a mix nobody asked to change. These are labels, and nothing else.
 *
 * THERE IS NO MINI-MAP COMPONENT IN THIS PROJECT YET. The brief asks for these
 * two names "everywhere, including the mini-map"; `src/components/Hud.tsx`
 * draws the clock, the controls and the sound panel and no map at all. So this
 * is the label source a mini-map should read when somebody builds one, rather
 * than a third copy of the canal's coordinates inside a UI component.
 *
 * A LATER BRIEF asked to "update the mini-map" when the land was shrunk, and
 * the answer was still that there is nothing to update. So that the next
 * attempt does not start by measuring the world again, here is what a mini-map
 * needs and where all of it already lives:
 *
 *   the outline to draw     `city/extent.LAND_EDGE`  -- the shoreline itself,
 *                           a closed ring in world metres, derived from the
 *                           footprints the festival modules publish.
 *   what is on the map      `city/extent.onLand`     -- clip markers to this,
 *                           not to a box; the land is not one.
 *   the frame to draw in    `city/extent.LAND_OUTER` / `LAND_CENTRE`
 *   the name of the place   `sideLabelAt` below.
 *
 * `sideLabelAt` deliberately still answers for a point off the land: it is
 * asked by the audio engine about emitters that sit out on the water, and
 * "which side of the canal is this" has an answer there. A map should ask
 * `onLand` first and `sideLabelAt` second.
 */
export type FestivalSide = 'tree-side' | 'party-side' | 'crossing'

export const SIDE_LABELS: Record<FestivalSide, string> = {
  'tree-side': 'Tree Side',
  'party-side': 'Party Side',
  // You are on the bridge, over the water, belonging to neither.
  crossing: 'The crossing',
}

/**
 * Which side of the canal a WORLD point is on.
 *
 * Both edges come from `CHANNEL` itself rather than from the "-171 and -145"
 * everybody quotes, so moving the bridge — which moves the channel with it,
 * and has already happened once in this project — moves this too.
 */
export function sideAt(_x: number, z: number): FestivalSide {
  let north = Infinity
  let south = -Infinity
  for (const p of CHANNEL) {
    if (p[1] < north) north = p[1]
    if (p[1] > south) south = p[1]
  }
  if (z < north) return 'party-side'
  if (z > south) return 'tree-side'
  return 'crossing'
}

/** The label a HUD or a mini-map should show for a world point. */
export function sideLabelAt(x: number, z: number): string {
  return SIDE_LABELS[sideAt(x, z)]
}

interface ZoneSpot {
  readonly x: number
  readonly z: number
  /** Metres from the centre that still count as fully inside the zone. */
  readonly radius: number
}

export interface ZoneDef {
  readonly id: ZoneId
  readonly label: string
  /** Empty for `open`, which is defined as "everywhere else". */
  readonly spots: readonly ZoneSpot[]
  /**
   * Width of the crossfade band straddling the zone edge, in metres. 13 m at a
   * walking pace of ~1.4 m/s is about nine seconds of transition: long enough
   * to feel like moving between places, short enough that you can tell you
   * have arrived. The spec asks for 10-15 m; this is the middle of it.
   */
  readonly feather: number
  /** Multiplier on the global breeze bed while you are in here. */
  readonly bedTrim: number
}

const FEATHER = 13

/** Centroid of the dance floor trapezoid, in world metres. */
const floor = PLACES.danceFloor

/**
 * The promenade is a 500 m ribbon, not a circle, so it gets a spot every
 * ~70 m along the stretch that is actually in the festival. Beyond the
 * southern end the walkway runs off towards the rest of Marine Drive, which
 * is backdrop: it is `open` down there, correctly.
 */
const PROMENADE_SPOTS: readonly ZoneSpot[] = [
  { x: 46, z: -160, radius: 20 },
  { x: 46, z: -90, radius: 20 },
  { x: 48, z: -20, radius: 20 },
  { x: 54, z: 60, radius: 20 },
  { x: 62, z: 140, radius: 20 },
  { x: 70, z: 215, radius: 20 },
]

export const ZONES: readonly ZoneDef[] = [
  {
    id: 'dance_floor',
    label: 'Dance floor',
    // 22 m deep, fanning from 13 m to 30 m wide: one spot covers it, and the
    // PA's own distance law does the rest of the work.
    spots: [{ x: floor.x, z: floor.z, radius: 24 }],
    feather: FEATHER,
    // You do not hear the air on a dance floor.
    bedTrim: 0.35,
  },
  {
    id: 'tree_ground',
    label: 'Under the rain tree',
    // The 34.6 m crown plus the stall ring at 19 m, plus a little apron.
    spots: [{ x: PLACES.tree.x, z: PLACES.tree.z, radius: 46 }],
    feather: FEATHER,
    // Hushed: the canopy emitter takes over from the open-air bed.
    bedTrim: 0.5,
  },
  {
    id: 'park',
    label: 'Play park',
    /*
     * FOLLOWS THE L. Was one 58 m circle on `PLACES.park` — the centre of the
     * park's BOUNDING BOX, which for a concave L measures 5.3 m outside the
     * park itself, and a 58 m reach from there also claimed the rain tree's
     * ground, part of the walkway and a slice of canal. These circles sit on
     * the park's own family knots, down the middle of both arms.
     */
    spots: PARK_ZONE_SPOTS,
    feather: FEATHER,
    bedTrim: 0.85,
  },
  {
    id: 'promenade',
    label: 'Promenade',
    spots: PROMENADE_SPOTS,
    feather: FEATHER,
    bedTrim: 1,
  },
  {
    id: 'bridge',
    label: 'Arch bridge',
    spots: [{ x: PLACES.bridge.x, z: PLACES.bridge.z, radius: 20 }],
    feather: FEATHER,
    // Out over open water with nothing either side: the most exposed spot on
    // the site, and it should sound like it.
    bedTrim: 1.25,
  },
  {
    id: 'open',
    label: 'The ground',
    spots: [],
    feather: FEATHER,
    bedTrim: 1,
  },
]

export type ZoneWeights = Record<ZoneId, number>

/**
 * How much of each zone applies at (x, z). Always sums to 1, so trimming the
 * bed by zone can never make it dip in a doorway or double on an overlap —
 * the classic crossfade bug where walking between two zones goes quiet.
 */
export function zoneWeights(x: number, z: number): ZoneWeights {
  const weights: ZoneWeights = {
    dance_floor: 0,
    tree_ground: 0,
    park: 0,
    promenade: 0,
    bridge: 0,
    open: 0,
  }
  let placed = 0
  for (const zone of ZONES) {
    if (zone.spots.length === 0) continue
    let best = 0
    for (const spot of zone.spots) {
      const d = Math.hypot(x - spot.x, z - spot.z)
      const half = zone.feather / 2
      // 1 inside (radius - half), 0 outside (radius + half), smooth across.
      best = Math.max(best, smoothstep(spot.radius + half, spot.radius - half, d))
    }
    weights[zone.id] = best
    placed += best
  }
  if (placed > 1) {
    // Overlapping places (the back of the dance floor is under the canopy):
    // share, do not stack.
    for (const zone of ZONES) weights[zone.id] /= placed
    placed = 1
  }
  weights.open = 1 - placed
  return weights
}

/** The zone that applies most here — for the HUD and the dev overlay. */
export function dominantZone(x: number, z: number): ZoneId {
  const w = zoneWeights(x, z)
  let bestId: ZoneId = 'open'
  let best = -1
  for (const zone of ZONES) {
    const v = w[zone.id]
    if (v > best) {
      best = v
      bestId = zone.id
    }
  }
  return bestId
}

/**
 * Level for the global breeze bed here: the zone trims, blended by the same
 * weights. Because the weights sum to 1 this is a weighted mean of the trims,
 * so it moves smoothly and can never spike.
 */
export function bedLevelAt(x: number, z: number): number {
  const w = zoneWeights(x, z)
  let level = 0
  for (const zone of ZONES) level += w[zone.id] * zone.bedTrim
  return level
}

/**
 * True on the dance floor proper — the trapezoid, not the zone's circle. Used
 * to decide when the crowd is close enough to be shouting over the PA.
 */
export function isOnDanceFloor(x: number, z: number): boolean {
  let inside = false
  for (let i = 0, j = DANCE_FLOOR.length - 1; i < DANCE_FLOOR.length; j = i++) {
    const a = DANCE_FLOOR[i]
    const b = DANCE_FLOOR[j]
    if (a[1] > z !== b[1] > z) {
      const cross = ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1] || 1e-9) + a[0]
      if (x < cross) inside = !inside
    }
  }
  return inside
}
