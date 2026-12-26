/**
 * THE KOCHI WATER METRO TERMINAL, as a contract.
 *
 * The second pier on the promenade, and deliberately NOT the luxury one. The
 * boat jetty at the bridge end (`marine/jetty`) is the show pier: yachts,
 * launches, a cruise vessel. This one is the city's commuter ferry stop, built
 * to the look of the real Kochi Water Metro terminals:
 *
 *   - a white terminal hall under a red Kerala-tile hip roof with a maroon
 *     fascia, the station board on the roof in Malayalam and English
 *     (the service's name only: no station name on it);
 *   - ticket counter and automatic fare gates inside the hall;
 *   - a covered steel walkway out over the water, a gangway, and a concrete
 *     FLOATING PONTOON running parallel to the shore under a light roof;
 *   - one 18 m electric catamaran lying alongside (purple hulls, white cabin
 *     with the blue wave, blue wheelhouse).
 *
 * No three.js, no JSX: navigation, the renderer and the tests all read the same
 * numbers from here, exactly as `jetty/jettySite.ts` does for the luxury pier.
 *
 * ---------------------------------------------------------------------------
 * WHERE, and why (world metres, +x east, +z south, the camera looks north).
 *
 * Looking OUT at the water from the promenade you face east, so "left" is
 * up-frame (-z) and "right" is down-frame (+z). The luxury jetty is the left
 * one; this terminal is to its right, rooted on the promenade's east kerb at
 * z = -48:
 *
 *   - between the 11 m-pitch promenade lamps at z -42.5 / -53.5, so its 10 m
 *     gate opens with no lamp, palm or bench standing in it;
 *   - its whole footprint stays down-frame of z = -58, which keeps 11 m of open
 *     water to the luxury jetty's launch loop (BOAT_LANES[3], whose hulls run
 *     no further down-frame than z = -69) and ~40 m of clear water to the
 *     luxury pontoon at z = -97.45, so you see water between the two piers;
 *   - the pier itself ends at x = 77.6 (77.68 with the end rail), inside
 *     aerial grid column L (x 60..80) -- SHORTENED 2026-12-24 from x = 90.6,
 *     because the owner found the walk out too long with few people about.
 *     The moored ferry lies just beyond, to x = 84.2: 66 m short of the cruise
 *     circuit's west end at x = 150, and 113 m down-frame of the canal.
 *
 * Frame (s, t): `s` from the shore root out over the water (due east), `t`
 * metres to the LEFT of that (north, up-frame), the same convention as the
 * luxury pier so anyone who has read one file can read the other.
 *
 * LEVELS follow the luxury pier's reasoning: hall and walkway are flush with
 * the promenade (y = 0, a zero step at the gate), the pontoon floats 0.85 m
 * over still water, and an 8 m gangway at 1 : 5.16 is the only slope.
 */

import { SEA_WALL_DROP } from '../walkway/paving'

export type Vec2 = readonly [number, number]

/* ----------------------------------------------------------- the frame --- */

/**
 * The shore root, world metres.
 *
 * x = 53.6 is 0.28-0.86 m INBOARD of the promenade's east kerb over the whole
 * gate span (the kerb runs x 53.88 at z -53 to 54.46 at z -43, measured off
 * `buildRibbon(WALKWAY, 12, 2).right`), so the hall's floor overlaps paving it
 * is level with and there is no sliver of anything between the two. The test
 * re-measures that against the ribbon.
 */
export const WATER_METRO_ROOT: Vec2 = [53.6, -48]

/** Unit direction of +s: due east, the same bearing as the luxury pier. */
const UX = 1
const UZ = 0

/** (s, t) for a world point. */
export function toWaterMetroFrame(x: number, z: number): Vec2 {
  const dx = x - WATER_METRO_ROOT[0]
  const dz = z - WATER_METRO_ROOT[1]
  return [dx * UX + dz * UZ, dx * UZ - dz * UX]
}

/** World metres for an (s, t) point. */
export function fromWaterMetroFrame(s: number, t: number): Vec2 {
  return [WATER_METRO_ROOT[0] + s * UX + t * UZ, WATER_METRO_ROOT[1] + s * UZ - t * UX]
}

/** Yaw of +s in world space, for laying a box along the frame. */
export const WATER_METRO_YAW = Math.atan2(UX, UZ)

