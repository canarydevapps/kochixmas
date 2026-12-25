import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  Euler,
  Matrix4,
  Quaternion,
  Sphere,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
// The span is the canal's own width, measured off `CHANNEL` rather than typed
// here. `composition` imports only `boats/craft` and `island/outline`, neither
// of which touches this module, so this cannot cycle.
import { BRIDGE, CHANNEL_NORTH_BANK_Z, CHANNEL_SOUTH_BANK_Z, CHANNEL_WIDTH } from '../composition'
import { RAINBOW_BRIDGE } from '../survey'
// The promenade's walking surface is world y = 0 with the water SEA_WALL_DROP
// below it. Imported rather than copied so a re-levelled walkway breaks this
// loudly instead of drifting.
import { SEA_WALL_DROP } from '../walkway/paving'

/**
 * Geometry for the Rainbow Hanging Bridge (Mazhavil Paalam, മഴവിൽ പാലം) on
 * the Marine Drive walkway, Ernakulam — the GCDA footbridge of 1992 over the
 * mouth of the Market Canal (OSM way/798506492, 9.9799 N 76.2751 E).
 *
 * WHAT IT IS, read off photographs rather than remembered:
 *
 *   - TWO WHITE CONCRETE ARCHES, box section, each in its own INCLINED plane.
 *     Both feet of one arch stand on the SAME side of the walkway, about 4.6 m
 *     off the axis, at the foot of the stairs; the two arches lean in towards
 *     each other and nearly touch at the crown, 2 m apart, where a ladder of
 *     white concrete rungs and two brown steel lattice grilles (carrying the
 *     floodlights) ties them together. Seen from above they make a ")(";
 *     seen side-on, one big round arch with the second one just inside it;
 *     seen end-on from the steps, a tall pointed portal.
 *   - A "HANGING" DECK: each arch has ONE cable hub at its crown and a fan of
 *     about two dozen thin steel cables runs from it down to the posts of the
 *     deck railing on that side. No pier in the water.
 *   - A WIDE DECK, red/terracotta paved, that bulges to about 10 m across over
 *     the water and narrows to the stair width at each end. Its edge is a row
 *     of white concrete "swan-neck" posts curving outward, with steel tube
 *     rails, and its white fascia carries GREATER COCHIN DEVELOPMENT AUTHORITY
 *     in red letters on both sides.
 *   - ONE STRAIGHT FLIGHT OF 24 STEPS at each end, about 3 m wide, granite
 *     treads between white concrete side walls with steel tube handrails; no
 *     intermediate landing and no centre rail. A kiosk stands beside the foot
 *     of one flight.
 *   - At night the arches are traced in colour-changing LEDs — the "rainbow".
 *
 * Every real figure, with where it came from, is in `REAL_BRIDGE`. The model
 * departs from the real thing on purpose in three places: the flights are
 * wider (5.4 m clear, not 3.0 — `STAIR_CLEAR_WIDTH`) and taller (30 risers,
 * not 24 — `STAIR_RISERS`), and the DECK LENGTH:
 * the real deck is about 20 m over a canal mouth about 13 m wide; this world's
 * canal is 26 m wide (a composition decision, see `composition.CHANNEL`), so
 * the deck spans 31.2 m and the arches, which spring from the stair feet, are
 * scaled up with it by the real ratio of crown height to foot spread. The
 * people-sized parts — risers and treads, rails, mid-span deck width, arch
 * section, crown ladder — are real size.
 *
 * LOCAL COORDINATES (unchanged, so the scene mount is unchanged):
 *
 *   origin   centre of the bridge, ON the water surface (y = 0)
 *   +x       along the deck; the scene turns this to world -z (north)
 *   +y       up
 *   +z       across the deck; the scene turns this to world +x (east)
 *
 * The walkway is `BANK_Y` = SEA_WALL_DROP above the water, the deck
 * `STAIR_RISE` above the walkway.
 *
 * Draw calls: one concrete mesh, one steel mesh, one sign mesh, and at night
 * one LED mesh, one glow mesh and one pool quad.
 */

// ---------------------------------------------------------------------------
// The research
// ---------------------------------------------------------------------------

/**
 * THE REAL BRIDGE, in metres, with the source of every figure.
 *
 * Photographs used (reference only, none are copied into the repo): the
 * Wikimedia Commons set "Rainbow Bridge at Marine Drive, Kochi" (Dec 2018: the
 * stairs, the crown ladder, the deck from the water and from on top), the
 * Commons dusk view "RainbowBridge,Kochi", and the user's eight photographs
 * (2020s: granite steps, red paving, the satellite view).
 *
 *   risersPerFlight 24     COUNTED, twice: an intensity profile down the flight
 *                          in the Commons "Rainbow Bridge Entrance" photo
 *                          finds 24 nosings between the paving and the top
 *                          landing, and the user's head-on stair photo gives
 *                          24-25. A listing site's user note says "about 15
 *                          steps"; the photographs do not support that.
 *   riser 0.15             Scaled off a 1.7 m adult standing on the 7th step.
 *   tread 0.28             Estimate; the flight reads at about 28 degrees.
 *   stairClearWidth 3.0    Scaled off the people on the flight (3.0-3.2 m).
 *   deckRise 3.6           24 x 0.15. Cross-checked against the side views
 *                          from the canal: deck 3.5-4 m above the walkway.
 *   footprintLength 31     OSM way/798506492's long axis, foot to foot.
 *   deckLength 20          Side views: the flat deck is about 2/3 of the
 *                          foot-to-foot length, the rest is the two flights.
 *   canalMouthWidth 13     OSM way/755937128, bank to bank at the bridge.
 *   deckMaxWidth 10.4      Satellite: the two rows of railing posts are about
 *                          0.37 of the bridge's length apart at mid-span.
 *   archFootSpread 9.2     Satellite: the feet at each end, about 0.29 of the
 *                          length apart.
 *   archCrownGap 2.0       Clear gap between the arches at the ladder, from
 *                          the end-on photographs (2.3 x the arch width).
 *   crownAboveWalkway 12   Side views: about 8.4 m above the deck.
 *   archWidth 0.85         End-on views, against the crown gap.
 *   archDepth 0.55         Side views, at the crown; the legs thicken toward
 *                          the feet.
 *   cablesPerArch 24       Counted, roughly, at the hubs (20-30 each).
 *   postPitch 1.25         Side view: ~17 posts along the straight fascia.
 *   railHeight 1.05        Against the people at the rail.
 *   built 1992             Wikipedia, "Marine Drive, Kochi"; GCDA project.
 */
export const REAL_BRIDGE = {
  risersPerFlight: 24,
  riser: 0.15,
  tread: 0.28,
  stairClearWidth: 3.0,
  deckRise: 3.6,
  footprintLength: 31,
  deckLength: 20,
  canalMouthWidth: 13,
  deckMaxWidth: 10.4,
  archFootSpread: 9.2,
  archCrownGap: 2.0,
  crownAboveWalkway: 12,
  archWidth: 0.85,
  archDepth: 0.55,
  cablesPerArch: 24,
  postPitch: 1.25,
  railHeight: 1.05,
  built: 1992,
} as const

/** The real bridge's crown height over its foot-to-foot length: 12 / 31. */
export const ARCH_RISE_RATIO = REAL_BRIDGE.crownAboveWalkway / REAL_BRIDGE.footprintLength

// ---------------------------------------------------------------------------
// The resolved dimensions
// ---------------------------------------------------------------------------

/**
 * Clear span between the abutments: the canal's own width, so the deck lands
 * on both banks however the channel is re-cut.
 */
export const DEFAULT_SPAN = CHANNEL_WIDTH

/** The surveyed walking line of the real bridge (OSM way/180345777). */
export const SURVEY_SPAN = RAINBOW_BRIDGE.span

/** Deck seated this far onto each bank past the water's edge. */
export const ABUTMENT_OVERLAP = 2.6

/** Total length of the deck plate, bank seat to bank seat. */
export function deckLength(span: number = DEFAULT_SPAN): number {
  return span + 2 * ABUTMENT_OVERLAP
}

/** The walkway, local y: one sea wall above the water. */
export const BANK_Y = SEA_WALL_DROP

/**
 * Steps in each flight, and their rise and going.
 *
 * DELIBERATE DEPARTURE: the real flight has 24 risers (3.6 m). The world's
 * flight has 30 risers of the SAME researched 0.15 m rise and 0.28 m going,
 * so the deck stands 4.5 m above the promenade and 6.9 m above the canal,
 * leaving a 6 m clear boat opening under the fascia (see `BOAT_OPENING`).
 * The extra 0.9 m was asked for so a future boat route can pass under.
 */
export const STAIR_RISERS = 30
export const STAIR_RISER = REAL_BRIDGE.riser
export const STAIR_TREAD = REAL_BRIDGE.tread
/** Walkway to deck: 30 x 0.15 = 4.5 m. */
export const STAIR_RISE = STAIR_RISERS * STAIR_RISER
/**
 * Horizontal length of a flight, top nosing to bottom nosing: 29 treads, the
 * 30th riser landing on the walkway. 8.12 m.
 */
export const STAIR_RUN = (STAIR_RISERS - 1) * STAIR_TREAD
/**
 * Clear width between the stair walls — and of the forecourt and the walking
 * corridor. 5.4 m.
 *
 * DELIBERATE DEPARTURE, asked for by the owner ("step side make more wider"):
 * the real flight is about 3.0 m (`REAL_BRIDGE.stairClearWidth`), which reads
 * as a pinch point once a festival crowd is going up and coming down at once.
 * 1.8 x the real width lets two streams pass with room to spare. The deck's
 * lens now swells from this width at the head of each flight (not 3.0 m) to
 * the unchanged 10 m at mid-span, so the flight meets the deck flush, wall
 * line to rail line, with no step in or out.
 *
 * The bound: the arch legs come down just OUTSIDE the stair walls (feet at
 * |z| = 4.6, footing blocks reaching in to 3.85). At 5.4 m the outer wall face
 * is at 2.9 and the leg's inner face never comes within 0.5 m of the walking
 * width below head height — see the "wider flights" tests. Much wider and the
 * flight would have to run between the arch feet, which it cannot.
 */