/* ---------------------------------------------------------- the levels --- */

/** Hall and walkway: flush with the promenade. */
export const WM_DECK_Y = 0
/** Still water. The scene mounts the backwaters at exactly this. */
export const WM_WATER_Y = -SEA_WALL_DROP
/** The floating pontoon's walking surface: 0.85 m over still water. */
export const WM_PONTOON_Y = WM_WATER_Y + 0.85
/** Same limit the luxury pier publishes: a kerb you would not notice. */
export const WM_MAX_STEP = 0.18

/* -------------------------------------------------------- the platform --- */

export type WaterMetroZone = {
  readonly id: 'hall' | 'walkway' | 'gangway' | 'pontoon'
  readonly s0: number
  readonly s1: number
  readonly t0: number
  readonly t1: number
  /** Level y, or the y at the HIGH end of a slope. */
  readonly y: number
  /** Sloped zones only, along s: [s at `y`, s at `yLow`, yLow]. */
  readonly slope: readonly [number, number, number] | null
}

/** Half-width of the terminal hall, metres. Also the gate's half-width. */
export const HALL_HALF_WIDTH = 5
/** Hall depth, root to its seaward wall, metres. Was 13 before the shortening. */
export const HALL_DEPTH = 11
/**
 * Half-width of the covered walkway out over the water: the same as the
 * gangway's, so hall -> walkway -> gangway -> pontoon is one straight, 5.2 m
 * wide lane with no step-in or turn anywhere (owner, 2026-12-25: "don't make
 * it complicated to enter the boat, a direct, easy, straight way"). Was 1.8,
 * narrowing to a 1.2 gangway.
 */
export const WALKWAY_HALF_WIDTH = 2.6
/**
 * Where the walkway ends and the gangway starts, metres from the root.
 *
 * 12: the covered walkway is a 1 m neck now (it was 12 m), the rest of the
 * walk is the hall and the gangway, which cannot be shorter than 8 m without
 * going steeper than 1 : 5.
 */
export const GANGWAY_S0 = 12
/** Gangway length (horizontal), metres. 1.55 m of fall over 8 m = 1 : 5.16. */
export const GANGWAY_RUN = 8
/** Half the gangway's clear width: as wide as the walkway (was 1.2). */
export const GANGWAY_HALF_WIDTH = WALKWAY_HALF_WIDTH
/** The pontoon's landward face, metres from the root. */
export const PONTOON_S0 = GANGWAY_S0 + GANGWAY_RUN
/** Pontoon width across s, metres. */
export const PONTOON_DEPTH = 4
/** The pontoon's seaward face, where the ferry lies. */
export const PONTOON_S1 = PONTOON_S0 + PONTOON_DEPTH
/**
 * Pontoon extent along t: 20 m, for the 18 m ferry with a metre each end. Off
 * centre so the ferry's boarding door (`FERRY_DOOR_Z` forward of midships)
 * lies opposite the gangway mouth at t = 0.
 */
export const PONTOON_T0 = -11.2
export const PONTOON_T1 = 8.8

export const WATER_METRO_ZONES: readonly WaterMetroZone[] = [
  { id: 'hall', s0: 0, s1: HALL_DEPTH, t0: -HALL_HALF_WIDTH, t1: HALL_HALF_WIDTH, y: WM_DECK_Y, slope: null },
  {
    id: 'walkway',
    s0: HALL_DEPTH,
    s1: GANGWAY_S0,
    t0: -WALKWAY_HALF_WIDTH,
    t1: WALKWAY_HALF_WIDTH,
    y: WM_DECK_Y,
    slope: null,
  },
  {
    id: 'gangway',
    s0: GANGWAY_S0,
    s1: PONTOON_S0,
    t0: -GANGWAY_HALF_WIDTH,
    t1: GANGWAY_HALF_WIDTH,
    y: WM_DECK_Y,
    slope: [GANGWAY_S0, PONTOON_S0, WM_PONTOON_Y],
  },
  {
    id: 'pontoon',
    s0: PONTOON_S0,
    s1: PONTOON_S1,
    t0: PONTOON_T0,
    t1: PONTOON_T1,
    y: WM_PONTOON_Y,
    slope: null,
  },
]