export const STAIR_CLEAR_WIDTH = 5.4
/** Half the clear width between the stair walls — and of the walking corridor. */
export const STAIR_CLEAR_HALF_WIDTH = STAIR_CLEAR_WIDTH / 2
/** The stair side walls, white concrete upstands. */
export const STAIR_WALL = 0.2
/** Out-to-out half width of a flight. */
export const STAIR_OUTER_HALF_WIDTH = STAIR_CLEAR_HALF_WIDTH + STAIR_WALL
/** The side wall's top above the walkway at the foot of the flight. */
export const STAIR_WALL_FOOT = 0.35

/** The walking surface above the WATER, local y. */
export const DEFAULT_DECK_HEIGHT = BANK_Y + STAIR_RISE

/** The deck's widest clear half-width, at mid-span. */
export const DECK_MID_CLEAR_HALF_WIDTH = 5.0
/** Rail posts and fascia, outboard of the clear width. */
export const WALKWAY_EDGE_CLEARANCE = 0.2
/** Out-to-out width of the deck at its widest. */
export const DEFAULT_DECK_WIDTH = 2 * (DECK_MID_CLEAR_HALF_WIDTH + WALKWAY_EDGE_CLEARANCE)

/** Structural slab under the paving, and the deeper edge beam / fascia. */
export const DECK_THICKNESS = 0.35
export const FASCIA_DEPTH = 0.9

/** Handrail top above the surface it guards. */
export const RAILING_HEIGHT = REAL_BRIDGE.railHeight

/** OSM way id, kept as a seed. */
export const DEFAULT_SEED = 798506492

/**
 * Each approach, measured from the deck end: the flight (8.12 m) and then a
 * level paved forecourt to the promenade. 12 m, as before, so the composition,
 * the park and the jetty that are laid off the approach feet do not move.
 */
export const APPROACH_LENGTH = 12

/** How far an approach climbs: the whole stair. */
export function approachRise(deckHeight: number = DEFAULT_DECK_HEIGHT): number {
  return deckHeight - BANK_Y
}
export const APPROACH_RISE = approachRise()

/** Local |x| of an approach foot, where the forecourt meets the promenade. */
export function approachFootX(span: number = DEFAULT_SPAN): number {
  return deckLength(span) / 2 + APPROACH_LENGTH
}

/** Deck plus both approaches, end to end. */
export function walkLength(span: number = DEFAULT_SPAN): number {
  return deckLength(span) + 2 * APPROACH_LENGTH
}

/**
 * Where the approach is OPEN at the sides, metres past the deck end: the
 * level forecourt between the foot of the flight and the promenade. The stair
 * walls stop at the foot; nothing is railed past it. Published for
 * `marine/overlook`, which cuts its solid railing from the same two numbers.
 */
export const APPROACH_GATE = {
  near: STAIR_RUN + 0.3,
  far: APPROACH_LENGTH,
} as const

/** The WORLD y of the walking surface on the deck, given the waterline mount. */
export const DECK_WORLD_Y = DEFAULT_DECK_HEIGHT - SEA_WALL_DROP

export type BridgeDims = {
  span: number
  /** Crown of the arches above the WALKWAY. */
  archRise: number
  /** Walking surface above the water. */
  deckHeight: number
  /** Out-to-out deck width at its widest. */
  deckWidth: number
}

/** Local |x| of the arch feet: near the foot of each flight. */
export function archFootX(span: number = DEFAULT_SPAN): number {
  return deckLength(span) / 2 + STAIR_RUN * 0.85
}

/** Crown above the walkway, at the real ratio to the foot-to-foot length. */
export const DEFAULT_ARCH_RISE = ARCH_RISE_RATIO * 2 * archFootX()

/** Highest point of the structure, local y. */
export const DEFAULT_CROWN_Y = BANK_Y + DEFAULT_ARCH_RISE

export function resolveDims(partial?: Partial<BridgeDims>): BridgeDims {
  return {
    span: partial?.span ?? DEFAULT_SPAN,
    archRise: partial?.archRise ?? DEFAULT_ARCH_RISE,
    deckHeight: partial?.deckHeight ?? DEFAULT_DECK_HEIGHT,
    deckWidth: partial?.deckWidth ?? DEFAULT_DECK_WIDTH,
  }
}

/** The walking surface, local y. */
export function deckSurfaceY(deckHeight: number = DEFAULT_DECK_HEIGHT): number {
  return deckHeight
}

/** Clear width between the rails at the deck's widest. */
export function walkableWidth(deckWidth: number = DEFAULT_DECK_WIDTH): number {
  return deckWidth - 2 * WALKWAY_EDGE_CLEARANCE
}

export const DEFAULT_DECK_SURFACE_Y = deckSurfaceY()
export const DEFAULT_WALKABLE_WIDTH = walkableWidth()
export const DEFAULT_DECK_LENGTH = deckLength()

/** Paint and tolerance between a hull and the lowest concrete. */
export const SOFFIT_MARGIN = 0.02

/**
 * Water to the lowest thing over the channel — the fascia's bottom edge.
 * 5.98 m: the stairs put the deck 4.5 m above the promenade (6.9 m above the
 * water) and the deepest concrete under it is the 0.9 m fascia.
 */
export function navigationClearance(deckHeight: number = DEFAULT_DECK_HEIGHT): number {
  return deckHeight - FASCIA_DEPTH - SOFFIT_MARGIN
}
export const DEFAULT_NAVIGATION_CLEARANCE = navigationClearance()

/**
 * THE BOAT OPENING under the deck, for a future boat route. Nothing stands in
 * the water: the deck is carried by the two bank seats and the arches, whose
 * feet are on the promenade beyond the stairs. The opening is the channel's
 * full bank-to-bank width, water surface to fascia bottom.
 *
 * WORLD frame (the bridge is mounted with local +x = world -z, local +z =
 * world +x): the channel runs east-west under the bridge, so the opening is
 * bounded in z by the two banks and spans the deck's whole width in x.
 */
export const BOAT_OPENING = {
  /** World y of the water surface. */
  waterY: -SEA_WALL_DROP,
  /** World y of the lowest concrete over the channel. */
  soffitY: -SEA_WALL_DROP + DEFAULT_NAVIGATION_CLEARANCE,
  /** Water to soffit. */
  clearHeight: DEFAULT_NAVIGATION_CLEARANCE,
  /** Bank to bank, world z. */
  zMin: CHANNEL_NORTH_BANK_Z,
  zMax: CHANNEL_SOUTH_BANK_Z,
  /** Clear width (bank to bank). */
  width: CHANNEL_SOUTH_BANK_Z - CHANNEL_NORTH_BANK_Z,
  /** World x across which the deck overhead is at least this low: its full width. */
  xMin: BRIDGE[0] - (DECK_MID_CLEAR_HALF_WIDTH + WALKWAY_EDGE_CLEARANCE),
  xMax: BRIDGE[0] + (DECK_MID_CLEAR_HALF_WIDTH + WALKWAY_EDGE_CLEARANCE),
} as const

// ---------------------------------------------------------------------------
// The walking surface
// ---------------------------------------------------------------------------

/**
 * Clear half-width of the deck at local |x|: each edge is ONE TRUE CIRCULAR
 * ARC, deck end to deck end, swelling from the stair width at the head of each
 * flight to `DECK_MID_CLEAR_HALF_WIDTH` at mid-span — the round lens the
 * satellite view and the photographs along the deck show (radius ~36.5 m).
 */
export function deckClearHalfWidthAt(x: number, span: number = DEFAULT_SPAN): number {
  const half = deckLength(span) / 2
  const ax = Math.abs(x)
  if (ax >= half) return STAIR_CLEAR_HALF_WIDTH
  const sag = DECK_MID_CLEAR_HALF_WIDTH - STAIR_CLEAR_HALF_WIDTH
  const r = (half * half + sag * sag) / (2 * sag)
  return STAIR_CLEAR_HALF_WIDTH + Math.sqrt(r * r - ax * ax) - (r - sag)
}

/** Radius of the deck edge's plan arc, metres. */
export function deckPlanRadius(span: number = DEFAULT_SPAN): number {
  const half = deckLength(span) / 2
  const sag = DECK_MID_CLEAR_HALF_WIDTH - STAIR_CLEAR_HALF_WIDTH
  return (half * half + sag * sag) / (2 * sag)
}

/** Line of the rail posts (and of the solid railing), local |z|, at local x. */
export function deckRailZ(x: number, span: number = DEFAULT_SPAN): number {
  return deckClearHalfWidthAt(x, span) + WALKWAY_EDGE_CLEARANCE / 2
}

/** Outer face of the fascia, local |z|. */
export function deckOuterHalfWidthAt(x: number, span: number = DEFAULT_SPAN): number {
  return deckClearHalfWidthAt(x, span) + WALKWAY_EDGE_CLEARANCE
}

/**
 * Height of a stair tread ABOVE THE WALKWAY, `u` metres out from the deck end.
 *
 * Exact steps, not a ramp: tread k (1..23) spans u in [(k-1) g, k g) at
 * 3.6 - 0.15 k, and past the 23rd tread the 24th riser drops to the walkway.
 * Every riser is 0.15 m, under the body's 0.20 m step-down limit, so a walker
 * goes down without leaving the ground and up by stepping.
 */
export function stairHeightAt(u: number): number {
  if (u <= 0) return STAIR_RISE
  const k = Math.min(STAIR_RISERS, Math.floor(u / STAIR_TREAD) + 1)
  return STAIR_RISE - k * STAIR_RISER
}

/**
 * THE WALKING SURFACE, local y, at local (x, z) — or null where there is no
 * bridge underfoot. Deck (lens), then the flights, then the level forecourts.
 * `z` defaults to the axis. Lateral limits are the RAIL LINES, so the drawn
 * rail and the solid one stand on the surface they guard.
 */
export function bridgeSurfaceY(dims: BridgeDims, x: number, z = 0): number | null {
  const ax = Math.abs(x)
  const az = Math.abs(z)
  const halfDeck = deckLength(dims.span) / 2
  if (ax <= halfDeck) {
    return az <= deckRailZ(ax, dims.span) ? deckSurfaceY(dims.deckHeight) : null
  }
  if (az > STAIR_CLEAR_HALF_WIDTH + STAIR_WALL / 2) return null
  const u = ax - halfDeck
  if (u > APPROACH_LENGTH) return null
  const rise = dims.deckHeight - BANK_Y
  // A caller that overrides the deck height gets its own stair, scaled.
  return BANK_Y + (stairHeightAt(u) * rise) / STAIR_RISE
}

/** Local |x| of the k-th riser's face (k = 1 at the top, 24 at the bottom). */
export function riserX(k: number, span: number = DEFAULT_SPAN): number {
  return deckLength(span) / 2 + (k - 1) * STAIR_TREAD
}

// ---------------------------------------------------------------------------
// The arches
// ---------------------------------------------------------------------------

/** Arch feet, local |z| (centreline), and crown, local |z|. */
export const ARCH_FOOT_Z = REAL_BRIDGE.archFootSpread / 2
export const ARCH_CROWN_Z = REAL_BRIDGE.archCrownGap / 2 + REAL_BRIDGE.archWidth / 2
/** Section across the arch (normal to its plane) and in its plane. */
export const ARCH_WIDTH = REAL_BRIDGE.archWidth
export const ARCH_DEPTH_CROWN = REAL_BRIDGE.archDepth
export const ARCH_DEPTH_FOOT = 0.9
/**
 * Shape exponent: h = rise (1 - |t|^p). 2.6 gives the full round shoulders and
 * steep legs of the photographs — at the quarter points it sits at 0.85 of
 * the rise, between a parabola (0.75) and a semicircle (0.87).
 */
export const ARCH_SHAPE = 2.6

/** Height above the walkway at normalised station t (0 crown, +/-1 feet). */
export function archHeightAt(t: number, archRise: number = DEFAULT_ARCH_RISE): number {
  const u = Math.min(1, Math.abs(t))
  return archRise * (1 - Math.pow(u, ARCH_SHAPE))
}

/** In-plane depth of the section at station t: thicker toward the feet. */
export function archDepthAt(t: number): number {
  const u = Math.min(1, Math.abs(t))
  return ARCH_DEPTH_CROWN + (ARCH_DEPTH_FOOT - ARCH_DEPTH_CROWN) * u * u * u
}

/**
 * A point on the centreline of the arch whose feet are on `side` (+1 = +z).
 * The arch is planar: z falls linearly with height from the foot line to the
 * crown, which is what makes it lean.
 */
export function archPoint(
  dims: BridgeDims,
  t: number,
  side: 1 | -1,
  target: Vector3 = new Vector3(),
): Vector3 {
  const h = archHeightAt(t, dims.archRise)
  const z = ARCH_FOOT_Z - (ARCH_FOOT_Z - ARCH_CROWN_Z) * (h / dims.archRise)
  return target.set(t * archFootX(dims.span), BANK_Y + h, side * z)
}

/** Unit normal of an arch's plane, pointing outboard and up. */
export function archPlaneNormal(dims: BridgeDims, side: 1 | -1): Vector3 {
  return new Vector3(0, ARCH_FOOT_Z - ARCH_CROWN_Z, dims.archRise).normalize().multiply(new Vector3(1, 1, side))
}

/** The lean from vertical, radians. */
export function archLean(dims: BridgeDims = resolveDims()): number {
  return Math.atan2(ARCH_FOOT_Z - ARCH_CROWN_Z, dims.archRise)
}

/** Centreline samples of one arch, foot to foot. */
export function archCentreline(dims: BridgeDims, side: 1 | -1, segments = 64): Vector3[] {
  return archStations(segments).map((t) => archPoint(dims, t, side))
}

/**
 * Stations along the arch, denser near the feet where the curve turns
 * fastest. Symmetric, with one exactly on the crown.
 */
export function archStations(segments: number): number[] {
  const half = Math.max(2, Math.ceil(segments / 2))
  const out: number[] = []
  for (let i = -half; i <= half; i++) {
    const s = i / half
    // sin easing packs stations toward |t| = 1.
    out.push(Math.sign(s) * Math.sin((Math.abs(s) * Math.PI) / 2))
  }
  return out
}

/** Local x of the crown ladder's rungs, and of the two lower ties. */
export const LADDER_RUNGS_X = [-1.9, 0, 1.9] as const
export const LADDER_TIES_X = [-5.2, 5.2] as const

/** Normalised arch station at local x. */
export function archStationAt(x: number, span: number = DEFAULT_SPAN): number {
  return x / archFootX(span)
}

/**
 * The cable hub of the arch on `side`: one point on the arch's soffit at the
 * crown, from which the whole fan hangs.
 */
export function cableHub(dims: BridgeDims, side: 1 | -1): Vector3 {
  const p = archPoint(dims, 0, side)
  // In the arch's plane, square to the deck axis: "up" at the crown.
  const up = new Vector3(0, dims.archRise, -side * (ARCH_FOOT_Z - ARCH_CROWN_Z)).normalize()
  return p.addScaledVector(up, -ARCH_DEPTH_CROWN / 2 - 0.08)
}

/** Local x of every cable's anchor on the deck edge. */
export function cableAnchorXs(span: number = DEFAULT_SPAN): number[] {
  const n = REAL_BRIDGE.cablesPerArch
  const reach = span / 2 - 1.6
  return Array.from({ length: n }, (_, i) => -reach + (2 * reach * i) / (n - 1))
}

/** Where the cable at local x meets its post, local coordinates. */
export function cableAnchor(dims: BridgeDims, x: number, side: 1 | -1): Vector3 {
  return new Vector3(
    x,
    deckSurfaceY(dims.deckHeight) + RAILING_HEIGHT + 0.12,
    side * (deckRailZ(x, dims.span) + 0.12),
  )
}

// ---------------------------------------------------------------------------
// What a body cannot walk through (local plan, for navigation)
// ---------------------------------------------------------------------------

/** A plan capsule in local bridge coordinates: (x, z) to (x, z), radius r. */
export type LocalCapsule = { ax: number; az: number; bx: number; bz: number; r: number }

/**
 * The rail lines, both sides, foot of one flight to foot of the other: the
 * stair walls, the straight deck over the bank seats, and the lens edge.
 * Sampled every half metre so the curved edge is followed within a centimetre.
 */
export function railPolylines(span: number = DEFAULT_SPAN): [number, number][][] {
  const halfDeck = deckLength(span) / 2
  const foot = halfDeck + STAIR_RUN
  const out: [number, number][][] = []
  for (const side of [1, -1] as const) {
    const line: [number, number][] = [[-foot, side * deckRailZ(foot, span)]]
    const steps = Math.ceil((2 * halfDeck) / 0.25)
    for (let i = 0; i <= steps; i++) {
      const x = -halfDeck + (2 * halfDeck * i) / steps
      line.push([x, side * deckRailZ(x, span)])
    }
    line.push([foot, side * deckRailZ(foot, span)])
    out.push(line)
  }
  return out
}

/**
 * The arch legs where a body can meet them: from the foot to where the leg
 * clears 2.2 m, plus the footing block. Four legs.
 */
export function archLegCapsules(dims: BridgeDims = resolveDims()): LocalCapsule[] {
  const out: LocalCapsule[] = []
  // Station where the leg is 2.2 m up.
  const t = Math.pow(1 - 2.2 / dims.archRise, 1 / ARCH_SHAPE)
  for (const side of [1, -1] as const) {
    for (const end of [1, -1] as const) {
      const foot = archPoint(dims, end, side)
      const high = archPoint(dims, end * t, side)
      out.push({ ax: foot.x, az: foot.z, bx: high.x, bz: high.z, r: ARCH_DEPTH_FOOT / 2 + 0.05 })
    }
  }
  return out
}

/** The footing block under each arch foot: square, this half-size. */
export const ARCH_PLINTH_HALF = 0.75

/**
 * The kiosk beside the foot of the south flight, west side (local -x, -z):
 * the real one sells ice cream and juice beside the steps. Local plan box.
 */
export const KIOSK = {
  x0: -(DEFAULT_DECK_LENGTH / 2 + 0.45),
  x1: -(DEFAULT_DECK_LENGTH / 2 + 3.35),
  z0: -(STAIR_OUTER_HALF_WIDTH + 0.3),
  z1: -(STAIR_OUTER_HALF_WIDTH + 2.2),
  height: 2.6,
} as const

/** An axis-aligned plan box in WORLD metres. */
export type WorldPlanRect = {
  readonly minX: number
  readonly maxX: number
  readonly minZ: number
  readonly maxZ: number
}

/**
 * THE BRIDGEHEADS, in the WORLD frame, for anything placed beside them (the
 * "I ❤ KOCHI" sign, the bank railing, crowd spots): at each bank, from the
 * deck end to the approach foot on the promenade.
 *
 *   walk   the flight and its level forecourt, wall face to wall face — the
 *          paving a visitor walks up from. Keep it clear.
 *   whole  everything the bridge stands on that bank: the walk plus the arch
 *          footings either side and, on the south bank, the kiosk.
 *
 * `south` is the Tree Side end (world +z of the canal), `north` Party Side.
 * The mount is local +x = world -z, local +z = world +x; local -x is south.
 */