function insideZone(zone: WaterMetroZone, s: number, t: number, pad: number): boolean {
  return s >= zone.s0 - pad && s <= zone.s1 + pad && t >= zone.t0 - pad && t <= zone.t1 + pad
}

/**
 * Walking height on the terminal, or `null` off it -- the counterpart of
 * `jettyHeightAt`. Zones meet only on seams where both answers agree.
 */
export function waterMetroHeightAt(x: number, z: number): number | null {
  // Cheap reject first: this runs on the player's hot path for every probe.
  if (x < WM_BOX.minX || x > WM_BOX.maxX || z < WM_BOX.minZ || z > WM_BOX.maxZ) return null
  const frame = toWaterMetroFrame(x, z)
  const s = frame[0]
  const t = frame[1]
  for (const zone of WATER_METRO_ZONES) {
    if (!insideZone(zone, s, t, 0)) continue
    if (!zone.slope) return zone.y
    const [sHigh, sLow, yLow] = zone.slope
    const k = Math.min(1, Math.max(0, (s - sHigh) / (sLow - sHigh)))
    return zone.y + (yLow - zone.y) * k
  }
  return null
}

/** True anywhere on the terminal, grown by `pad` metres on every side. */
export function inWaterMetroFootprint(x: number, z: number, pad = 0): boolean {
  if (
    x < WM_BOX.minX - pad ||
    x > WM_BOX.maxX + pad ||
    z < WM_BOX.minZ - pad ||
    z > WM_BOX.maxZ + pad
  ) {
    return false
  }
  const frame = toWaterMetroFrame(x, z)
  for (const zone of WATER_METRO_ZONES) {
    if (insideZone(zone, frame[0], frame[1], pad)) return true
  }
  return false
}

/** World bounding box of the walking surface. Axis-aligned because +s is east. */
export const WM_BOX = (() => {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const zone of WATER_METRO_ZONES) {
    for (const s of [zone.s0, zone.s1]) {
      for (const t of [zone.t0, zone.t1]) {
        const p = fromWaterMetroFrame(s, t)
        minX = Math.min(minX, p[0])
        maxX = Math.max(maxX, p[0])
        minZ = Math.min(minZ, p[1])
        maxZ = Math.max(maxZ, p[1])
      }
    }
  }
  return { minX, maxX, minZ, maxZ } as const
})()

/**
 * The gate in the promenade's sea-wall railing: the hall's full 10 m front,
 * like `JETTY_GATE`. Both the railing collider (`festivalSolids`) and the drawn
 * railing (`Scene.tsx` -> `Walkway railGap`) open over
 * `inWaterMetroFootprint(x, z, 1)`.
 */
export const WATER_METRO_GATE = { halfWidth: HALL_HALF_WIDTH, depth: HALL_DEPTH } as const

/* ------------------------------------------------------------ railings --- */

/**
 * Half-width of the boarding opening in the pontoon's seaward face, centred on
 * the gangway's line (t = 0), which is where the ferry's door lies at her berth.
 */
export const WM_BOARDING_HALF = 5

/**
 * Every railed edge, as (s, t) runs: the sides of the one straight lane out
 * (hall, walkway, gangway), the pontoon's landward face either side of the
 * gangway mouth, its two ends, and its seaward face beyond the boarding
 * opening. The gaps are the shore gate (s = 0), the lane itself, and -- since
 * 2026-12-25 -- 10 m of the seaward face opposite the ferry's door, where you
 * walk straight off the gangway to the boat. (Before: a 3.6 m walkway that
 * stepped in to a 2.4 m gangway, fare gates across the hall, and the seaward
 * face railed shut with the ferry behind it.) The opening has an unseen
 * 'shore' line at its edge instead (`WM_OPEN_EDGES`), as every bank does.
 */