export const BRIDGEHEAD_FOOTPRINT: {
  readonly south: { readonly walk: WorldPlanRect; readonly whole: WorldPlanRect }
  readonly north: { readonly walk: WorldPlanRect; readonly whole: WorldPlanRect }
} = (() => {
  const halfDeck = DEFAULT_DECK_LENGTH / 2
  const reach = ARCH_FOOT_Z + ARCH_PLINTH_HALF
  const at = (sign: 1 | -1) => {
    // World z of the deck end and of the approach foot on this bank.
    const a = BRIDGE[1] + sign * halfDeck
    const b = BRIDGE[1] + sign * (halfDeck + APPROACH_LENGTH)
    const minZ = Math.min(a, b)
    const maxZ = Math.max(a, b)
    const walk = {
      minX: BRIDGE[0] - STAIR_OUTER_HALF_WIDTH,
      maxX: BRIDGE[0] + STAIR_OUTER_HALF_WIDTH,
      minZ,
      maxZ,
    }
    // The kiosk is at local -z (world -x), beside the south flight.
    const west = sign > 0 ? Math.max(reach, Math.abs(KIOSK.z1)) : reach
    return { walk, whole: { minX: BRIDGE[0] - west, maxX: BRIDGE[0] + reach, minZ, maxZ } }
  }
  return { south: at(1), north: at(-1) }
})()

// ---------------------------------------------------------------------------
// Painter: bake colour into vertices, merge into one geometry
// ---------------------------------------------------------------------------

export type XYZ = readonly [number, number, number]

export type Painter = {
  add(geometry: BufferGeometry, hex: string, position?: XYZ, rotation?: XYZ, scale?: XYZ): void
  build(): BufferGeometry
}

export function createPainter(): Painter {
  const parts: BufferGeometry[] = []
  const matrix = new Matrix4()
  const quaternion = new Quaternion()
  const euler = new Euler()
  const translation = new Vector3()
  const scaling = new Vector3()
  const color = new Color()

  return {
    add(geometry, hex, position, rotation, scale) {
      translation.set(position?.[0] ?? 0, position?.[1] ?? 0, position?.[2] ?? 0)
      euler.set(rotation?.[0] ?? 0, rotation?.[1] ?? 0, rotation?.[2] ?? 0)
      quaternion.setFromEuler(euler)
      scaling.set(scale?.[0] ?? 1, scale?.[1] ?? 1, scale?.[2] ?? 1)
      matrix.compose(translation, quaternion, scaling)
      geometry.applyMatrix4(matrix)

      // A geometry that already carries per-vertex colour (the paving, the
      // steps) keeps it; everything else is painted flat.
      if (!geometry.getAttribute('color')) {
        color.set(hex)
        const count = geometry.attributes.position.count
        const colors = new Float32Array(count * 3)
        for (let i = 0; i < count; i++) {
          colors[i * 3] = color.r
          colors[i * 3 + 1] = color.g
          colors[i * 3 + 2] = color.b
        }
        geometry.setAttribute('color', new BufferAttribute(colors, 3))
      }

      // Primitives carry material groups and uvs; either would split or
      // refuse the merge.
      geometry.clearGroups()
      for (const name of Object.keys(geometry.attributes)) {
        if (name !== 'position' && name !== 'normal' && name !== 'color') {
          geometry.deleteAttribute(name)
        }
      }
      if (!geometry.getAttribute('normal')) geometry.computeVertexNormals()
      parts.push(geometry.index ? geometry.toNonIndexed() : geometry)
      if (geometry.index) geometry.dispose()
    },

    build() {
      const merged = mergeGeometries(parts, false)
      for (const part of parts) part.dispose()
      parts.length = 0
      if (!merged) throw new Error('bridgeGeometry: nothing to merge')
      merged.computeBoundingSphere()
      return merged
    },
  }
}

// ---------------------------------------------------------------------------
// Primitive builders
// ---------------------------------------------------------------------------

/**
 * Sweeps a circular section along a polyline with parallel-transport frames.
 * Used for every steel tube: rails, posts, cables.
 */
export function sweepTube(
  centres: readonly Vector3[],
  radii: readonly number[],
  radialSegments = 8,
  capEnds = true,
): BufferGeometry {
  const n = centres.length
  if (n < 2) throw new Error('sweepTube: need at least two stations')
  if (radii.length !== n) throw new Error('sweepTube: one radius per station')

  const tangents: Vector3[] = []
  for (let i = 0; i < n; i++) {
    const a = centres[Math.max(0, i - 1)]
    const b = centres[Math.min(n - 1, i + 1)]
    const tangent = new Vector3().subVectors(b, a)
    if (tangent.lengthSq() < 1e-12) tangent.copy(tangents[i - 1] ?? new Vector3(0, 1, 0))
    tangents.push(tangent.normalize())
  }

  const normals: Vector3[] = []
  const binormals: Vector3[] = []
  let carried = new Vector3(0, 1, 0)
  if (Math.abs(tangents[0].dot(carried)) > 0.9) carried = new Vector3(1, 0, 0)
  for (let i = 0; i < n; i++) {
    const tangent = tangents[i]
    const normal = carried.clone().addScaledVector(tangent, -carried.dot(tangent))
    if (normal.lengthSq() < 1e-10) {
      normal.set(0, 1, 0).addScaledVector(tangent, -tangent.y)
      if (normal.lengthSq() < 1e-10) normal.set(1, 0, 0).addScaledVector(tangent, -tangent.x)
    }
    normal.normalize()
    normals.push(normal)
    binormals.push(new Vector3().crossVectors(tangent, normal).normalize())
    carried = normal
  }

  const ringCount = radialSegments
  const vertexCount = n * ringCount + (capEnds ? 2 : 0)
  const positions = new Float32Array(vertexCount * 3)
  const indices: number[] = []
  const point = new Vector3()

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < ringCount; j++) {
      const angle = (j / ringCount) * Math.PI * 2
      point
        .copy(centres[i])
        .addScaledVector(normals[i], Math.cos(angle) * radii[i])
        .addScaledVector(binormals[i], Math.sin(angle) * radii[i])
      const v = (i * ringCount + j) * 3
      positions[v] = point.x
      positions[v + 1] = point.y
      positions[v + 2] = point.z
    }
  }

  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < ringCount; j++) {
      const j2 = (j + 1) % ringCount
      const a = i * ringCount + j
      const b = i * ringCount + j2
      const c = (i + 1) * ringCount + j
      const d = (i + 1) * ringCount + j2
      indices.push(a, b, c)
      indices.push(b, d, c)
    }
  }

  if (capEnds) {
    const startCentre = n * ringCount
    const endCentre = startCentre + 1
    positions[startCentre * 3] = centres[0].x
    positions[startCentre * 3 + 1] = centres[0].y
    positions[startCentre * 3 + 2] = centres[0].z
    positions[endCentre * 3] = centres[n - 1].x
    positions[endCentre * 3 + 1] = centres[n - 1].y
    positions[endCentre * 3 + 2] = centres[n - 1].z
    for (let j = 0; j < ringCount; j++) {
      const j2 = (j + 1) % ringCount
      indices.push(startCentre, j2, j)
      indices.push(endCentre, (n - 1) * ringCount + j, (n - 1) * ringCount + j2)
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

/** A straight tube between two points. */
function strut(from: Vector3, to: Vector3, radius: number, radialSegments = 6): BufferGeometry {
  return sweepTube([from.clone(), to.clone()], [radius, radius], radialSegments, true)
}

/**
 * Sweeps a RECTANGULAR section along a polyline, flat-shaded per face: the
 * concrete arches. `across[i]` is the unit direction of the section's width
 * at station i, `widths`/`depths` its two dimensions. The depth direction is
 * tangent x across.
 */
export function sweepBox(
  centres: readonly Vector3[],
  across: readonly Vector3[],
  widths: readonly number[],
  depths: readonly number[],
): BufferGeometry {
  const n = centres.length
  const positions: number[] = []
  const normals: number[] = []
  const corner = (i: number, su: number, sv: number, out: Vector3): Vector3 => {
    const a = centres[Math.max(0, i - 1)]
    const b = centres[Math.min(n - 1, i + 1)]
    const tangent = new Vector3().subVectors(b, a).normalize()
    const depthDir = new Vector3().crossVectors(tangent, across[i]).normalize()
    return out
      .copy(centres[i])
      .addScaledVector(across[i], (su * widths[i]) / 2)
      .addScaledVector(depthDir, (sv * depths[i]) / 2)
  }
  // Four faces: (+across), (-across), (+depth), (-depth), each as a strip.
  const faces: [number, number, number, number][] = [
    [1, -1, 1, 1],
    [-1, 1, -1, -1],
    [1, 1, -1, 1],
    [-1, -1, 1, -1],
  ]
  const p00 = new Vector3()
  const p01 = new Vector3()
  const p10 = new Vector3()
  const p11 = new Vector3()
  const e1 = new Vector3()
  const e2 = new Vector3()
  const nrm = new Vector3()
  for (const [u0, v0, u1, v1] of faces) {
    for (let i = 0; i < n - 1; i++) {
      corner(i, u0, v0, p00)
      corner(i, u1, v1, p01)
      corner(i + 1, u0, v0, p10)
      corner(i + 1, u1, v1, p11)
      e1.subVectors(p10, p00)
      e2.subVectors(p01, p00)
      nrm.crossVectors(e1, e2).normalize()
      // Make sure it faces away from the centreline.
      const mid = new Vector3().addVectors(p00, p11).multiplyScalar(0.5)
      const c = new Vector3().addVectors(centres[i], centres[i + 1]).multiplyScalar(0.5)
      const flip = nrm.dot(mid.sub(c)) < 0
      if (flip) nrm.negate()
      const tri = flip ? [p00, p01, p10, p10, p01, p11] : [p00, p10, p01, p10, p11, p01]
      for (const p of tri) {
        positions.push(p.x, p.y, p.z)
        normals.push(nrm.x, nrm.y, nrm.z)
      }
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3))
  return geometry
}

/** Triangle soup builder with per-vertex colour and flat normals. */
class Soup {
  readonly positions: number[] = []
  readonly normals: number[] = []
  readonly colors: number[] = []
  private readonly color = new Color()

  /** A quad a-b-c-d, counter-clockwise seen from the side it faces. */
  quad(a: XYZ, b: XYZ, c: XYZ, d: XYZ, hex: string): void {
    this.color.set(hex)
    const ux = b[0] - a[0]
    const uy = b[1] - a[1]
    const uz = b[2] - a[2]
    const vx = d[0] - a[0]
    const vy = d[1] - a[1]
    const vz = d[2] - a[2]
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz) || 1
    nx /= len
    ny /= len
    nz /= len
    for (const p of [a, b, c, a, c, d]) {
      this.positions.push(p[0], p[1], p[2])
      this.normals.push(nx, ny, nz)
      this.colors.push(this.color.r, this.color.g, this.color.b)
    }
  }

  build(): BufferGeometry {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.positions), 3))
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.normals), 3))
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.colors), 3))
    return g
  }
}