export const WATER_METRO_RAILS: readonly (readonly [number, number, number, number])[] = [
  // Hall sides and seaward wall, open to the walkway in the middle.
  [0, HALL_HALF_WIDTH, HALL_DEPTH, HALL_HALF_WIDTH],
  [0, -HALL_HALF_WIDTH, HALL_DEPTH, -HALL_HALF_WIDTH],
  [HALL_DEPTH, WALKWAY_HALF_WIDTH, HALL_DEPTH, HALL_HALF_WIDTH],
  [HALL_DEPTH, -HALL_HALF_WIDTH, HALL_DEPTH, -WALKWAY_HALF_WIDTH],
  // Covered walkway.
  [HALL_DEPTH, WALKWAY_HALF_WIDTH, GANGWAY_S0, WALKWAY_HALF_WIDTH],
  [HALL_DEPTH, -WALKWAY_HALF_WIDTH, GANGWAY_S0, -WALKWAY_HALF_WIDTH],
  // Gangway, both sides: the same line as the walkway's, no step-in.
  [GANGWAY_S0, GANGWAY_HALF_WIDTH, PONTOON_S0, GANGWAY_HALF_WIDTH],
  [GANGWAY_S0, -GANGWAY_HALF_WIDTH, PONTOON_S0, -GANGWAY_HALF_WIDTH],
  // Pontoon: landward face less the gangway mouth, both ends, and the seaward
  // face either side of the boarding opening.
  [PONTOON_S0, GANGWAY_HALF_WIDTH, PONTOON_S0, PONTOON_T1],
  [PONTOON_S0, PONTOON_T0, PONTOON_S0, -GANGWAY_HALF_WIDTH],
  [PONTOON_S0, PONTOON_T1, PONTOON_S1, PONTOON_T1],
  [PONTOON_S0, PONTOON_T0, PONTOON_S1, PONTOON_T0],
  [PONTOON_S1, PONTOON_T0, PONTOON_S1, -WM_BOARDING_HALF],
  [PONTOON_S1, WM_BOARDING_HALF, PONTOON_S1, PONTOON_T1],
]

/** The boarding opening as an unseen stop just past the face, (s, t) runs. */
export const WM_OPEN_EDGES: readonly (readonly [number, number, number, number])[] = [
  [PONTOON_S1 + 0.05, -WM_BOARDING_HALF, PONTOON_S1 + 0.05, WM_BOARDING_HALF],
]

/**
 * The boarding edge for the prompt, WORLD [ax, az, bx, bz]: down the lane's
 * centre line from the top of the gangway to the opening, so the prompt is up
 * from the moment you start down the gangway and all the way to the boat.
 */
export const WM_BOARDING_EDGE: readonly [number, number, number, number] = (() => {
  const a = fromWaterMetroFrame(GANGWAY_S0, 0)
  const b = fromWaterMetroFrame(PONTOON_S1 - 0.4, 0)
  return [a[0], a[1], b[0], b[1]] as const
})()

export const WM_RAIL_RADIUS = 0.08
export const WM_RAIL_HEIGHT = 1.1

/* ------------------------------------------------------------ fittings --- */

/** A rectangle standing on the deck, (s, t) centre and extents, with a solid tag. */
export type WaterMetroBox = {
  readonly id: string
  readonly s: number
  readonly t: number
  /** Along s, metres. */
  readonly alongS: number
  /** Along t, metres. */
  readonly alongT: number
  readonly height: number
  /**
   * Solid tag. NOT 'barricade' even for the fare gates: that tag means the
   * stage's crowd barrier, and `partySide.test` rightly finds any on Tree Side.
   */
  readonly tag: 'stall' | 'bench'
}

/** The ticket counter, on the hall's north side. Its window faces south. */
export const WM_TICKET_COUNTER: WaterMetroBox = {
  id: 'ticket-counter',
  s: 4,
  t: 3.85,
  alongS: 3.4,
  alongT: 2,
  height: 2.4,
  tag: 'stall',
}

/**
 * NO FARE GATES. The four AFC cabinets that stood across the hall at s 7.5
 * were taken out on 2026-12-25 (owner: "don't make it complicated to enter
 * the boat"): the hall is one open floor from the promenade to the walkway.
 * Kept as an empty list so anything that walks the deck's boxes still can.
 */
export const WM_AFC_GATES: readonly WaterMetroBox[] = []

/**
 * Waiting seats: steel rows along both hall walls past the gates, and one row
 * on the pontoon facing the ferry. 6.4 m of clear lane between the hall rows.
 */