/** A box from its min and max corners, as a Soup with its own colour. */
function soupBox(soup: Soup, min: XYZ, max: XYZ, hex: string, skipBottom = true): void {
  const [x0, y0, z0] = min
  const [x1, y1, z1] = max
  soup.quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], hex) // top
  if (!skipBottom) soup.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], hex)
  soup.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], hex) // +z
  soup.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], hex) // -z
  soup.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], hex) // +x
  soup.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], hex) // -x
}

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------

/**
 * THE PAINT, read off the photographs (eyeballed, not pipetted).
 */
export const REFERENCE_PAINT = {
  /** The arches, posts, walls and fascia: weathered white concrete. */
  concrete: '#e9e5dc',
  /** Underside and shaded faces of the deck. */
  soffit: '#cfcac0',
  /** Granite treads, as renovated. */
  tread: '#a6a39d',
  /** The nosing line. */
  nosing: '#7d7a75',
  /** Red / terracotta paving, three tones. */
  paving: ['#a04d3a', '#984835', '#a85742'] as readonly string[],
  /** Stainless tube rails and the cables. */
  steel: '#c4c8cc',
  /** The crown grilles: brown painted steel. */
  lattice: '#6d4a33',
  /** Floodlight housings. */
  housing: '#3a3d40',
  /** Kiosk fascia, red. */
  kioskRed: '#b8262b',
  /** Kiosk window. */
  window: '#2c3238',
} as const

/** Warm white of the floods and rail lamps. */
export const LIGHT_WARM = '#ffd9a6'
export const LIGHT_COOL = '#cfe4ff'

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

/**
 * Lens plan of the deck: local x stations over the plate, with the outer
 * half-width at each. Dense enough that the curve reads as a curve.
 */
function deckStations(span: number): number[] {
  const halfDeck = deckLength(span) / 2
  const n = 128
  return Array.from({ length: n + 1 }, (_, i) => -halfDeck + (2 * halfDeck * i) / n)
}

/**
 * THE LIFTING SPAN (`bridgeLift.ts`). The middle of the deck, local |x| <=
 * `cut`, rises straight up between the arches while a trip boat goes through.
 * Every builder below takes a `part`:
 *
 *   'all'    the whole bridge as one piece, exactly as before (tests, tools)
 *   'fixed'  everything that never moves: arches, stairs, the two deck stubs
 *            over the banks, the kiosk, the gate posts
 *   'lift'   only the span: its slab, paving, fascia, posts, rails, lamps and
 *            the GCDA lettering, with end caps at the two joints
 *   'cables' (steel only) the cables from the crown hubs down to the span's
 *            posts, which the component stretches as the span rises
 *
 * `fixed` + `lift` (+ `cables`) together draw what `all` draws, plus the two
 * joint caps, which sit inside the slab while the span is down.
 */
export type BridgePart = 'all' | 'fixed' | 'lift' | 'cables'

/** Default half-length of the lifting span, local x. Must equal `bridgeLift.LIFT_HALF_LENGTH`. */
export const DEFAULT_LIFT_CUT = 10

/** Does a piece centred at local x belong in `part`? */
function inPart(part: BridgePart, x: number, cut: number): boolean {
  if (part === 'all') return true
  const lifted = Math.abs(x) < cut
  return part === 'lift' ? lifted : part === 'fixed' ? !lifted : false
}

/** The deck stations as segments, split exactly at the two joints (+-cut). `i` is the station index. */
function deckSegments(span: number, cut: number): { i: number; xa: number; xb: number }[] {
  const xs = deckStations(span)
  const out: { i: number; xa: number; xb: number }[] = []
  for (let i = 0; i < xs.length - 1; i++) {
    const pieces = [xs[i]]
    for (const c of [-cut, cut]) if (c > xs[i] + 1e-9 && c < xs[i + 1] - 1e-9) pieces.push(c)
    pieces.push(xs[i + 1])
    for (let k = 0; k < pieces.length - 1; k++) out.push({ i, xa: pieces[k], xb: pieces[k + 1] })
  }
  return out
}

/** A cheap deterministic hash in [0, 1). */
function hash2(i: number, j: number): number {
  const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453
  return s - Math.floor(s)
}

/**
 * Everything concrete, stone and paving, vertex coloured: the deck slab and
 * its paving, the fascia, the bank seats, both flights of steps and their
 * walls, the forecourts, the two arches and their footings, the crown ladder,
 * the swan-neck rail posts and the kiosk.
 */
export function buildConcreteGeometry(
  dims: BridgeDims,
  part: BridgePart = 'all',
  cut: number = DEFAULT_LIFT_CUT,
): BufferGeometry {
  const painter = createPainter()
  const soup = new Soup()
  const P = REFERENCE_PAINT
  const span = dims.span
  const halfDeck = deckLength(span) / 2
  const top = deckSurfaceY(dims.deckHeight)
  const rise = dims.deckHeight - BANK_Y
  const riser = rise / STAIR_RISERS
  const fixedParts = part === 'all' || part === 'fixed'

  /* --- deck: paving, soffit, fascia ------------------------------------ */
  const ACROSS = 18
  for (const { i, xa, xb } of deckSegments(span, cut)) {
    if (!inPart(part, (xa + xb) / 2, cut)) continue
    const wa = deckOuterHalfWidthAt(xa, span)
    const wb = deckOuterHalfWidthAt(xb, span)
    for (let j = 0; j < ACROSS; j++) {
      const fa0 = -1 + (2 * j) / ACROSS
      const fa1 = -1 + (2 * (j + 1)) / ACROSS
      const tone = P.paving[Math.floor(hash2(i, j) * P.paving.length)]
      soup.quad(
        [xa, top, fa0 * wa],
        [xa, top, fa1 * wa],
        [xb, top, fa1 * wb],
        [xb, top, fa0 * wb],
        tone,
      )
    }
    // Soffit, then the fascia on each side.
    const under = top - DECK_THICKNESS
    soup.quad([xa, under, -wa], [xb, under, -wb], [xb, under, wb], [xa, under, wa], P.soffit)
    // The materials are double-sided, so these quads need no winding care.
    for (const side of [1, -1] as const) {
      const za = side * wa
      const zb = side * wb
      const yb = top - FASCIA_DEPTH
      // Fascia: the deep white edge beam the lettering is on.
      soup.quad([xa, yb, za], [xb, yb, zb], [xb, top + 0.12, zb], [xa, top + 0.12, za], P.concrete)
      // Its underside, and the inner face of the beam below the slab.
      const ia = side * (wa - 0.25)
      const ib = side * (wb - 0.25)
      soup.quad([xa, yb, ia], [xa, yb, za], [xb, yb, zb], [xb, yb, ib], P.soffit)
      soup.quad([xa, yb, ia], [xb, yb, ib], [xb, under, ib], [xa, under, ia], P.soffit)
      // The kerb upstand inside the fascia, which the posts stand on.
      const ka = side * (wa - 0.18)
      const kb = side * (wb - 0.18)
      soup.quad([xa, top + 0.12, ka], [xa, top + 0.12, za], [xb, top + 0.12, zb], [xb, top + 0.12, kb], P.concrete)
      soup.quad([xb, top, kb], [xa, top, ka], [xa, top + 0.12, ka], [xb, top + 0.12, kb], P.concrete)
    }
  }

  /* --- the two joints: end caps where the span parts from the stubs ----- */
  // Drawn on both sides of each joint (span and stub) so a lifted span shows a
  // finished slab edge, not a hollow box. Down, they sit inside the slab and
  // beams, face to face, and nothing outside can see them.
  if (part === 'fixed' || part === 'lift') {
    const under = top - DECK_THICKNESS
    const yb = top - FASCIA_DEPTH
    for (const c of [-cut, cut]) {
      const w = deckOuterHalfWidthAt(c, span)
      soup.quad([c, under, -w], [c, under, w], [c, top, w], [c, top, -w], P.soffit)
      for (const side of [1, -1] as const) {
        const zo = side * w
        const zi = side * (w - 0.25)
        soup.quad([c, yb, zi], [c, yb, zo], [c, top + 0.12, zo], [c, top + 0.12, zi], P.concrete)
      }
    }
  }

  /* --- the gate posts: one at each joint, on the stub ------------------- */
  // A barrier post just outside each end of the span (the boom it carries is
  // `buildGateArmGeometry`, drawn by the component). North end on the +z
  // side, south end on the -z side, so each boom swings across from the right.
  if (fixedParts) {
    for (const g of gatePlacements(dims, cut)) {
      soupBox(soup, [g.x - 0.13, top, g.z - 0.13], [g.x + 0.13, g.pivotY + 0.12, g.z + 0.13], P.kioskRed)
      soupBox(soup, [g.x - 0.15, g.pivotY + 0.12, g.z - 0.15], [g.x + 0.15, g.pivotY + 0.2, g.z + 0.15], P.concrete, false)
    }
  }

  if (!fixedParts) {
    /* --- swan-neck posts on the span -------------------------------------- */
    addDeckPosts(painter, span, top, part, cut)
    painter.add(soup.build(), P.concrete)
    return painter.build()
  }

  /* --- bank seats: the abutments under the deck ends ------------------- */
  for (const end of [1, -1] as const) {
    const x0 = end * (span / 2)
    const x1 = end * halfDeck
    soupBox(
      soup,
      [Math.min(x0, x1), BANK_Y - 0.6, -STAIR_OUTER_HALF_WIDTH],
      [Math.max(x0, x1), top - DECK_THICKNESS, STAIR_OUTER_HALF_WIDTH],
      P.concrete,
    )
  }

  /* --- the two flights ------------------------------------------------- */
  for (const end of [1, -1] as const) {
    // Steps: each a solid block from the walkway to its tread, granite.
    for (let k = 1; k < STAIR_RISERS; k++) {
      const xa = end * (halfDeck + (k - 1) * STAIR_TREAD)
      const xb = end * (halfDeck + k * STAIR_TREAD)
      const y = BANK_Y + rise - k * riser
      const lo = Math.min(xa, xb)
      const hi = Math.max(xa, xb)
      soupBox(soup, [lo, BANK_Y, -STAIR_CLEAR_HALF_WIDTH], [hi, y, STAIR_CLEAR_HALF_WIDTH], P.tread)
      // A darker nosing strip along the front edge of each tread.
      const nose = end > 0 ? xa : xb
      const nx0 = end > 0 ? nose : nose - 0.04
      const nx1 = end > 0 ? nose + 0.04 : nose
      soup.quad(
        [nx0, y + 0.002, -STAIR_CLEAR_HALF_WIDTH],
        [nx0, y + 0.002, STAIR_CLEAR_HALF_WIDTH],
        [nx1, y + 0.002, STAIR_CLEAR_HALF_WIDTH],
        [nx1, y + 0.002, -STAIR_CLEAR_HALF_WIDTH],
        P.nosing,
      )
    }
    // The bottom riser's face is the 23rd block's end; nothing else needed.

    // Side walls: a sloped upstand riding 0.15 m over the nosing line, from
    // the walkway to the deck, each side.
    const foot = end * (halfDeck + STAIR_RUN)
    const head = end * halfDeck
    for (const side of [1, -1] as const) {
      const zi = side * STAIR_CLEAR_HALF_WIDTH
      const zo = side * STAIR_OUTER_HALF_WIDTH
      const yFoot = BANK_Y + STAIR_WALL_FOOT
      const yHead = top + 0.12
      for (const z of [zi, zo]) {
        soup.quad([foot, BANK_Y, z], [head, BANK_Y, z], [head, yHead, z], [foot, yFoot, z], P.concrete)
      }
      soup.quad([foot, yFoot, zi], [foot, yFoot, zo], [head, yHead, zo], [head, yHead, zi], P.concrete)
      soup.quad([foot, BANK_Y, zi], [foot, BANK_Y, zo], [foot, yFoot, zo], [foot, yFoot, zi], P.concrete)
    }

    // Level forecourt from the foot of the flight to the promenade.
    const f0 = end * (halfDeck + STAIR_RUN)
    const f1 = end * (halfDeck + APPROACH_LENGTH)
    const n = 14
    // Slabs about 0.6 m across, whatever the flight's width.
    const across = Math.max(5, Math.round((2 * STAIR_CLEAR_HALF_WIDTH) / 0.6))
    for (let i = 0; i < n; i++) {
      const xa = f0 + ((f1 - f0) * i) / n
      const xb = f0 + ((f1 - f0) * (i + 1)) / n
      for (let j = 0; j < across; j++) {
        const za = -STAIR_CLEAR_HALF_WIDTH + (2 * STAIR_CLEAR_HALF_WIDTH * j) / across
        const zb = -STAIR_CLEAR_HALF_WIDTH + (2 * STAIR_CLEAR_HALF_WIDTH * (j + 1)) / across
        const tone = P.paving[Math.floor(hash2(i + 101 * end, j) * P.paving.length)]
        const lo = Math.min(xa, xb)
        const hi = Math.max(xa, xb)
        soup.quad([lo, BANK_Y + 0.012, za], [lo, BANK_Y + 0.012, zb], [hi, BANK_Y + 0.012, zb], [hi, BANK_Y + 0.012, za], tone)
      }
    }
  }

  /* --- the arches ------------------------------------------------------ */
  const stations = archStations(72)
  for (const side of [1, -1] as const) {
    const centres = stations.map((t) => archPoint(dims, t, side))
    const n = archPlaneNormal(dims, side)
    const across = stations.map(() => n.clone())
    painter.add(
      sweepBox(
        centres,
        across,
        stations.map(() => ARCH_WIDTH),
        stations.map((t) => archDepthAt(t)),
      ),
      P.concrete,
    )
    // Footings.
    for (const end of [1, -1] as const) {
      const f = archPoint(dims, end, side)
      painter.add(
        new BoxGeometry(2 * ARCH_PLINTH_HALF, 0.5, 2 * ARCH_PLINTH_HALF),
        P.concrete,
        [f.x, BANK_Y + 0.25, f.z],
      )
    }
  }

  /* --- the crown ladder: rungs and ties between the arches -------------- */
  const beam = (x: number, depth: number, height: number) => {
    const t = archStationAt(x, span)
    const a = archPoint(dims, t, 1)
    const b = archPoint(dims, t, -1)
    const y = (a.y + b.y) / 2
    const len = Math.abs(a.z - b.z) - ARCH_WIDTH * 0.6
    const slope = Math.atan(
      (archHeightAt(t + 0.01, dims.archRise) - archHeightAt(t - 0.01, dims.archRise)) /
        (0.02 * archFootX(span)),
    )
    painter.add(new BoxGeometry(depth, height, len), P.concrete, [x, y, 0], [0, 0, slope])
  }
  for (const x of LADDER_RUNGS_X) beam(x, x === 0 ? 0.55 : 0.32, x === 0 ? 0.6 : 0.42)
  for (const x of LADDER_TIES_X) beam(x, 0.25, 0.3)

  /* --- swan-neck posts along the deck edge ------------------------------ */
  addDeckPosts(painter, span, top, part, cut)

  /* --- the kiosk -------------------------------------------------------- */
  {
    const { x0, x1, z0, z1, height } = KIOSK
    const lo: XYZ = [Math.min(x0, x1), BANK_Y, Math.min(z0, z1)]
    const hi: XYZ = [Math.max(x0, x1), BANK_Y + height, Math.max(z0, z1)]
    soupBox(soup, lo, hi, P.concrete)
    // Roof slab overhang and red fascia band.
    soupBox(
      soup,
      [lo[0] - 0.25, hi[1], lo[2] - 0.25],
      [hi[0] + 0.25, hi[1] + 0.14, hi[2] + 0.25],
      P.concrete,
      false,
    )
    soupBox(soup, [lo[0] - 0.26, hi[1] - 0.55, lo[2] - 0.26], [hi[0] + 0.26, hi[1], lo[2] - 0.2], P.kioskRed, false)
    // Serving window on the walkway (outboard, -z) face.
    soupBox(soup, [lo[0] + 0.4, BANK_Y + 0.95, lo[2] - 0.02], [hi[0] - 0.4, BANK_Y + 1.85, lo[2] + 0.02], P.window)
  }

  painter.add(soup.build(), P.concrete)
  return painter.build()
}

/** The white swan-neck posts of `part` along the deck edge. */
function addDeckPosts(painter: Painter, span: number, top: number, part: BridgePart, cut: number): void {
  for (const [x, side] of postStations(span)) {
    if (!inPart(part, x, cut)) continue
    const z = side * deckRailZ(x, span)
    const y0 = top + 0.12
    // A white concrete fin: rises, then curls outward over the water.
    const curve: Vector3[] = []
    for (let i = 0; i <= 6; i++) {
      const s = i / 6
      curve.push(new Vector3(x, y0 + s * (RAILING_HEIGHT + 0.05), z + side * 0.32 * s * s * s))
    }
    const across = curve.map(() => new Vector3(1, 0, 0))
    painter.add(
      sweepBox(
        curve,
        across,
        curve.map(() => 0.12),
        curve.map((_, i) => 0.2 - 0.08 * (i / 6)),
      ),
      REFERENCE_PAINT.concrete,
    )
  }
}

/** Where each gate stands: post (x, z), boom pivot height, which way the boom points (local z sign), boom length. */
export type GatePlacement = { x: number; z: number; pivotY: number; dir: 1 | -1; length: number }

/** How far outside each joint the gates stand, local x. Navigation's gate band ends here. */
export const GATE_OFFSET = 0.35

/**
 * The two gates, local coordinates: one on each stub, `GATE_OFFSET` outside
 * the joint. The post stands just inside the rail line; the boom, lowered,
 * reaches across to just short of the far rail.
 */
export function gatePlacements(dims: BridgeDims = resolveDims(), cut: number = DEFAULT_LIFT_CUT): GatePlacement[] {
  const top = deckSurfaceY(dims.deckHeight)
  return ([1, -1] as const).map((end) => {
    const x = end * (cut + GATE_OFFSET)
    const clear = deckClearHalfWidthAt(x, dims.span)
    const side = end
    return {
      x,
      z: side * (clear - 0.2),
      pivotY: top + 0.95,
      dir: (-side) as 1 | -1,
      length: 2 * clear - 0.45,
    }
  })
}

/**
 * One boom, in its own frame: pivot at the origin, lying along -z, red and
 * white bands. The component instances it twice and swings it up about x.
 */
export function buildGateArmGeometry(length: number): BufferGeometry {
  const soup = new Soup()
  const band = 0.5
  for (let s = 0, k = 0; s < length; s += band, k++) {
    const e = Math.min(length, s + band)
    soupBox(soup, [-0.05, -0.05, -e], [0.05, 0.05, -s], k % 2 === 0 ? '#d4202a' : '#f4f1ea', false)
  }
  // The counterweight behind the pivot.
  soupBox(soup, [-0.09, -0.09, 0], [0.09, 0.09, 0.45], '#3a3d40', false)
  return soup.build()
}

/**
 * Rail post stations along the deck edge, both sides: local x and side.
 * Even pitch along the curved edge, not along x.
 */