export const WM_SEATS: readonly WaterMetroBox[] = [
  { id: 'seat-hall-s', s: 9.8, t: -4.25, alongS: 2, alongT: 0.6, height: 0.85, tag: 'bench' },
  { id: 'seat-hall-n', s: 9.8, t: 4.25, alongS: 2, alongT: 0.6, height: 0.85, tag: 'bench' },
  { id: 'seat-entry-s', s: 3.5, t: -4.1, alongS: 3.2, alongT: 0.6, height: 0.85, tag: 'bench' },
  { id: 'seat-pontoon-s', s: PONTOON_S0 + 0.55, t: -7.6, alongS: 0.6, alongT: 4, height: 0.85, tag: 'bench' },
  // Clear of the 5.2 m gangway mouth (t +-2.6) by a metre.
  { id: 'seat-pontoon-n', s: PONTOON_S0 + 0.55, t: 5.8, alongS: 0.6, alongT: 4, height: 0.85, tag: 'bench' },
]

/** All the deck boxes navigation has to treat as solid. */
export const WM_BOXES: readonly WaterMetroBox[] = [WM_TICKET_COUNTER, ...WM_AFC_GATES, ...WM_SEATS]

/* --------------------------------------------------------------- roofs --- */

/** The hall's tile roof: eaves height, ridge height and its plan overhang. */
export const HALL_ROOF = {
  eaveY: 3.7,
  ridgeY: 5.9,
  /** Plan of the eaves, (s, t). */
  s0: -0.6,
  s1: HALL_DEPTH + 0.6,
  t0: -HALL_HALF_WIDTH - 0.8,
  t1: HALL_HALF_WIDTH + 0.8,
} as const

/** The walkway's and the pontoon's light steel roofs, underside heights. */
export const WALKWAY_ROOF_Y = 3.1
export const PONTOON_ROOF_Y = WM_PONTOON_Y + 3.0

/**
 * Roof posts, WORLD metres. Every one stands ON a railing line, so none is a
 * bollard in a walking lane; they are still published as solids because a
 * 0.12 m post is fatter than the 0.08 m rail it stands on.
 */
export const WM_POSTS: readonly { x: number; z: number; r: number; y: number }[] = (() => {
  const out: { x: number; z: number; r: number; y: number }[] = []
  const push = (s: number, t: number, r: number, y: number) => {
    const p = fromWaterMetroFrame(s, t)
    out.push({ x: p[0], z: p[1], r, y })
  }
  // Hall: four bays down each side wall, and the two seaward corners.
  for (const s of [0.3, 3.8, 7.3, HALL_DEPTH - 0.3]) {
    push(s, HALL_HALF_WIDTH, 0.14, WM_DECK_Y)
    push(s, -HALL_HALF_WIDTH, 0.14, WM_DECK_Y)
  }
  // Walkway canopy posts, every 4 m on both rails.
  for (let s = HALL_DEPTH + 2; s <= GANGWAY_S0; s += 4) {
    push(s, WALKWAY_HALF_WIDTH, 0.09, WM_DECK_Y)
    push(s, -WALKWAY_HALF_WIDTH, 0.09, WM_DECK_Y)
  }
  // Pontoon shed posts on the landward face, clear of the gangway mouth.
  for (const t of [PONTOON_T0 + 0.4, -7, -3.5, 3.5, PONTOON_T1 - 0.4]) push(PONTOON_S0, t, 0.1, WM_PONTOON_Y)
  // Seaward face: on its rails either side of the boarding opening, none in it.
  for (const t of [PONTOON_T0 + 0.4, -WM_BOARDING_HALF - 0.4, WM_BOARDING_HALF + 0.4, PONTOON_T1 - 0.4]) push(PONTOON_S1, t, 0.1, WM_PONTOON_Y)
  return out
})()

/* -------------------------------------------------------------- piles --- */

/** Pile positions, WORLD metres, under the parts that stand over water. */
export const WM_PILES: readonly { x: number; z: number; r: number }[] = (() => {
  const out: { x: number; z: number; r: number }[] = []
  const push = (s: number, t: number, r: number) => {
    const p = fromWaterMetroFrame(s, t)
    out.push({ x: p[0], z: p[1], r })
  }
  // The hall's seaward half stands on piles; its landward half is on the berm.
  for (const s of [3.5, 7, HALL_DEPTH - 0.5]) for (const t of [-4.6, 0, 4.6]) push(s, t, 0.22)
  for (let s = HALL_DEPTH + 2; s <= GANGWAY_S0; s += 4) for (const t of [-1.5, 1.5]) push(s, t, 0.2)
  // The pontoon floats; three guide piles on its LANDWARD side hold it in
  // plan, clear of the gangway mouth and of the ferry lying on the seaward face.
  for (const t of [-9, -4.5, 5]) push(PONTOON_S0 - 0.6, t, 0.26)
  return out
})()

/* ------------------------------------------------------------- the ferry --- */

/**
 * The moored ferry: an electric-hybrid aluminium catamaran in the Kochi Water
 * Metro livery. Lies alongside the pontoon's seaward face, bow north.
 *
 * 18 m by 6 m since the terminal was shortened (2026-12-24; it was the 24 m,
 * 100-passenger boat at 7 m). The real fleet runs 20-24 m boats; 18 m keeps
 * the same 3 : 1 length-to-beam the photographs show while sitting with the
 * smaller pontoon and the shorter walk.
 */
export const WM_FERRY = (() => {
  const length = 18
  const beam = 6
  /*
   * Hull side to pontoon face. 0.6 m: the pontoon's own fenders take 0.24 of
   * it and the boat's 0.17, leaving a hand's width of water between them, and
   * the cabin (set 0.6 m in from the sheer) clears the pontoon roof's eave
   * (which reaches PONTOON_S1 + 0.6) by half a metre.
   */
  const fender = 0.6
  const s = PONTOON_S1 + fender + beam / 2
  const t = (PONTOON_T0 + PONTOON_T1) / 2
  const at = fromWaterMetroFrame(s, t)
  return {
    length,
    beam,
    s,
    t,
    x: at[0],
    z: at[1],
    /**
     * World yaw that turns the boat's local +z (its bow) to point along +t.
     * A Y rotation sends local +z to (sin yaw, cos yaw); +t is (UZ, -UX).
     */
    yaw: Math.atan2(UZ, -UX),
  } as const
})()

/* ------------------------------------------------------------- lighting --- */

/**
 * Lamp heads, WORLD metres. All on ONE Points system. Cool white under the
 * steel roofs (the real terminals are LED-lit), warm under the tile roof.
 */
export const WM_LAMPS: readonly { x: number; z: number; y: number; warm: boolean }[] = (() => {
  const out: { x: number; z: number; y: number; warm: boolean }[] = []
  const add = (s: number, t: number, y: number, warm: boolean) => {
    const p = fromWaterMetroFrame(s, t)
    out.push({ x: p[0], z: p[1], y, warm })
  }
  for (const s of [2, 5.8, 9.6]) for (const t of [-3, 3]) add(s, t, HALL_ROOF.eaveY - 0.2, true)
  for (let s = HALL_DEPTH + 2; s <= GANGWAY_S0; s += 4) add(s, 0, WALKWAY_ROOF_Y - 0.15, false)
  for (let t = PONTOON_T0 + 2; t <= PONTOON_T1 - 1; t += 4) {
    add((PONTOON_S0 + PONTOON_S1) / 2, t, PONTOON_ROOF_Y - 0.15, false)
  }
  return out
})()

/** The two station boards on the hall roof: one faces the promenade, one the water. */
export const WM_SIGN_BOARDS: readonly {
  readonly s: number
  readonly t: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly facing: 1 | -1
}[] = [
  { s: HALL_ROOF.s0 + 1.1, t: 0, y: HALL_ROOF.eaveY + 0.95, width: 9.6, height: 1.5, facing: -1 },
  { s: HALL_ROOF.s1 - 1.1, t: 0, y: HALL_ROOF.eaveY + 0.95, width: 9.6, height: 1.5, facing: 1 },
]

/**
 * What the boards say. Malayalam first, the order the real boards use. No
 * station name (owner, 2026-12-25: "remove this location name from the
 * station"): the board names the service, and the world's own places are the
 * Pappanji landing and the Luxury jetty.
 */
export const WM_SIGN = {
  malayalam: 'കൊച്ചി വാട്ടർ മെട്രോ',
  english: 'KOCHI WATER METRO',
} as const

/** Where the passport stamp is taken: out on the pontoon by the ferry. */
export const WM_PASSPORT_SPOT = (() => {
  const p = fromWaterMetroFrame((PONTOON_S0 + PONTOON_S1) / 2, -3)
  return { x: p[0], z: p[1], radius: 8 } as const
})()