export function postStations(span: number = DEFAULT_SPAN): [number, 1 | -1][] {
  const halfDeck = deckLength(span) / 2
  const fine = 400
  const arc: number[] = [0]
  const xAt = (i: number) => -halfDeck + 0.2 + ((2 * halfDeck - 0.4) * i) / fine
  for (let i = 1; i <= fine; i++) {
    const dx = xAt(i) - xAt(i - 1)
    const dz = deckRailZ(xAt(i), span) - deckRailZ(xAt(i - 1), span)
    arc.push(arc[i - 1] + Math.hypot(dx, dz))
  }
  const total = arc[fine]
  const count = Math.round(total / REAL_BRIDGE.postPitch)
  const out: [number, 1 | -1][] = []
  let k = 0
  for (let p = 0; p <= count; p++) {
    const target = (total * p) / count
    while (k < fine && arc[k + 1] < target) k++
    const f = (target - arc[k]) / Math.max(1e-9, arc[k + 1] - arc[k])
    const x = xAt(k) + (xAt(k + 1) - xAt(k)) * Math.min(1, f)
    out.push([x, 1], [x, -1])
  }
  return out
}

/**
 * Everything steel: the deck's tube rails, the stair handrails and their
 * posts, the cable fans and the two brown crown grilles. One draw call.
 */
export function buildSteelGeometry(
  dims: BridgeDims,
  part: BridgePart = 'all',
  cut: number = DEFAULT_LIFT_CUT,
): BufferGeometry {
  const painter = createPainter()
  const P = REFERENCE_PAINT
  const span = dims.span
  const halfDeck = deckLength(span) / 2
  const top = deckSurfaceY(dims.deckHeight)

  /* --- deck rails: three tubes along the swan-neck posts ---------------- */
  // 'all' draws each tube end to end, as it always was; the split parts cut
  // it at the two joints (span: the middle run; fixed: the two stub runs).
  const x0 = -halfDeck + 0.1
  const x1 = halfDeck - 0.1
  const runs: [number, number][] =
    part === 'all' ? [[x0, x1]] : part === 'lift' ? [[-cut, cut]] : part === 'fixed' ? [[x0, -cut], [cut, x1]] : []
  for (const side of [1, -1] as const) {
    for (const [h, r] of [
      [RAILING_HEIGHT, 0.03],
      [0.72, 0.018],
      [0.42, 0.018],
    ] as const) {
      // Where on the post's curl this tube passes.
      const s = (h - 0.12) / (RAILING_HEIGHT + 0.05)
      for (const [ra, rb] of runs) {
        const pts: Vector3[] = []
        const n = Math.max(4, Math.round((80 * (rb - ra)) / (x1 - x0)))
        for (let i = 0; i <= n; i++) {
          const x = ra + ((rb - ra) * i) / n
          pts.push(new Vector3(x, top + h, side * (deckRailZ(x, span) + 0.32 * s * s * s)))
        }
        painter.add(sweepTube(pts, pts.map(() => r), 6, true), P.steel)
      }
    }
  }

  if (part === 'lift') return painter.build()
  if (part === 'cables') {
    for (const side of [1, -1] as const) {
      const hub = cableHub(dims, side)
      for (const x of cableAnchorXs(span)) {
        if (Math.abs(x) >= cut) continue
        painter.add(strut(hub, cableAnchor(dims, x, side), 0.014, 3), P.steel)
      }
    }
    return painter.build()
  }

  /* --- stair handrails ------------------------------------------------- */
  for (const end of [1, -1] as const) {
    for (const side of [1, -1] as const) {
      const z = side * (STAIR_CLEAR_HALF_WIDTH + STAIR_WALL / 2)
      const foot = end * (halfDeck + STAIR_RUN)
      const head = end * halfDeck
      const wallTop = (x: number) => {
        const u = Math.abs(x) - halfDeck
        const foot = BANK_Y + STAIR_WALL_FOOT
        return foot + ((top + 0.12 - foot) * (STAIR_RUN - u)) / STAIR_RUN
      }
      for (const [h, r] of [
        [0.95, 0.03],
        [0.62, 0.018],
        [0.3, 0.018],
      ] as const) {
        const a = new Vector3(foot, wallTop(foot) + h, z)
        const b = new Vector3(head, wallTop(head) + h, z)
        painter.add(strut(a, b, r, 6), P.steel)
      }
      const posts = 6
      for (let i = 0; i <= posts; i++) {
        const x = foot + ((head - foot) * i) / posts
        const y = wallTop(x)
        painter.add(strut(new Vector3(x, y, z), new Vector3(x, y + 0.95, z), 0.022, 5), P.steel)
      }
      // A short level return at the foot, where a hand leaves the rail.
      const out = new Vector3(foot + end * 0.3, wallTop(foot) + 0.95, z)
      painter.add(strut(new Vector3(foot, wallTop(foot) + 0.95, z), out, 0.03, 6), P.steel)
      painter.add(strut(new Vector3(out.x, BANK_Y, z), out, 0.022, 5), P.steel)
    }
  }
  /* --- cables: one fan per arch, hub to deck-edge posts ------------------ */
  for (const side of [1, -1] as const) {
    const hub = cableHub(dims, side)
    for (const x of cableAnchorXs(span)) {
      // The span's own cables are the 'cables' part (stretched as it rises).
      if (part === 'fixed' && Math.abs(x) < cut) continue
      painter.add(strut(hub, cableAnchor(dims, x, side), 0.014, 3), P.steel)
    }
    // The hub itself: a steel collar.
    painter.add(new BoxGeometry(0.3, 0.22, 0.3), P.housing, [hub.x, hub.y, hub.z])
  }

  /* --- crown grilles: diagonal lattice between the rungs ----------------- */
  for (const [xa, xb] of [
    [LADDER_RUNGS_X[0], LADDER_RUNGS_X[1]],
    [LADDER_RUNGS_X[1], LADDER_RUNGS_X[2]],
  ] as const) {
    const xm = (xa + xb) / 2
    const t = archStationAt(xm, span)
    const y = BANK_Y + archHeightAt(t, dims.archRise)
    const halfGap = ARCH_CROWN_Z - ARCH_WIDTH / 2
    const len = Math.abs(xb - xa) - 0.3
    // Frame.
    for (const z of [-halfGap + 0.05, halfGap - 0.05]) {
      painter.add(new BoxGeometry(len, 0.06, 0.06), P.lattice, [xm, y, z])
    }
    // Diagonals both ways at 0.35 m pitch.
    const pitch = 0.35
    for (const dir of [1, -1] as const) {
      for (let s = -len - 2 * halfGap; s <= len + 2 * halfGap; s += pitch) {
        // Line x - dir * z = s, clipped to the rectangle.
        const pts: Vector3[] = []
        const hx = len / 2
        const hz = halfGap - 0.05
        for (const zc of [-hz, hz]) {
          const xc = s + dir * zc
          if (xc >= -hx && xc <= hx) pts.push(new Vector3(xm + xc, y, zc))
        }
        for (const xc of [-hx, hx]) {
          const zc = (xc - s) * dir
          if (zc > -hz && zc < hz) pts.push(new Vector3(xm + xc, y, zc))
        }
        if (pts.length >= 2 && pts[0].distanceTo(pts[1]) > 0.05) {
          painter.add(strut(pts[0], pts[1], 0.018, 4), P.lattice)
        }
      }
    }
    // Two floodlight housings slung under each grille.
    for (const z of [-0.45, 0.45]) {
      painter.add(new BoxGeometry(0.34, 0.2, 0.3), P.housing, [xm, y - 0.15, z])
    }
  }

  return painter.build()
}

/**
 * THE RAINBOW: LED strips along the crown (extrados) of both arches and along
 * the bottom of both fascias. Positions plus `aRun` (0..1 along the strip)
 * and `aStrip` (which strip), for a colour-chasing shader. Not vertex
 * coloured: the colour is computed every frame on the GPU.
 */
export function buildLedGeometry(
  dims: BridgeDims,
  part: BridgePart = 'all',
  cut: number = DEFAULT_LIFT_CUT,
): BufferGeometry {
  const positions: number[] = []
  const runs: number[] = []
  const strips: number[] = []
  const push = (p: Vector3, run: number, strip: number) => {
    positions.push(p.x, p.y, p.z)
    runs.push(run)
    strips.push(strip)
  }
  const ribbon = (centres: Vector3[], halfWidth: Vector3[], strip: number) => {
    for (let i = 0; i < centres.length - 1; i++) {
      const r0 = i / (centres.length - 1)
      const r1 = (i + 1) / (centres.length - 1)
      const a0 = centres[i].clone().add(halfWidth[i])
      const a1 = centres[i].clone().sub(halfWidth[i])
      const b0 = centres[i + 1].clone().add(halfWidth[i + 1])
      const b1 = centres[i + 1].clone().sub(halfWidth[i + 1])
      push(a0, r0, strip)
      push(a1, r0, strip)
      push(b0, r1, strip)
      push(a1, r0, strip)
      push(b1, r1, strip)
      push(b0, r1, strip)
    }
  }

  // Along each arch: two lines, on the two upper edges of the box, so the
  // arch reads as traced from any side.
  const stations = archStations(96)
  for (const side of [1, -1] as const) {
    if (part !== 'all' && part !== 'fixed') break
    const n = archPlaneNormal(dims, side)
    const centres = stations.map((t) => archPoint(dims, t, side))
    // tangent x normal is continuous along the arch; pick the sign once, at
    // the crown, so that it points at the extrados (up) there and everywhere.
    const crownTangent = new Vector3(1, 0, 0)
    const sign = new Vector3().crossVectors(crownTangent, n).y < 0 ? -1 : 1
    for (const edge of [1, -1] as const) {
      const line: Vector3[] = []
      const width: Vector3[] = []
      for (let i = 0; i < centres.length; i++) {
        const a = centres[Math.max(0, i - 1)]
        const b = centres[Math.min(centres.length - 1, i + 1)]
        const tangent = new Vector3().subVectors(b, a).normalize()
        const depthDir = new Vector3().crossVectors(tangent, n).normalize().multiplyScalar(sign)
        // A wash over most of each SIDE face of the box, so the colour reads
        // from across the canal and not only from underneath.
        line.push(centres[i].clone().addScaledVector(n, edge * (ARCH_WIDTH / 2 + 0.015)))
        width.push(depthDir.multiplyScalar(archDepthAt(stations[i]) * 0.36))
      }
      ribbon(line, width, side > 0 ? 0 : 1)
    }
  }

  // Under the fascia, both sides.
  // `aRun` is the station's place along the whole fascia, so the span's
  // strip and the stubs' strips are one continuous colour run when down.
  const span = dims.span
  const halfDeck = deckLength(span) / 2
  const top = deckSurfaceY(dims.deckHeight)
  const y = top - FASCIA_DEPTH + 0.08
  const up = new Vector3(0, 0.05, 0)
  for (const side of [1, -1] as const) {
    const strip = side > 0 ? 2 : 3
    for (const { xa, xb } of deckSegments(span, cut)) {
      if (!inPart(part, (xa + xb) / 2, cut)) continue
      const pa = new Vector3(xa, y, side * (deckOuterHalfWidthAt(xa, span) + 0.012))
      const pb = new Vector3(xb, y, side * (deckOuterHalfWidthAt(xb, span) + 0.012))
      const ra = (xa + halfDeck) / (2 * halfDeck)
      const rb = (xb + halfDeck) / (2 * halfDeck)
      push(pa.clone().add(up), ra, strip)
      push(pa.clone().sub(up), ra, strip)
      push(pb.clone().add(up), rb, strip)
      push(pa.clone().sub(up), ra, strip)
      push(pb.clone().sub(up), rb, strip)
      push(pb.clone().add(up), rb, strip)
    }
  }

  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  g.setAttribute('aRun', new BufferAttribute(new Float32Array(runs), 1))
  g.setAttribute('aStrip', new BufferAttribute(new Float32Array(strips), 1))
  g.computeBoundingSphere()
  return g
}

/**
 * Lamp lenses: the crown floodlights, a warm lamp on every fourth rail post,
 * the kiosk's lit window. Vertex coloured, drawn unlit.
 */
export function buildGlowGeometry(
  dims: BridgeDims,
  part: BridgePart = 'all',
  cut: number = DEFAULT_LIFT_CUT,
): BufferGeometry {
  const painter = createPainter()
  const span = dims.span
  const top = deckSurfaceY(dims.deckHeight)
  const fixedParts = part === 'all' || part === 'fixed'
  for (const [xa, xb] of fixedParts ? [
    [LADDER_RUNGS_X[0], LADDER_RUNGS_X[1]],
    [LADDER_RUNGS_X[1], LADDER_RUNGS_X[2]],
  ] as const : []) {
    const xm = (xa + xb) / 2
    const y = BANK_Y + archHeightAt(archStationAt(xm, span), dims.archRise)
    for (const z of [-0.45, 0.45]) {
      painter.add(new BoxGeometry(0.28, 0.03, 0.24), LIGHT_WARM, [xm, y - 0.265, z])
    }
  }
  const posts = postStations(span)
  for (let i = 0; i < posts.length; i += 8) {
    for (const k of [i, i + 1]) {
      const p = posts[k]
      if (!p) continue
      const [x, side] = p
      if (!inPart(part, x, cut)) continue
      painter.add(
        new BoxGeometry(0.1, 0.06, 0.06),
        LIGHT_WARM,
        [x, top + 0.12 + RAILING_HEIGHT * 0.55, side * (deckRailZ(x, span) - 0.08)],
      )
    }
  }
  if (!fixedParts) return painter.build()
  const { x0, x1, z0, z1 } = KIOSK
  painter.add(
    new BoxGeometry(Math.abs(x1 - x0) - 0.9, 0.85, 0.02),
    '#fff1d2',
    [(x0 + x1) / 2, BANK_Y + 1.4, Math.min(z0, z1) - 0.035],
  )
  return painter.build()
}

/**
 * The signs, as textured quads (uv into one atlas the component draws): the
 * fascia lettering on both sides, in the top half of the atlas, and the kiosk
 * board in the bottom half.
 */
export const SIGN_TEXT = 'GREATER COCHIN DEVELOPMENT AUTHORITY'
export const KIOSK_SIGN_TEXT = 'ICE CREAM  ·  FRESH JUICE  ·  SNACKS'
export const SIGN_HALF_LENGTH = 7.4
/** Share of the atlas width the kiosk board uses (it is 7:1, the fascia 28:1). */
export const KIOSK_SIGN_U = 0.26

export function buildSignGeometry(
  dims: BridgeDims,
  part: BridgePart = 'all',
  cut: number = DEFAULT_LIFT_CUT,
): BufferGeometry {
  const positions: number[] = []
  const uvs: number[] = []
  const normals: number[] = []
  const span = dims.span
  const top = deckSurfaceY(dims.deckHeight)
  const yMid = top - FASCIA_DEPTH / 2 + 0.06
  const h = 0.5
  const n = 36
  for (const side of [1, -1] as const) {
    for (let i = 0; i < n; i++) {
      const fa = i / n
      const fb = (i + 1) / n
      // Seen from outside on +z the text runs toward +x; on -z, toward -x.
      const xa = side * (-SIGN_HALF_LENGTH + 2 * SIGN_HALF_LENGTH * fa)
      const xb = side * (-SIGN_HALF_LENGTH + 2 * SIGN_HALF_LENGTH * fb)
      if (!inPart(part, (xa + xb) / 2, cut)) continue
      const za = side * (deckOuterHalfWidthAt(xa, span) + 0.01)
      const zb = side * (deckOuterHalfWidthAt(xb, span) + 0.01)
      const quad: [number, number, number, number, number][] = [
        [xa, yMid - h / 2, za, fa, 0.5],
        [xb, yMid - h / 2, zb, fb, 0.5],
        [xb, yMid + h / 2, zb, fb, 1],
        [xa, yMid - h / 2, za, fa, 0.5],
        [xb, yMid + h / 2, zb, fb, 1],
        [xa, yMid + h / 2, za, fa, 1],
      ]
      for (const [x, y, z, u, v] of quad) {
        positions.push(x, y, z)
        uvs.push(u, v)
        normals.push(0, 0, side)
      }
    }
  }
  // Kiosk board on its walkway face (-z), reading toward +x from outside.
  if (part === 'all' || part === 'fixed') {
    const { x0, x1, z0, z1, height } = KIOSK
    const zf = Math.min(z0, z1) - 0.27
    const lo = Math.min(x0, x1) - 0.2
    const hi = Math.max(x0, x1) + 0.2
    const y0 = BANK_Y + height - 0.5
    const y1 = BANK_Y + height - 0.05
    // Facing -z: counter-clockwise from -z means x decreasing left to right.
    const quad: [number, number, number, number, number][] = [
      [hi, y0, zf, 0, 0],
      [lo, y0, zf, KIOSK_SIGN_U, 0],
      [lo, y1, zf, KIOSK_SIGN_U, 0.5],
      [hi, y0, zf, 0, 0],
      [lo, y1, zf, KIOSK_SIGN_U, 0.5],
      [hi, y1, zf, 0, 0.5],
    ]
    for (const [x, y, z, u, v] of quad) {
      positions.push(x, y, z)
      uvs.push(u, v)
      normals.push(0, 0, -1)
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
  g.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3))
  g.computeBoundingSphere()
  return g
}

// ---------------------------------------------------------------------------
// Bounds, pool and reflections
// ---------------------------------------------------------------------------

/** One sphere round the whole structure, so it culls as a unit. */
export function bridgeBoundingSphere(dims: BridgeDims): Sphere {
  const length = walkLength(dims.span)
  const crownY = BANK_Y + dims.archRise + 1
  const centreY = crownY / 2
  const halfZ = Math.max(ARCH_FOOT_Z + 1, dims.deckWidth / 2 + 0.5)
  const radius = Math.sqrt((length / 2) ** 2 + (crownY - centreY) ** 2 + halfZ ** 2) * 1.05
  return new Sphere(new Vector3(0, centreY, 0), radius)
}

/** Footprint of the glow the bridge throws on the water. */
export function waterPoolSize(dims: BridgeDims): { length: number; width: number } {
  return { length: dims.span + 6, width: dims.deckWidth + 16 }
}

/** One light the water module can reflect. Structurally its `Reflector`. */
export type BridgeReflector = {
  x: number
  z: number
  y: number
  color: string
  intensity: number
}

/**
 * Representative lights, local coordinates: points along both lit arches (in
 * rainbow hues), the crown floods, and the fascia strips.
 */
export function bridgeReflectors(dims: BridgeDims): BridgeReflector[] {
  const out: BridgeReflector[] = []
  const point = new Vector3()
  const hues = ['#ff4d6d', '#ffb347', '#6bff8f', '#4dc3ff', '#b36bff']
  for (const side of [1, -1] as const) {
    ;[-0.8, -0.4, 0, 0.4, 0.8].forEach((t, i) => {
      archPoint(dims, t, side, point)
      out.push({ x: point.x, z: point.z, y: point.y, color: hues[i], intensity: 0.55 + 0.4 * Math.abs(t) })
    })
  }
  const top = deckSurfaceY(dims.deckHeight)
  for (const side of [1, -1] as const) {
    for (const u of [-0.3, 0, 0.3] as const) {
      const x = u * dims.span
      out.push({
        x,
        z: side * deckOuterHalfWidthAt(x, dims.span),
        y: top - FASCIA_DEPTH,
        color: LIGHT_WARM,
        intensity: 1.0,
      })
    }
  }
  out.push({ x: 0, z: 0, y: BANK_Y + dims.archRise - 0.4, color: LIGHT_WARM, intensity: 0.8 })
  return out
}
