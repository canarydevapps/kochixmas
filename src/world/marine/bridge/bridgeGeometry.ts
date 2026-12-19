import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  Euler,
  Matrix4,
  Quaternion,
  Sphere,
  SphereGeometry,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { createRng } from '../../layout'
// THE SPAN IS THE CANAL'S OWN WIDTH, measured off `CHANNEL` rather than typed
// here. `composition` imports only `boats/craft` and `island/outline`, neither
// of which touches this module, so this costs the graph nothing and cannot
// cycle.
import { CHANNEL_WIDTH } from '../composition'
import { RAINBOW_BRIDGE } from '../survey'
// The bridge deck has to come out flush with the Marine Drive walkway, whose
// walking surface is world y = 0 with the water SEA_WALL_DROP below it. Taken
// as an import rather than copied as a number: if that module re-levels the
// promenade, this breaks loudly at compile time instead of drifting quietly.
import { SEA_WALL_DROP } from '../walkway/paving'

/**
 * Geometry for the Rainbow Bridge at Marine Drive, Ernakulam
 * (OSM way/798506492, 9.97991 N 76.27507 E) — the crossed-arch cable-stayed
 * footbridge over the channel that cuts in behind the walkway.
 *
 * WHAT IT IS, because the module drew the wrong thing for a long time: TWO
 * tubular steel arches spring from the SAME abutment at each end, lean inward
 * over the deck at `ARCH_LEAN`, CROSS each other below their apexes, and splay
 * their tips out past the crossing — two horns, not one crown. A fan of fine
 * cable stays runs from each arch down to the deck edges. The deck is nearly
 * flat. It is not a truss arch, it has no crown bracing, and it has no comb of
 * heavy vertical hangers; all three of those were in here and none of them is
 * on the real bridge.
 *
 * Every dimension is `ratio x span` off the Agent 0 reference sheet
 * (`REFERENCE_RATIOS`), and the span is the canal's own width. Nothing in the
 * superstructure is a typed metre figure.
 *
 * EVERYTHING IN HERE IS IN LOCAL BRIDGE COORDINATES:
 *
 *   origin   centre of the bridge, ON the water surface (y = 0)
 *   +x       along the deck, towards one bank
 *   +y       up; the arch crown is the highest point
 *   +z       the downstream side
 *
 * Nothing here knows where the bridge sits in Kochi. The scene positions and
 * rotates the group. Two modules in this project have already been written in
 * the wrong frame and rendered a kilometre off-camera without throwing; this
 * one is deliberately origin-centred so that cannot happen.
 *
 * Draw-call discipline: every rigid part is baked into a `color` vertex
 * attribute and merged, so the whole bridge is
 *
 *   1 steel mesh + 1 concrete mesh + 1 glow mesh + 1 Points cloud + 1 water pool
 *
 * and not three hundred little meshes.
 */

// ---------------------------------------------------------------------------
// The reference sheet
// ---------------------------------------------------------------------------

/**
 * THE PROPORTIONS OF THE REAL BRIDGE, AS RATIOS OF THE SPAN.
 *
 * Every dimension of the superstructure below is `ratio x span`, never a
 * metre figure, so the whole structure keeps the real bridge's proportions if
 * the canal is ever re-cut. This table is the ONE place a proportion is
 * written down; nothing further down the file carries a second copy.
 *
 * Source: the Agent 0 reference sheet, measured off photographs of the real
 * Rainbow Bridge, Marine Drive, Kochi. ITS OWN CONFIDENCE MARKS ARE KEPT HERE,
 * because they are the difference between a measurement and a guess:
 *
 *   archTip, archCrossing, deckWidth, archTubeDiameter, archLean
 *                           MEASURED off a near-side-on elevation, +/-10%.
 *   staysPerArchFace        NOT CONFIRMED. The stays are fine and overlap in
 *                           every photograph; the sheet gives 14-20 and says a
 *                           count off a thumbnail would be invented. 17 is the
 *                           midpoint, used so something could be built, and it
 *                           NEEDS A PERSON TO CHECK.
 *   deckCamber              MEASURED, and DELIBERATELY NOT APPLIED. See
 *                           `DECK_CAMBER_RISE` below for why, and report it.
 *
 * `archTip` and `archCrossing` are heights ABOVE THE GROUND (the bank, which
 * this module levels with the walking surface), not above the water.
 */
export const REFERENCE_RATIOS = {
  /** Ground to the splayed arch tips — the apex of each arch. */
  archTip: 0.46,
  /** Ground to the point where the two arches cross. */
  archCrossing: 0.38,
  /** Out-to-out deck width. */
  deckWidth: 0.09,
  /** Diameter of the arch tube, not its radius. */
  archTubeDiameter: 0.012,
  /** Deck camber, centre above the ends. NOT APPLIED — see `DECK_CAMBER_RISE`. */
  deckCamber: 0.025,
} as const

/**
 * How far each arch leans from vertical, degrees. The sheet gives 18-22; this
 * is the midpoint. The lean is what makes the two arches cross at all, so it
 * is not a decoration — see `archSpringingZ`.
 */
export const ARCH_LEAN_DEGREES = 20

/**
 * Cable stays per arch face, as SAMPLED along the curve.
 *
 * NOT CONFIRMED: the sheet gives 14-20 and refuses to count them off a
 * thumbnail, so this is the midpoint. **A person has to check this against the
 * video.** The two shortest at each foot then fall under
 * `MIN_STAY_LENGTH_RATIO`, so 15 are actually built — still inside the sheet's
 * band, and `stayStations` is the count that is true.
 */
export const STAYS_PER_ARCH_FACE = 17

/**
 * Clear span between the abutments, metres — DERIVED FROM THE CANAL, not
 * typed.
 *
 * `composition.CHANNEL_WIDTH` is measured off the `CHANNEL` polygon, so the
 * springings land exactly on the two banks and the deck crosses the water it
 * is drawn over however the channel is re-cut. The whole of the structure
 * below is a ratio of THIS number.
 *
 * It also reconciles with the survey: `RAINBOW_BRIDGE.span` is 25.9 m off
 * OSM way/180345777 (the deck's walking line — the mapped AREA way/798506492
 * measures zero end to end and 92 m round its perimeter, which is what made
 * the brief guess 72 m). The canal and the real bridge agree to 10 cm, and
 * `SURVEY_SPAN` is kept so a test can say so rather than a comment.
 */
export const DEFAULT_SPAN = CHANNEL_WIDTH

/** The surveyed span of the real bridge, for reconciling against the canal. */
export const SURVEY_SPAN = RAINBOW_BRIDGE.span

/**
 * Ground to the splayed arch tips, metres: `archTip x span`.
 *
 * NOT the old fixed 20 m. That was tuned against the client's reference image
 * when the bridge was modelled as a single white truss arch; the real bridge
 * is a crossed pair of leaning arches, and the reference sheet measures the
 * tips at 0.46 of the span and the crossing at 0.38.
 */
export const DEFAULT_ARCH_RISE = REFERENCE_RATIOS.archTip * DEFAULT_SPAN

/**
 * Where the crossing sits as a fraction of the tip height, derived from the
 * two measured ratios rather than from the span.
 *
 * Written this way so a caller that overrides `archRise` still gets a crossing
 * in the right place on its own arch instead of one pinned to the span and
 * possibly above the tips.
 */
export const CROSSING_FRACTION_OF_RISE =
  REFERENCE_RATIOS.archCrossing / REFERENCE_RATIOS.archTip

/**
 * THE CAMBER THAT IS NOT BUILT, and the one thing in this module a person has
 * to decide rather than read.
 *
 * The sheet measures the deck as "nearly flat with a slight camber", 0.025 of
 * the span — 0.65 m of rise at mid-span over this canal. It is NOT applied,
 * and the deck below is dead flat, deliberately:
 *
 *   `bridgeSurfaceY` is not a drawing. It is the walked surface, and
 *   `navigation.bridgeHeightAt` publishes the same plane to the crowd, the
 *   player, the footstep audio and the overlook's bays — several of which are
 *   other agents' live modules and none of which may be edited from here.
 *   Cambering the drawing without cambering all of those reproduces the exact
 *   defect this module's history is worst for: a player walking at a height
 *   nobody built.
 *
 * So the measurement is kept, as data, in one place, and the deck stays flat
 * until the walked surface can be cambered WITH navigation in the same change.
 * Reported to the user as an open item.
 */
export const DECK_CAMBER_RISE = REFERENCE_RATIOS.deckCamber * DEFAULT_SPAN

/**
 * Walking surface above mean water, metres.
 *
 * Pinned to the walkway's sea-wall drop, NOT chosen. The promenade's walking
 * surface is world y = 0 and the water is SEA_WALL_DROP below it, so a bridge
 * deck that is to meet the walkway without a step has to sit exactly that far
 * above the water. The scene mounts this group at the waterline and the deck
 * lands at world y = 0, flush, at the shared node [71.27, 226.28].
 *
 * The brief's 6.5 m would have put a 4.1 m step at the top of the ramp.
 */
export const DEFAULT_DECK_HEIGHT = SEA_WALL_DROP

/**
 * Out-to-out width of the deck plate, metres: `deckWidth x span`.
 *
 * 2.34 m against the 4.2 m this module used to carry. The sheet measures the
 * real deck at 0.09 of the span and the old figure was never measured off
 * anything.
 *
 * WHAT THIS COSTS, because it is not only a drawing: `walkableWidth` feeds
 * `navigation.BRIDGE_NAV.halfWidth`, so the clear footway between the
 * handrails goes from 3.80 m to 1.94 m, and the crowd's lanes, the overlook's
 * bays and the camera's corridor are all derived from it. They follow
 * automatically — nothing copies the number — but the FEEL of the crossing
 * changes, and that is a decision about the world and not about the bridge.
 * Flagged to the user.
 */
export const DEFAULT_DECK_WIDTH = REFERENCE_RATIOS.deckWidth * DEFAULT_SPAN

/** OSM way id of the real bridge, used as the default noise seed. */
export const DEFAULT_SEED = 798506492

/**
 * The deck beds this far into each bank past the springing.
 *
 * 2.6 is a cross-check, not a guess: it makes the deck 25.9 + 2 x 2.6 = 31.1 m
 * end to end, and the surveyed footprint of way/798506492 measures about 31 m
 * along its long axis. The structure and its mapped outline agree.
 */
export const ABUTMENT_OVERLAP = 2.6

/**
 * Structural depth of the deck plate. Its TOP is at `deckHeight`.
 *
 * 0.28, and DELIBERATELY thinner than the walkway slab's 0.35, which is the one
 * place these two modules are allowed to disagree. Every centimetre of this
 * number comes straight out of boat headroom: the channel offers 2.4 m from the
 * water to the walking surface and the slab eats into it from the top down.
 *
 * It is not a cheat. The walkway slab spans between its own piers; this one is
 * hung from the arch on hangers at 2.4 m pitch, so it spans 2.4 m and not 25.9,
 * and 0.28 m is generous for that. The two soffits no longer line up at the
 * abutment, which costs nothing — the joint is buried in a concrete bank seat.
 *
 * At 0.35 the fleet had 2.8 cm of air under the bridge, inside the swell's own
 * 20.2 cm peak. See `navigationClearance`.
 */
export const DECK_THICKNESS = 0.28

/** Handrail top above the walking surface. */
export const RAILING_HEIGHT = 1.12

/**
 * The stays anchor this far below the walking surface, on the edge beam.
 *
 * A ratio of the span like everything else, and it comes out at the 0.18 m the
 * module carried before: the anchor is on the edge beam under the kerb, which
 * is where a stay is really fixed.
 */
export const STAY_ANCHOR_DROP_RATIO = 0.007

/**
 * A stay shorter than this fraction of the span is dropped.
 *
 * Down near the springing the arch is below the handrail and outside the deck
 * entirely, and a 30 cm "cable" there reads as a mistake rather than as a
 * stay. The old module dropped hangers under a fixed 2.4 m for the same
 * reason; this is the same rule, expressed against the span.
 */
export const MIN_STAY_LENGTH_RATIO = 0.09

/**
 * Catenary shape parameter. 1.9 puts the curve between a parabola (too peaked
 * at the crown) and a deep chain (too pointed at the feet): at the quarter
 * point it sits at 0.80 of the rise where a parabola would sit at 0.75, which
 * is the long flat crown and sharp haunch the reference arch has.
 */
export const ARCH_SHAPE = 1.9

/**
 * Radius of the arch tube, metres: half of `archTubeDiameter x span`.
 *
 * CONSTANT along the arch. The module used to taper the rib 2:1 from foot to
 * crown, which was a nice touch and is not what the photographs show — the
 * sheet gives one tube thickness and the real arches read as tubes of even
 * section. A taper nobody measured is an invention.
 */
export const ARCH_TUBE_RADIUS = (REFERENCE_RATIOS.archTubeDiameter * DEFAULT_SPAN) / 2

/** Kerb + handrail footprint taken off each deck edge. */
export const WALKWAY_EDGE_CLEARANCE = 0.2

export type BridgeDims = {
  span: number
  archRise: number
  deckHeight: number
  deckWidth: number
}

export function resolveDims(partial?: Partial<BridgeDims>): BridgeDims {
  return {
    span: partial?.span ?? DEFAULT_SPAN,
    archRise: partial?.archRise ?? DEFAULT_ARCH_RISE,
    deckHeight: partial?.deckHeight ?? DEFAULT_DECK_HEIGHT,
    deckWidth: partial?.deckWidth ?? DEFAULT_DECK_WIDTH,
  }
}

/**
 * Local y of the TOP of the walking surface — the plane a pedestrian's feet
 * sit on. Identical to `deckHeight` by construction; the deck plate hangs
 * below it. Exported so the crowd agent never has to guess.
 */
export function deckSurfaceY(deckHeight: number = DEFAULT_DECK_HEIGHT): number {
  return deckHeight
}

/** Clear width between the handrails: what is actually walkable. */
export function walkableWidth(deckWidth: number = DEFAULT_DECK_WIDTH): number {
  return deckWidth - 2 * WALKWAY_EDGE_CLEARANCE
}

/**
 * THE LEAN, in radians, and the one number the whole silhouette hangs off.
 */
export const ARCH_LEAN = (ARCH_LEAN_DEGREES * Math.PI) / 180
const TAN_LEAN = Math.tan(ARCH_LEAN)

/**
 * Local y of the point where the two arches CROSS.
 *
 * Measured from the water like everything else in this frame: the sheet's
 * 0.38 of the span is above the GROUND, and the ground is the walking surface.
 */
export function archCrossingY(dims: BridgeDims): number {
  return deckSurfaceY(dims.deckHeight) + dims.archRise * CROSSING_FRACTION_OF_RISE
}

/**
 * Local |z| of an arch's two springings — how far out from the deck centreline
 * each arch leaves its abutment.
 *
 * DERIVED FROM THE CROSSING, not chosen. An arch leaning in at `ARCH_LEAN`
 * loses `tan(lean)` of z for every metre it rises, so a foot standing
 * `crossingRise x tan(lean)` out from the centreline arrives at z = 0 exactly
 * at the crossing height — which is what makes the two arches actually MEET
 * rather than merely lean at each other. Past that height each arch carries on
 * over to the far side, and that is the splay.
 *
 * It replaces `archOffsetZ`, which placed two VERTICAL ribs just outside the
 * deck edge. The ribs are not vertical and they are not parallel.
 */
export function archSpringingZ(dims: BridgeDims): number {
  return dims.archRise * CROSSING_FRACTION_OF_RISE * TAN_LEAN
}

/**
 * Local z of an arch's centreline at height `h` above the deck. Straight
 * consequence of the lean, and the only place the lean is applied.
 */
function archLeanZ(dims: BridgeDims, heightAboveDeck: number): number {
  return archSpringingZ(dims) - heightAboveDeck * TAN_LEAN
}

/** Total length of the deck plate, springing to springing plus both bank seats. */
export function deckLength(span: number = DEFAULT_SPAN): number {
  return span + 2 * ABUTMENT_OVERLAP
}

/**
 * Paint, tolerance and the fact that a real soffit is never dead flat. Small,
 * but it is the last thing between a hull and the concrete, so it is declared
 * rather than left out.
 */
export const SOFFIT_MARGIN = 0.02

/**
 * Headroom for anything passing underneath, metres: water surface to the
 * lowest steel or concrete over the channel centreline. The boats module
 * should size its 4-6 passenger craft against this and not against the deck
 * height, because the slab hangs below the walking surface.
 *
 * WHAT CHANGED AND WHY. This used to subtract a further 0.08 m, because the
 * soffit lighting strip hung below the slab — and the strip was the lowest
 * thing over the channel. At 2.4 m of deck height that left 1.97 m against a
 * fleet air draft of 1.942 m: 2.8 cm, which is an eighth of the swell's own
 * 20.2 cm peak and therefore not a clearance at all. Two things bought it back,
 * both of them fixes rather than fudges:
 *
 *   * the strip moved OUTBOARD of the slab edge (`buildGlowGeometry`), where it
 *     is flush with the soffit and still visible from the water and from below.
 *     Nothing now hangs under the deck at all. That is also how these are
 *     really fitted: a luminaire slung under a 2 m clearance would be the first
 *     thing a boatman took off.
 *   * the slab itself went from 0.35 m to 0.28 m, which is what hanging it off
 *     the arch at 2.4 m pitch actually needs. See DECK_THICKNESS.
 *
 * Together: 2.4 - 0.28 - 0.02 = 2.10 m, against 1.917 m of air draft once the
 * canopy came down 3 cm as well. 18.3 cm, and nine of those remain even if the
 * bridge is mounted 6 cm off the waterline, which it has been.
 */
export function navigationClearance(deckHeight: number = DEFAULT_DECK_HEIGHT): number {
  return deckHeight - DECK_THICKNESS - SOFFIT_MARGIN
}

export const DEFAULT_NAVIGATION_CLEARANCE = navigationClearance()
export const DEFAULT_DECK_SURFACE_Y = deckSurfaceY()
export const DEFAULT_WALKABLE_WIDTH = walkableWidth()
export const DEFAULT_DECK_LENGTH = deckLength()
/** Highest point of the structure, local y — the two splayed arch tips. */
export const DEFAULT_CROWN_Y = DEFAULT_DECK_HEIGHT + DEFAULT_ARCH_RISE

// ---------------------------------------------------------------------------
// The approaches
// ---------------------------------------------------------------------------

/**
 * Local y of the BANK the two approaches land on — the promenade's walking
 * surface, which is one sea wall above the water.
 *
 * This module is authored at the WATERLINE (local y = 0 is the water), and
 * until now it had no opinion at all about where the dry land around it sits.
 * That was the hole the approaches fell down: `navigation/festivalSolids.ts`
 * assumed the bank was AT the waterline and therefore that the deck stood a
 * full `DEFAULT_DECK_HEIGHT` above it, while the walkway puts the bank exactly
 * `SEA_WALL_DROP` above the water. The two numbers are the same 2.4 m, which
 * is why the error read as plausible for so long, but they are heights above
 * DIFFERENT THINGS. Declaring the bank here is what makes the question
 * answerable instead of assumable.
 */
export const BANK_Y = SEA_WALL_DROP

/**
 * Length of each approach past the end of the deck plate, metres.
 *
 * 12, which is the figure `navigation/festivalSolids.ts` publishes as the
 * authoritative pedestrian corridor and the figure `marine/composition.ts`
 * reserves when it stops paving the promenade. All three now have to agree, so
 * this is the one copy and the others should import it.
 */
export const APPROACH_LENGTH = 12

/**
 * How far the approach has to CLIMB, from the bank to the walking surface.
 *
 * Derived, and it comes out at ZERO — which is the whole point of
 * `DEFAULT_DECK_HEIGHT = SEA_WALL_DROP`. That pin exists so the deck meets the
 * promenade without a step; a deck that meets the promenade without a step has
 * nothing for a ramp to climb. So the approaches are LEVEL APRONS, not wedges.
 *
 * It is written as a subtraction rather than as `0` on purpose. Re-level the
 * promenade or unpin the deck height and this becomes a real grade, the
 * builders below lay a real wedge (they are written for the general case and
 * exercised with a non-zero rise in the unit tests), and `bridgeSurfaceY`
 * reports it — rather than the geometry quietly staying flat and the player
 * walking through a bank again.
 */
export function approachRise(deckHeight: number = DEFAULT_DECK_HEIGHT): number {
  return deckHeight - BANK_Y
}

export const APPROACH_RISE = approachRise()

/** Structural depth of the approach apron. Its TOP is the walking surface. */
export const APPROACH_THICKNESS = 0.18

/**
 * The splayed mouth at each foot: the last stretch of approach is flanked by
 * two wings, so the entrance reads as an invitation rather than as a slot.
 * Wings rather than a wider slab because a wider slab would be coplanar with
 * the apron it overlaps, and two coplanar paving surfaces z-fight.
 */
export const APPROACH_MOUTH_LENGTH = 2.4
export const APPROACH_MOUTH_WING = 1.0

/**
 * The parapet stops this far short of each foot.
 *
 * Mirrors the railing runs `navigation/festivalSolids.ts` publishes as solid,
 * which stop 1.5 m short "so there is a clean mouth to walk in at instead of a
 * slot the player has to aim for". Drawn rail and solid rail are the same rail;
 * if these two disagree the visitor either walks through a handrail or is
 * stopped by nothing.
 */
export const APPROACH_RAIL_SETBACK = 1.5

/** Local |x| of an approach foot, where the apron meets the bank. */
export function approachFootX(span: number = DEFAULT_SPAN): number {
  return deckLength(span) / 2 + APPROACH_LENGTH
}

/** Deck plus both approaches, end to end: everything a pedestrian walks on. */
export function walkLength(span: number = DEFAULT_SPAN): number {
  return deckLength(span) + 2 * APPROACH_LENGTH
}

/**
 * Local |x| at which the parapet ends, short of the mouth. Everything railed
 * lies inside +/- this; the last `APPROACH_RAIL_SETBACK` metres are open.
 */
export function railRunHalfLength(dims: BridgeDims): number {
  return deckLength(dims.span) / 2 + APPROACH_LENGTH - APPROACH_RAIL_SETBACK
}

/** Posts along an approach parapet: how many, and at what pitch. */
export const APPROACH_POST_COUNT = Math.round((APPROACH_LENGTH - APPROACH_RAIL_SETBACK) / 1.5)
export const APPROACH_POST_STEP = (APPROACH_LENGTH - APPROACH_RAIL_SETBACK) / APPROACH_POST_COUNT

/**
 * THE APRON GATE: where each approach parapet is broken so a visitor can step
 * sideways off the footway onto the apron beside it.
 *
 * Metres PAST THE DECK END, which is the one measurement both frames share —
 * this module works in local x from its own centre, navigation works in world z
 * from the deck centre, and both reach the same two points by adding these to
 * the deck end. That is what lets one list drive the drawn rail and the solid
 * one; see `approachParapetRuns` here and `railRuns` in `marine/overlook`.
 *
 * WHY THERE IS A GATE AT ALL. `marine/overlook` paves an apron down BOTH sides
 * of BOTH approaches, from the channel edge to the foot, and puts the benches,
 * the bollards and the water parapet on them — and the apron's inboard edge is
 * this handrail. A continuous parapet meant a visitor standing a metre from a
 * bench had to walk the remaining length of the approach, round the open mouth
 * and back up the bank to reach it. The railing is right; the absence of a way
 * through it was not.
 *
 * SIZED AND PLACED BY THE POSTS. Two post bays, 3.0 m, which is a place to walk
 * through rather than a slot to aim for — the same reasoning the viewing bays'
 * 2.2 m mouths are sized by, and wider because this one has no bay walls
 * funnelling into it. Landing it ON posts means the jambs are posts that were
 * there anyway and no post is left standing in the opening. One bay out from
 * the deck end, because that is where the overlook clusters its bench, its
 * bollards and its water parapet: a gate at the far end would open onto bare
 * paving with the view behind you.
 */
export const APPROACH_GATE = {
  near: APPROACH_POST_STEP,
  far: 3 * APPROACH_POST_STEP,
} as const

/**
 * The approach parapet as local |x| intervals, gate removed. Both ends of the
 * bridge and both sides of each use these same two runs, mirrored.
 *
 * Starts 0.1 m INSIDE the deck end so it butts the deck's own rail, which is
 * inset by that much; starting at the plate end left a 0.1 m hole in the
 * handrail at exactly the joint a hand is on.
 */
export function approachParapetRuns(dims: BridgeDims): readonly (readonly [number, number])[] {
  const halfDeck = deckLength(dims.span) / 2
  return [
    [halfDeck - 0.1, halfDeck + APPROACH_GATE.near],
    [halfDeck + APPROACH_GATE.far, railRunHalfLength(dims)],
  ]
}

/**
 * THE WALKING SURFACE, for anything that has to stand on this bridge — the
 * player, the crowd, and the furniture module putting benches on it.
 *
 * Local y of the top of the paving at local `x`, or `null` past the feet. Deck
 * and approaches are one continuous surface: flat over the deck plate, then
 * falling at the approach grade to the bank. This is the ONE definition of the
 * bridge's third dimension and the geometry below is laid against it, so
 * "drawn" and "walked" cannot drift apart again.
 */
export function bridgeSurfaceY(dims: BridgeDims, x: number): number | null {
  const along = Math.abs(x)
  const halfDeck = deckLength(dims.span) / 2
  const deckTop = deckSurfaceY(dims.deckHeight)
  if (along <= halfDeck) return deckTop
  const out = along - halfDeck
  if (out > APPROACH_LENGTH) return null
  return deckTop - approachRise(dims.deckHeight) * (out / APPROACH_LENGTH)
}

/**
 * Local z of a parapet's centreline. Both the drawn handrail and the clear
 * width are measured off this: the rail stands inside the deck edge by
 * 0.1 m, and `WALKWAY_EDGE_CLEARANCE` is the 0.2 m taken off each side to
 * cover it.
 */
export function railCentreZ(deckWidth: number = DEFAULT_DECK_WIDTH): number {
  return deckWidth / 2 - 0.1
}

/**
 * WORLD y of the walking surface, given the mount this module's header asks
 * for — the group at the waterline, which `Scene.tsx` does and the geometry
 * suite pins.
 *
 * Zero: flush with the promenade. Published because navigation needs the deck
 * height in the WORLD frame and the only deck height this module exported was
 * in its own local frame, measured from the water. Import this rather than
 * `DEFAULT_DECK_HEIGHT` for anything that walks.
 */
export const DECK_WORLD_Y = DEFAULT_DECK_SURFACE_Y - SEA_WALL_DROP

// ---------------------------------------------------------------------------
// The arch curve
// ---------------------------------------------------------------------------

const COSH_A = Math.cosh(ARCH_SHAPE)

/**
 * Height of the arch ABOVE THE DECK at normalised station `t`, where t = 0 is
 * the crown and t = +/-1 is a springing. A true catenary, normalised so that
 * archHeightAt(0) === archRise and archHeightAt(+/-1) === 0.
 */
export function archHeightAt(t: number, archRise: number = DEFAULT_ARCH_RISE): number {
  const u = Math.min(1, Math.abs(t))
  return (archRise * (COSH_A - Math.cosh(ARCH_SHAPE * u))) / (COSH_A - 1)
}

/** Radius of the arch tube at station `t`. Even section — see `ARCH_TUBE_RADIUS`. */
export function ribRadiusAt(_t: number): number {
  return ARCH_TUBE_RADIUS
}

/**
 * A point on one arch's centreline. `side` is +1 for the arch whose SPRINGINGS
 * are on the +z side — which, past the crossing, is the arch whose tip is over
 * -z. That sign flip is the crossing, and it is the whole silhouette.
 */
export function archPoint(
  dims: BridgeDims,
  t: number,
  side: 1 | -1,
  target: Vector3 = new Vector3(),
): Vector3 {
  const height = archHeightAt(t, dims.archRise)
  return target.set(
    (t * dims.span) / 2,
    dims.deckHeight + height,
    side * archLeanZ(dims, height),
  )
}

/**
 * Local z of an arch tip (its apex), signed for the arch springing on `side`.
 *
 * Negative for the +z arch: it has leaned clean over the deck. Published
 * because the night lighting has to know where the two horns are, and because
 * a test has to be able to fail if they stop being on the far side.
 */
export function archTipZ(dims: BridgeDims, side: 1 | -1): number {
  return side * archLeanZ(dims, dims.archRise)
}

/**
 * Where the two arch centrelines actually MEET, as normalised stations.
 *
 * Both arches are at z = 0 at the crossing height, so they intersect at the
 * two x where the curve reaches it — one on each haunch of the span, flanking
 * the splayed tips. Closed form off the catenary, not a search.
 *
 * Empty only if the crossing height is above the tips, which cannot happen
 * with the sheet's own ratios and is guarded rather than assumed.
 */
export function archCrossingStations(): number[] {
  const f = CROSSING_FRACTION_OF_RISE
  if (f >= 1) return [0]
  // archHeightAt(t) / rise = (coshA - cosh(A t)) / (coshA - 1) = f
  const target = COSH_A - f * (COSH_A - 1)
  if (target < 1) return []
  const t = Math.acosh(target) / ARCH_SHAPE
  return [-t, t]
}

/**
 * THE STAYS, as normalised stations along one arch.
 *
 * Evenly spaced ALONG THE CURVE — the sheet says "cables appear evenly spaced
 * along each arch", which is arc length and not an even step in x. Stations
 * whose stay would come out shorter than `MIN_STAY_LENGTH_RATIO x span` are
 * dropped: down there the arch is below the handrail and outside the deck.
 *
 * `STAYS_PER_ARCH_FACE` is NOT CONFIRMED — see its declaration.
 */
export function stayStations(dims: BridgeDims): number[] {
  const anchorY = dims.deckHeight - STAY_ANCHOR_DROP_RATIO * dims.span
  const minLength = MIN_STAY_LENGTH_RATIO * dims.span
  // `staysPerArchFace` stays, so `staysPerArchFace + 1` intervals of arc: the
  // samplers hand back stations including both springings, and a stay ON a
  // springing is a stay of zero length.
  const ts = arcLengthStations(STAYS_PER_ARCH_FACE + 1, dims)
  const out: number[] = []
  for (const t of ts) {
    if (Math.abs(Math.abs(t) - 1) < 1e-9) continue
    const top = dims.deckHeight + archHeightAt(t, dims.archRise)
    if (top - anchorY >= minLength) out.push(t)
  }
  return out
}

/**
 * Stay radius at station `t`: these are fine cables, not the heavy hangers the
 * module used to draw. Thickest at the deck anchor, thinning up the arch, and
 * sized off the tube so the two keep their relationship at any span.
 */
export function stayRadiusAt(t: number): number {
  const u = Math.min(1, Math.abs(t))
  return ARCH_TUBE_RADIUS * (0.21 - 0.07 * (1 - u))
}

/** Rib centreline sampled at `segments + 1` stations, springing to springing. */
export function ribStations(segments: number): number[] {
  return Array.from({ length: segments + 1 }, (_, i) => -1 + (2 * i) / segments)
}

/**
 * Slope of the arch centreline, dy/dx, at station `t`. Closed form.
 *
 * y(t) = deck + R (coshA - cosh(A t)) / (coshA - 1) and x(t) = t span / 2, so
 * dy/dx = -(2 R A / ((coshA - 1) span)) sinh(A t). Exported because the rib
 * shoes and the station sampler both need the tangent and neither should be
 * differencing the curve to find it.
 */
export function archSlopeAt(t: number, dims: BridgeDims): number {
  const k = (2 * dims.archRise * ARCH_SHAPE) / ((COSH_A - 1) * dims.span)
  return -k * Math.sinh(ARCH_SHAPE * Math.max(-1, Math.min(1, t)))
}

/**
 * Rib stations distributed by the SHAPE of the curve rather than evenly in t.
 *
 * WHY THIS EXISTS. `ribStations` steps uniformly in t, which is uniformly in
 * x, and at a rise-to-span of 0.77 the arch is nothing like uniform in x: the
 * tangent leaves the springing at 76 degrees, so a station step of 0.46 m in x
 * is 1.9 m of arc down at the feet and 0.46 m at the crown, while the
 * CURVATURE runs the other way — 5.6 m radius at the crown against 112 m at
 * the springing. Stepping in x therefore spends its vertices where the curve
 * is straightest and starves the one place the eye reads an arch as an arch.
 * Measured on the default dimensions, uniform t turns 4.7 degrees per segment
 * over the crown and 1.0 at the feet.
 *
 * WHAT THEY ARE EQUALISED ON. Not arc length and not turned angle: SAGITTA, the
 * distance a chord stands off the curve it is cutting, which is the faceting
 * itself and the only one of the three the eye can see. For a segment of arc
 * `ds` over a curve of radius `R` that is ds^2 / 8R, so equal sagitta wants
 * ds proportional to sqrt(R) — stations placed at equal increments of the
 * integral of sqrt(curvature) with respect to arc length. Both obvious
 * alternatives are measurably WORSE here, which is worth recording because both
 * look right on paper: equal arc length coarsens the crown, where the radius is
 * 5.6 m; equal turned angle strings 5.3 m chords across the haunches, where it
 * is 112 m, and 5.3 m of chord at 112 m stands 31 mm off the curve — six times
 * the faceting of the uniform sampling it was meant to improve on.
 *
 * Symmetric by construction — the density is even in t, and the two halves are
 * sampled once and mirrored — so there is always a station exactly ON the
 * crown and the two springings land exactly on +/-1. `segments` is rounded up
 * to the next even number for that reason.
 */
export function ribCurveStations(segments: number, dims: BridgeDims): number[] {
  return stationsByMeasure(segments, dims, 'sagitta')
}

/**
 * Stations at equal ARC LENGTH along the rib centreline — what an installer
 * gets pulling a tape over the arch, and therefore what the bulb runs want.
 */
export function arcLengthStations(segments: number, dims: BridgeDims): number[] {
  return stationsByMeasure(segments, dims, 'arc')
}

/**
 * Shared machinery for both: `segments + 1` symmetric stations at equal
 * increments of the named measure along the rib centreline.
 */
function stationsByMeasure(
  segments: number,
  dims: BridgeDims,
  measure: 'arc' | 'sagitta',
): number[] {
  const half = Math.max(1, Math.ceil(segments / 2))

  // Integrate both measures over [0, 1] on a fine grid. 512 bins is three
  // orders of magnitude finer than the 28 stations it feeds, so the inversion
  // below is limited by the station count and not by this.
  const BINS = 512
  const blend = new Float64Array(BINS + 1)
  const halfSpan = dims.span / 2
  // ds/dt = (span/2) sqrt(1 + (dy/dx)^2), and dtheta/dt = d(atan(dy/dx))/dt, so
  // sqrt(curvature) ds = sqrt((dtheta/dt) (ds/dt)) dt. Both are taken off the
  // closed-form slope.
  const dsdt = (t: number): number => {
    const s = archSlopeAt(t, dims)
    // The arch LEANS, so it travels in z as well as in y: dz/dx is
    // -tan(lean) dy/dx, and the arc element picks up that third component.
    // Left out, every "arc length" here is the length of the arch's SHADOW on
    // the elevation, and the stays come out bunched where it leans hardest.
    return halfSpan * Math.sqrt(1 + s * s * (1 + TAN_LEAN * TAN_LEAN))
  }
  const density = (t: number, t1: number): number => {
    const ds = ((dsdt(t) + dsdt(t1)) / 2) * (t1 - t)
    if (measure === 'arc') return ds
    const dtheta = Math.abs(Math.atan(archSlopeAt(t1, dims)) - Math.atan(archSlopeAt(t, dims)))
    return Math.sqrt(dtheta * ds)
  }
  for (let i = 1; i <= BINS; i++) {
    blend[i] = blend[i - 1] + density((i - 1) / BINS, i / BINS)
  }
  const totalMeasure = blend[BINS]
  for (let i = 0; i <= BINS; i++) blend[i] /= totalMeasure

  // Invert: find t where the measure reaches each equal increment.
  const positive: number[] = [0]
  let bin = 1
  for (let k = 1; k < half; k++) {
    const target = k / half
    while (bin < BINS && blend[bin] < target) bin++
    const lo = blend[bin - 1]
    const hi = blend[bin]
    const f = hi > lo ? (target - lo) / (hi - lo) : 0
    positive.push((bin - 1 + f) / BINS)
  }
  positive.push(1)

  const out: number[] = []
  for (let i = half; i >= 1; i--) out.push(-positive[i])
  out.push(0)
  for (let i = 1; i <= half; i++) out.push(positive[i])
  return out
}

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

      // `Color` converts sRGB hex to linear, which is what a vertex colour
      // attribute must be, so these read the same as a hex on a material.
      color.set(hex)
      const count = geometry.attributes.position.count
      const colors = new Float32Array(count * 3)
      for (let i = 0; i < count; i++) {
        colors[i * 3] = color.r
        colors[i * 3 + 1] = color.g
        colors[i * 3 + 2] = color.b
      }
      geometry.setAttribute('color', new BufferAttribute(colors, 3))

      // Box and sphere primitives carry material groups, which would split the
      // merged result back into several draw calls.
      geometry.clearGroups()

      // And they carry a `uv` attribute that the swept tubes do not, which
      // makes mergeGeometries refuse the whole set ("make sure uv exists among
      // all geometries, or in none of them") and hand back null. Nothing on
      // this bridge is textured, so strip everything but the three attributes
      // the merge actually needs. Found by merging for real in Node rather
      // than by reading the code.
      for (const name of Object.keys(geometry.attributes)) {
        if (name !== 'position' && name !== 'normal' && name !== 'color') {
          geometry.deleteAttribute(name)
        }
      }

      parts.push(geometry)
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
// Swept tube: the arch ribs, hangers, struts and handrails are all tubes
// ---------------------------------------------------------------------------

/**
 * Sweeps a circular section of varying radius along a polyline using
 * parallel-transport frames, so a curve that doubles back on itself — which
 * the arch very nearly does at the feet — never flips its section.
 *
 * No UVs and no seam vertices: nothing here is textured, so the ring wraps
 * straight round instead of duplicating a column of vertices.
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
      // Degenerate: the carried frame has collapsed onto the tangent. Reseed.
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
      // Winding checked numerically: these give outward vertex normals.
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

/** A straight tube between two points — hangers, struts, handrails. */
function strut(from: Vector3, to: Vector3, radius: number, radialSegments = 6): BufferGeometry {
  return sweepTube([from.clone(), to.clone()], [radius, radius], radialSegments, true)
}

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------

/**
 * THE PAINT, in ONE table, from §4 of the reference sheet.
 *
 * **These are eyeball estimates, not pipetted samples.** The sheet says so
 * outright: the colours were read off daylight photographs in a search-results
 * view, and nobody has sampled a pixel. They are therefore PROVISIONAL, and
 * they are gathered here — rather than scattered down the builders — so that
 * when someone does pipette them, it is one edit in one place and not six.
 *
 * Nothing below this line writes a hex literal.
 */
export const REFERENCE_PAINT = {
  /** The arch tubes: pale cream, warm-tinted. */
  arch: '#EDE6D6',
  /** The cable stays: light grey, near-white. */
  stay: '#D8D8D4',
  /** Railing and its lattice infill: grey steel. */
  railing: '#9AA0A0',
  /** The deck surface: mid grey, matte. */
  deck: '#8A8C8A',
  /** Abutments and bank seats: bare light concrete. */
  abutment: '#C8C4BA',
} as const

/*
 * Named for what they are STRUCTURALLY, so the builders read as structure and
 * the table above stays the only place a colour is decided.
 */
const ARCH_PAINT = REFERENCE_PAINT.arch
const STAY_PAINT = REFERENCE_PAINT.stay
const RAILING_PAINT = REFERENCE_PAINT.railing
const DECK_PAINT = REFERENCE_PAINT.deck
const ABUTMENT_PAINT = REFERENCE_PAINT.abutment
/** Warm white, the colour the arch is actually traced with at night. */
export const LIGHT_WARM = '#ffe6bb'
export const LIGHT_COOL = '#cfe4ff'

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

/**
 * Everything made of steel: the two LEANING, CROSSING arches, their shoes, the
 * cable stays, the outriggers, the edge beams and the handrails. One merged
 * geometry, one draw call.
 *
 * There is no crown bracing any more. Two parallel ribs needed transverse
 * struts and X-diagonals to stop them reading as two unrelated curves; these
 * two arches cross each other, which is the brace, and the sheet shows no
 * bracing between them. A strut nobody measured is an invention.
 */
export function buildSteelGeometry(dims: BridgeDims, ribSegments = 56): BufferGeometry {
  const painter = createPainter()
  const deckTop = deckSurfaceY(dims.deckHeight)
  const soffit = deckTop - DECK_THICKNESS
  const anchorY = deckTop - STAY_ANCHOR_DROP_RATIO * dims.span
  const stations = stayStations(dims)
  /*
   * Stations by the shape of the curve, not evenly in x — see
   * `ribCurveStations`. Swapping the sampler is the single biggest thing in
   * this module for how ROUND the arch reads, and it costs nothing: same
   * station count, same triangles, they are just put where the curve bends.
   */
  const ts = ribCurveStations(ribSegments, dims)

  // --- the two leaning arches ----------------------------------------------
  for (const side of [1, -1] as const) {
    const centres = ts.map((t) => archPoint(dims, t, side))
    const radii = ts.map((t) => ribRadiusAt(t))
    /*
     * TWELVE radial segments, not eight.
     *
     * The centreline was never the faceting the eye catches — at 56 stations
     * its worst chord stands 2 mm off the true curve. The SECTION was: an
     * 8-gon through the tube cuts the silhouette in flats you can count the
     * sides of from the deck; at 12 that faceting drops below the 18 mm
     * balusters already on this bridge. It costs 456 triangles an arch and
     * buys the one curve the whole structure is.
     */
    painter.add(sweepTube(centres, radii, 12, true), ARCH_PAINT)

    /*
     * Shoes: the rib foot carries on along its OWN TANGENT into the bank seat,
     * so the arch looks planted rather than resting on the deck.
     *
     * The tangent is taken from the closed form rather than differenced off
     * the last two stations. With curvature-weighted sampling those two can be
     * 0.2 m apart at the crown and 1.3 m at the feet, so a difference quotient
     * was quietly reporting the chord angle instead of the tangent and the
     * shoe left the rib with a visible kink in it.
     */
    for (const end of [0, ts.length - 1]) {
      const foot = centres[end]
      const slope = archSlopeAt(ts[end], dims)
      const outward = end === 0 ? -1 : 1
      // In THREE dimensions now: the arch leans, so dz/dx is -tan(lean) dy/dx
      // and a tangent with a zero z component would leave the shoe pointing
      // out of the arch's own plane.
      const direction = new Vector3(
        outward,
        outward * slope,
        -side * outward * slope * TAN_LEAN,
      ).normalize()
      // At a rise-to-span of 0.77 the rib leaves the deck at about 75 degrees,
      // so a fixed 2.6 m shoe would drive the toe straight through the water
      // surface. Clamp the reach so the toe stops 0.3 m above y = 0.
      // The floor allows for the shoe's own radius: the toe ring is nearly
      // perpendicular to a 76-degree tangent, so its lowest vertex sits well
      // below the centreline the clamp is computed on.
      const shoeRadius = ARCH_TUBE_RADIUS * 1.3
      const reach =
        direction.y < -1e-6
          ? Math.min(2.6, Math.max(0, foot.y - 0.3 - shoeRadius) / -direction.y)
          : 2.6
      const toe = foot.clone().addScaledVector(direction, reach)
      /*
       * FLARED, from the rib's own section at the joint out to 1.3 x at the
       * toe. A constant-section shoe 18% fatter than the rib met it in a
       * 0.07 m step all the way round — a collar floating at the springing
       * where the eye expects the rib to GROW into its socket. Swept in three
       * stations so the flare itself is curved, and at 10 radial segments to
       * match the rib it continues.
       */
      const mid = foot.clone().addScaledVector(direction, reach * 0.45)
      painter.add(
        sweepTube(
          [foot.clone(), mid, toe],
          [ARCH_TUBE_RADIUS * 1.02, ARCH_TUBE_RADIUS * 1.12, shoeRadius],
          10,
          true,
        ),
        ARCH_PAINT,
      )
    }
  }

  /*
   * --- the cable stays -----------------------------------------------------
   *
   * A FAN OF FINE CABLES, which is what the photographs show, and not the comb
   * of eleven heavy vertical hangers this module used to draw. Each arch
   * carries `STAYS_PER_ARCH_FACE` of them (NOT CONFIRMED: 14-20 in the sheet)
   * spaced evenly along its own curve.
   *
   * WHERE THE BOTTOM END LANDS IS NOT CONFIRMED. The sheet says only that the
   * stays "fan from each arch down to the deck edges". Each arch's stays are
   * anchored on the edge beam on the SAME side as that arch's SPRINGINGS,
   * which is the shorter of the two possible runs and keeps every cable
   * outboard of the walking surface rather than slanting across it. If the
   * user's video shows them crossing to the far edge instead, this is the one
   * line to change — and the headroom assertion in the suite is what would
   * catch it going wrong.
   */
  const edgeZ = dims.deckWidth / 2
  for (const t of stations) {
    const radius = stayRadiusAt(t)
    for (const side of [1, -1] as const) {
      const top = archPoint(dims, t, side)
      const anchor = new Vector3(top.x, anchorY, side * edgeZ)
      // Start the cable just inside the tube's own skin, so the joint reads as
      // a fixing and not as a cable floating off the surface.
      top.y -= ribRadiusAt(t) * 0.5
      painter.add(strut(top, anchor, radius, 5), STAY_PAINT)
    }
  }

  /*
   * --- outriggers and edge beams -------------------------------------------
   *
   * Each stay lands on a longitudinal edge beam at the deck edge, carried on
   * cross beams inside the slab depth. The cross beams sit INSIDE that depth
   * rather than hanging below it, and there are no longitudinal girders at
   * all: on a 2.4 m deck every centimetre under the soffit is boat headroom
   * and the channel only has about 2 m of it. Slightly shallower than the slab
   * so no face is coplanar with it and nothing z-fights.
   */
  const outriggerY = soffit + DECK_THICKNESS / 2
  for (const t of stations) {
    const x = (t * dims.span) / 2
    painter.add(
      new BoxGeometry(0.3, DECK_THICKNESS * 0.82, dims.deckWidth + 0.1),
      RAILING_PAINT,
      [x, outriggerY, 0],
    )
  }
  for (const side of [1, -1] as const) {
    painter.add(
      new BoxGeometry(deckLength(dims.span) - 1.0, DECK_THICKNESS * 0.86, 0.26),
      RAILING_PAINT,
      [0, outriggerY, side * edgeZ],
    )
  }

  // --- handrails -----------------------------------------------------------
  const railZ = railCentreZ(dims.deckWidth)
  const railLength = deckLength(dims.span)
  const postStep = 1.5
  const postCount = Math.floor(railLength / postStep)
  const postX = Array.from(
    { length: postCount + 1 },
    (_, i) => -railLength / 2 + 0.2 + (i * (railLength - 0.4)) / postCount,
  )
  for (const side of [1, -1] as const) {
    for (const x of postX) {
      painter.add(
        new BoxGeometry(0.075, RAILING_HEIGHT, 0.075),
        RAILING_PAINT,
        [x, deckTop + RAILING_HEIGHT / 2, side * railZ],
      )
    }
    for (const h of [0.3, 0.58, 0.86, RAILING_HEIGHT]) {
      painter.add(
        new BoxGeometry(railLength - 0.2, h === RAILING_HEIGHT ? 0.085 : 0.05, 0.11),
        RAILING_PAINT,
        [0, deckTop + h, side * railZ],
      )
    }

    /*
     * Vertical infill between the posts.
     *
     * Four horizontal rails at 28 cm centres read fine from the air and read as
     * a gap you could put a leg through from two metres away — which is what a
     * visitor leaning on this will be. Real footbridge parapets over water are
     * infilled, both because a child fits between horizontals and because
     * horizontals are a ladder. Slim bars at 120 mm clear, the standard that
     * exists for exactly this, which also happens to be what makes the parapet
     * read as a parapet at arm's length instead of as four lines in space.
     *
     * 0.19 m pitch over 31 m is 163 bars a side. They are 18 mm square and go
     * into the same merged steel, so the whole railing is still part of one
     * draw call; 3,900 triangles on the structure the player's hand is on is
     * the cheapest detail in this module.
     */
    const INFILL_PITCH = 0.19
    const infillSpan = railLength - 0.4
    const infillCount = Math.floor(infillSpan / INFILL_PITCH)
    for (let i = 0; i <= infillCount; i++) {
      const x = -infillSpan / 2 + (i * infillSpan) / infillCount
      // Skip where a post already stands, or the two z-fight.
      let underPost = false
      for (const px of postX) {
        if (Math.abs(x - px) < 0.07) {
          underPost = true
          break
        }
      }
      if (underPost) continue
      painter.add(
        new BoxGeometry(0.018, RAILING_HEIGHT - 0.3 - 0.0425, 0.018),
        RAILING_PAINT,
        [x, deckTop + (0.3 + RAILING_HEIGHT - 0.0425) / 2, side * railZ],
      )
    }
  }

  /*
   * --- approach parapets ---------------------------------------------------
   *
   * The deck's parapet stops at the deck plate, and until now so did every
   * drawn thing on this bridge — but the solid world publishes railing runs
   * along the whole 55 m corridor, deck AND both approaches. A visitor on the
   * approach was being turned by a handrail that was not there.
   *
   * POST AND RAIL, with no vertical infill, which is the one place the
   * approaches are deliberately NOT built like the deck. The deck's infill is
   * there because a child fits between horizontals and the drop beyond them is
   * the channel; an approach is paving on dry bank with nothing to fall into,
   * and real approaches are railed more lightly for exactly that reason. It
   * also keeps 3,000 triangles of 18 mm baluster off a 24 m run that is only
   * ever seen from alongside.
   *
   * Written for a sloping approach as well as a level one: the rails tilt at
   * the approach grade and the posts stay vertical with their feet on the
   * surface, so a re-levelled promenade gets a real ramp rather than a flat
   * parapet hanging over a wedge.
   */
  {
    const halfDeck = deckLength(dims.span) / 2
    const rise = approachRise(dims.deckHeight)
    const grade = rise / APPROACH_LENGTH
    const tilt = Math.atan(grade)
    /*
     * Laid from `approachParapetRuns` — the SAME list `marine/overlook`'s
     * `railRuns` cuts the solid railing from, reached through the same two
     * offsets past the deck end. The one thing this parapet must never be is a
     * handrail that is drawn where nothing stops a body, or stops a body where
     * nothing is drawn, and the only durable way to guarantee that is for both
     * to come off one list rather than two that look alike.
     */
    const runs = approachParapetRuns(dims)
    const gateJambs = [halfDeck + APPROACH_GATE.near, halfDeck + APPROACH_GATE.far]

    for (const side of [1, -1] as const) {
      for (const railSide of [1, -1] as const) {
        for (const [from, to] of runs) {
          const span = (to - from) / Math.cos(tilt)
          const midX = side * (from + to) / 2
          const midY = bridgeSurfaceY(dims, midX) ?? deckTop
          for (const h of [0.3, 0.58, 0.86, RAILING_HEIGHT]) {
            painter.add(
              new BoxGeometry(span, h === RAILING_HEIGHT ? 0.085 : 0.05, 0.11),
              RAILING_PAINT,
              [midX, midY + h, railSide * railZ],
              // Rotating about +z takes the box's +x towards -y, which is
              // downhill on the +x approach and uphill on the -x one; hence the
              // sign. Zero while the approach is level.
              [0, 0, -side * tilt],
            )
          }
        }

        /*
         * Posts, one approach pitch out from the deck's own end post so the two
         * do not z-fight. Any post that would stand INSIDE the gate is dropped;
         * the gate's two jambs and the newel at the mouth are stouter, which is
         * how a real parapet ends a run — a 75 mm baluster left holding the end
         * of a handrail reads as a snapped-off one.
         */
        for (let i = 1; i <= APPROACH_POST_COUNT; i++) {
          const along = halfDeck + i * APPROACH_POST_STEP
          if (along > gateJambs[0] + 1e-6 && along < gateJambs[1] - 1e-6) continue
          const x = side * along
          const base = bridgeSurfaceY(dims, x) ?? deckTop
          const stout =
            i === APPROACH_POST_COUNT ||
            Math.abs(along - gateJambs[0]) < 1e-6 ||
            Math.abs(along - gateJambs[1]) < 1e-6
          const height = stout ? RAILING_HEIGHT + 0.08 : RAILING_HEIGHT
          painter.add(
            new BoxGeometry(stout ? 0.11 : 0.075, height, stout ? 0.11 : 0.075),
            RAILING_PAINT,
            [x, base + height / 2, railSide * railZ],
          )
        }
      }
    }
  }

  const geometry = painter.build()
  geometry.boundingSphere = bridgeBoundingSphere(dims)
  return geometry
}

/** The walking surface, its kerbs, and the two bank seats. One draw call. */
export function buildDeckGeometry(dims: BridgeDims): BufferGeometry {
  const painter = createPainter()
  const deckTop = deckSurfaceY(dims.deckHeight)
  const soffit = deckTop - DECK_THICKNESS
  const length = deckLength(dims.span)

  /*
   * The plate. Flat and level by construction: no camber, because people walk
   * on it and the crowd agent assumes a plane.
   *
   * Its top is BAY_DEPTH below the walking surface, not at it. The bays below
   * are laid on top of the plate and their tops ARE the walking surface, and
   * when the plate's top sat at the same height the two were coincident
   * upward-facing faces over the whole 31 m deck — which is a depth fight, not
   * a reveal. Dropping the plate 5.5 cm leaves the joints as actual grooves
   * with the plate visible in the bottom of them, which is what the bay comment
   * below says they are for. The SOFFIT does not move: the deck is still
   * DECK_THICKNESS deep and boat headroom is unchanged.
   */
  const BAY_DEPTH = 0.055
  painter.add(
    new BoxGeometry(length, DECK_THICKNESS - BAY_DEPTH, dims.deckWidth),
    DECK_PAINT,
    [0, (soffit + deckTop - BAY_DEPTH) / 2, 0],
  )
  /*
   * The walking surface, as SLABS WITH JOINTS between them rather than one
   * continuous plate.
   *
   * This is the single biggest thing on the bridge at walking height. A 31 m by
   * 4.2 m box of flat grey is a floor you can see the whole of at once and read
   * nothing from: no scale, no direction of travel, no sense of moving over
   * anything. A real deck is cast or laid in bays with a joint every metre or
   * so, and those joints running away under your feet are what tell you how
   * fast you are crossing and how far there is to go.
   *
   * Each bay is 2 cm short of its pitch, so the plate below shows through as a
   * dark line, and each carries its own tone off a cheap integer hash — poured
   * bays never match, and a deck where they all do looks printed.
   */
  const BAY_PITCH = 1.05
  const BAY_JOINT = 0.02
  const bays = Math.max(1, Math.round((length - 0.04) / BAY_PITCH))
  const bayPitch = (length - 0.04) / bays
  const wearing = new Color(DECK_PAINT)
  for (let i = 0; i < bays; i++) {
    const x = -length / 2 + 0.02 + bayPitch * (i + 0.5)
    // Deterministic, so the pattern does not depend on iteration order.
    const h = (Math.imul(i + 1, 0x45d9f3b) >>> 18) / 16384
    const shade = 0.9 + h * 0.2
    const tone = `#${new Color(wearing.r * shade, wearing.g * shade, wearing.b * shade)
      .getHexString()}`
    painter.add(
      new BoxGeometry(bayPitch - BAY_JOINT, BAY_DEPTH, dims.deckWidth - 0.04),
      tone,
      [x, deckTop - BAY_DEPTH / 2, 0],
    )
  }

  // Kerb upstands, inside the clearance already taken off the walkable width.
  for (const side of [1, -1] as const) {
    painter.add(
      new BoxGeometry(length, 0.1, 0.14),
      DECK_PAINT,
      [0, deckTop + 0.05, side * (dims.deckWidth / 2 - 0.07)],
    )
  }

  // Bank seats. They stand on the water line and rise to the deck soffit;
  // nothing in this module goes below y = 0. Wide enough to carry BOTH arches'
  // springings, which now stand well outboard of the deck edge: the seat is
  // what the two feet at each end are socketed into, so it has to reach past
  // `archSpringingZ` rather than past the deck.
  const seatHalf = archSpringingZ(dims) + ARCH_TUBE_RADIUS * 2.6
  for (const side of [1, -1] as const) {
    painter.add(
      new BoxGeometry(ABUTMENT_OVERLAP + 0.6, soffit, seatHalf * 2),
      ABUTMENT_PAINT,
      [side * (dims.span / 2 + ABUTMENT_OVERLAP / 2), soffit / 2, 0],
    )
  }

  /*
   * --- the two approaches --------------------------------------------------
   *
   * THE DEFECT THIS FIXES. `navigation/festivalSolids.ts` has published a 12 m
   * approach at each end of this bridge for as long as there has been a
   * player, and the player has walked it — but no module ever built it, so the
   * approach was 12 m of bare terrain that navigation treated as part of the
   * bridge. Laying it is what makes the crossing read as a crossing: you walk
   * onto paving, between parapets, over the channel and off again, instead of
   * stepping from grass onto a slab that starts in mid-air.
   *
   * LEVEL, by derivation and not by assumption — see `APPROACH_RISE`. The
   * builder is written for the general case (a rotated slab IS a constant-grade
   * wedge, exactly, and degenerates to a flat apron when the grade is zero), so
   * the day the promenade is re-levelled this lays a real ramp with no further
   * work.
   *
   * COPLANAR WITH THE TERRAIN, and deliberately not lifted clear of it: the
   * terrain pushes every one of its own fills BACK with polygonOffsetUnits 1..6
   * (see city/Terrain.tsx), so paving drawn at the default offset wins the
   * depth test against ground at the same height without needing to float
   * above it. A 2 cm lift would have read as a kerb nobody built and would have
   * put the drawn surface 2 cm off the walked one.
   */
  {
    const halfDeck = length / 2
    const rise = approachRise(dims.deckHeight)
    const grade = rise / APPROACH_LENGTH
    const tilt = Math.atan(grade)
    const cos = Math.cos(tilt)
    /*
     * The slab runs from the deck end to the foot, plus an overlap tucked
     * UNDER the deck plate so there can be no hairline gap at the joint
     * whatever the grade. The overlap is buried inside the deck's own slab,
     * which is why the apron's top face is dropped BAY_DEPTH like the deck's:
     * two coincident upward faces there would fight for the same pixels.
     */
    const OVERLAP = 0.4
    const slopeRun = APPROACH_LENGTH / cos
    const bays = Math.max(1, Math.round(APPROACH_LENGTH / BAY_PITCH))
    const bayRun = slopeRun / bays

    for (const side of [1, -1] as const) {
      // Rotating the box about +z by -side*tilt lays its own +x axis along the
      // slope, which makes a plain box an EXACT constant-grade wedge, and the
      // identity when the grade is zero. The box's local -y then points along
      // (-side sin tilt, -cos tilt): down-slope, not straight down, so the
      // slab hangs below its own walking surface.
      const rot: XYZ = [0, 0, -side * tilt]
      const nx = -side * Math.sin(tilt)
      const ny = -cos
      /** Local y of the walking surface `d` metres out from the deck end. */
      const topAt = (d: number): number => deckTop - grade * d
      /**
       * Centre of a part of depth `t` buried `below` metres under the walking
       * surface, `d` metres out from the deck end. Measured along the slope's
       * own normal, so it is exact at any grade.
       */
      const seat = (d: number, below: number, t: number): XYZ => [
        side * (halfDeck + d) + nx * (below + t / 2),
        topAt(d) + ny * (below + t / 2),
        0,
      ]

      // Slab: top dropped BAY_DEPTH, so the bays laid on it are the surface.
      const slabDepth = APPROACH_THICKNESS - BAY_DEPTH
      const slabMid = (APPROACH_LENGTH - OVERLAP * cos) / 2
      painter.add(
        new BoxGeometry(slopeRun + OVERLAP, slabDepth, dims.deckWidth),
        DECK_PAINT,
        seat(slabMid, BAY_DEPTH, slabDepth),
        rot,
      )

      // Paving bays, continuing the deck's own 1.05 m rhythm up the approach so
      // the joints run unbroken from the promenade to the crossing.
      for (let i = 0; i < bays; i++) {
        const d = bayRun * (i + 0.5) * cos
        // Offset the hash from the deck's so the two runs do not repeat the
        // same sequence of tones either side of the joint.
        const h = (Math.imul(i + 97, 0x45d9f3b) >>> 18) / 16384
        const shade = 0.9 + h * 0.2
        const tone = `#${new Color(wearing.r * shade, wearing.g * shade, wearing.b * shade)
          .getHexString()}`
        painter.add(
          new BoxGeometry(bayRun - BAY_JOINT, BAY_DEPTH, dims.deckWidth - 0.04),
          tone,
          seat(d, 0, BAY_DEPTH),
          rot,
        )
      }

      /*
       * Kerb upstands, butted end to end against the deck's own — and STOPPED
       * short of the mouth. Run the full length and the 0.1 m kerb crosses the
       * entrance, so the splayed wings below are fenced off from the apron they
       * are meant to widen and the 6.2 m mouth is a 4.2 m one with a trip at
       * either side of it. The last stretch is deliberately kerb-free: apron and
       * wings there are one flush landing.
       */
      const kerbRun = APPROACH_LENGTH - APPROACH_MOUTH_LENGTH
      const kerbMid = kerbRun / 2
      for (const edge of [1, -1] as const) {
        painter.add(
          new BoxGeometry(kerbRun / cos, 0.1, 0.14),
          DECK_PAINT,
          [side * (halfDeck + kerbMid), topAt(kerbMid) + 0.05, edge * (dims.deckWidth / 2 - 0.07)],
          rot,
        )
      }

      // The splayed mouth: two wings at bank level either side of the last
      // stretch, so the entrance is 6.2 m wide where it meets the open ground
      // and a visitor walks in rather than aims at a slot. Wings rather than a
      // wider slab, because a wider slab would overlap this one in plan and two
      // coplanar paving surfaces z-fight.
      const wingX = side * (approachFootX(dims.span) - APPROACH_MOUTH_LENGTH / 2)
      const bankTop = deckTop - rise
      for (const edge of [1, -1] as const) {
        painter.add(
          new BoxGeometry(APPROACH_MOUTH_LENGTH, APPROACH_THICKNESS, APPROACH_MOUTH_WING),
          DECK_PAINT,
          [
            wingX,
            bankTop - APPROACH_THICKNESS / 2,
            edge * (dims.deckWidth / 2 + APPROACH_MOUTH_WING / 2),
          ],
        )
      }
    }
  }

  const geometry = painter.build()
  geometry.boundingSphere = bridgeBoundingSphere(dims)
  return geometry
}

/**
 * Emissive geometry: the lamp lenses on the handrail, the strip that washes
 * the deck soffit, and the crown beacon. Drawn unlit with a basic material
 * whose colour the component scales by `night`, so these are the only parts
 * that change between day and night.
 */
export function buildGlowGeometry(dims: BridgeDims): BufferGeometry {
  const painter = createPainter()
  const deckTop = deckSurfaceY(dims.deckHeight)
  const length = deckLength(dims.span)

  // Lamp lenses on every fourth post, mounted OUTBOARD of the handrail.
  // On the rail centreline a 0.13 m lens bulged 0.06 m inside the walkable
  // width — not enough to trip anyone, but the crowd agent is about to treat
  // that width as clear, so nothing of mine is allowed inside it. Outboard is
  // also where these are really fitted: they throw light out and down onto
  // the channel, not into the walker's eyes.
  const lampStep = 6
  const lampCount = Math.floor(length / lampStep)
  const lampZ = dims.deckWidth / 2 + 0.06
  for (const side of [1, -1] as const) {
    for (let i = 0; i <= lampCount; i++) {
      const x = -length / 2 + 0.6 + (i * (length - 1.2)) / lampCount
      painter.add(
        new SphereGeometry(0.13, 6, 4),
        LIGHT_WARM,
        [x, deckTop + RAILING_HEIGHT + 0.14, side * lampZ],
      )
    }
  }

  // The deck is lit from below in the reference: a continuous strip along each
  // edge throwing light down onto the channel.
  //
  // OUTBOARD of the slab edge and FLUSH with the soffit, not slung under it.
  // Slung under, it was the lowest thing over the channel and cost the boats
  // 8 cm of a 2 m headroom — see `navigationClearance`. Out here it clears the
  // slab's own footprint, so it still reads from the water and from directly
  // below, and nothing of this module hangs into the navigation envelope.
  const stripZ = dims.deckWidth / 2 + 0.09
  for (const side of [1, -1] as const) {
    painter.add(
      new BoxGeometry(length - 1.4, DECK_THICKNESS * 0.5, 0.14),
      LIGHT_COOL,
      [0, deckTop - DECK_THICKNESS + DECK_THICKNESS * 0.25, side * stripZ],
    )
  }

  // Crown beacon, between the ribs at the top of the arch.
  painter.add(new SphereGeometry(0.3, 8, 6), LIGHT_WARM, [
    0,
    dims.deckHeight + dims.archRise + 0.5,
    0,
  ])

  const geometry = painter.build()
  geometry.boundingSphere = bridgeBoundingSphere(dims)
  return geometry
}

// ---------------------------------------------------------------------------
// The light cloud
// ---------------------------------------------------------------------------

/** Point kinds, matched in the vertex shader. */
export const KIND_ARCH = 0
export const KIND_RAIL = 1
export const KIND_SOFFIT = 2
export const KIND_CROWN = 3

/**
 * Every bulb on the bridge, in one Points geometry and therefore one draw
 * call. `aRun` is 0..1 along the arch and drives the slow chase; `aSeed`
 * gives each bulb its own shimmer phase.
 */
export function buildLightPoints(dims: BridgeDims, seed = DEFAULT_SEED): BufferGeometry {
  const rng = createRng(seed)
  const positions: number[] = []
  const tints: number[] = []
  const seeds: number[] = []
  const sizes: number[] = []
  const kinds: number[] = []
  const runs: number[] = []

  const warm = new Color(LIGHT_WARM)
  const cool = new Color(LIGHT_COOL)
  const point = new Vector3()

  const write = (p: Vector3, kind: number, size: number, tint: Color, run: number) => {
    positions.push(p.x, p.y, p.z)
    tints.push(tint.r, tint.g, tint.b)
    seeds.push(rng() * 100)
    sizes.push(size)
    kinds.push(kind)
    runs.push(run)
  }

  /*
   * --- the arch, traced bulb by bulb ---------------------------------------
   *
   * Spacing is measured ALONG THE CURVE, not in t, so the bulbs do not bunch up
   * at the crown the way an even t-step makes them. That is what this comment
   * always claimed and it was not true: the loop stepped uniformly in t, which
   * at this rise-to-span put bulbs 0.46 m apart over the crown and 1.9 m apart
   * at the feet — four to one, on a run of lights whose whole job is to read as
   * an even line tracing the arch, and the chase along it ran four times faster
   * at the springing than at the top. `ribCurveStations` is half arc and half
   * turn; pure arc length is what an installer pulls off a tape, so the bulbs
   * get their own sampler rather than borrowing the ribs'.
   */
  const archBulbs = 132
  const bulbTs = arcLengthStations(archBulbs, dims)
  for (const side of [1, -1] as const) {
    for (let i = 0; i <= archBulbs; i++) {
      const t = bulbTs[i]
      archPoint(dims, t, side, point)
      // Sit the bulb on the outer face of the rib.
      point.z += side * (ribRadiusAt(t) + 0.04)
      write(point, KIND_ARCH, 2.6 + rng() * 0.5, warm, i / archBulbs)
    }
  }

  /*
   * --- handrail lights -----------------------------------------------------
   *
   * Along the WHOLE parapet, approaches included, and not just the deck plate.
   * A lit 31 m deck with 24 m of unlit approach either side reads at night as a
   * bridge floating in a dark field — and the approach is where a visitor walks
   * in, so it is the one stretch that has to look like somewhere you may go.
   * Height follows `bridgeSurfaceY`, so the run steps down a graded approach
   * with the rail instead of flying level off the end of it, and the apron
   * gates are skipped — a bulb line is fixed TO the handrail, so three of them
   * hanging in the opening would be three bulbs on nothing.
   */
  const railY = RAILING_HEIGHT + 0.06
  const railXs = railBulbStations(dims)
  for (const side of [1, -1] as const) {
    for (const { x, run } of railXs) {
      point.set(x, (bridgeSurfaceY(dims, x) ?? dims.deckHeight) + railY, side * railCentreZ(dims.deckWidth))
      write(point, KIND_RAIL, 2.1 + rng() * 0.4, warm, run)
    }
  }
  const length = deckLength(dims.span)

  // --- soffit wash ---------------------------------------------------------
  const soffitBulbs = Math.round(length / 2)
  for (const side of [1, -1] as const) {
    for (let i = 0; i <= soffitBulbs; i++) {
      const x = -length / 2 + 0.7 + (i * (length - 1.4)) / soffitBulbs
      // On the outboard strip, flush with the soffit — see buildGlowGeometry.
      point.set(
        x,
        dims.deckHeight - DECK_THICKNESS * 0.75,
        side * (dims.deckWidth / 2 + 0.09),
      )
      write(point, KIND_SOFFIT, 2.4 + rng() * 0.5, cool, i / soffitBulbs)
    }
  }

  // --- crown cluster -------------------------------------------------------
  for (let i = 0; i < 10; i++) {
    const angle = (i / 10) * Math.PI * 2
    point.set(
      Math.cos(angle) * 0.42,
      dims.deckHeight + dims.archRise + 0.5 + Math.sin(angle) * 0.42,
      0,
    )
    write(point, KIND_CROWN, 3.6 + rng() * 0.8, warm, 0.5)
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3))
  geometry.setAttribute('aTint', new BufferAttribute(Float32Array.from(tints), 3))
  geometry.setAttribute('aSeed', new BufferAttribute(Float32Array.from(seeds), 1))
  geometry.setAttribute('aSize', new BufferAttribute(Float32Array.from(sizes), 1))
  geometry.setAttribute('aKind', new BufferAttribute(Float32Array.from(kinds), 1))
  geometry.setAttribute('aRun', new BufferAttribute(Float32Array.from(runs), 1))
  geometry.boundingSphere = bridgeBoundingSphere(dims)
  return geometry
}

/** How many bulbs `buildLightPoints` writes, without building it. */
export function lightPointCount(dims: BridgeDims): number {
  const length = deckLength(dims.span)
  return (
    2 * (132 + 1) +
    2 * railBulbStations(dims).length +
    2 * (Math.round(length / 2) + 1) +
    10
  )
}

/**
 * Where the handrail bulbs sit along one parapet: local x, and `run`, the 0..1
 * chase parameter.
 *
 * Shared by the emitter and the closed-form count so the two cannot disagree —
 * they did not before only because the spacing was a single expression, and it
 * is not any more now that the apron gates have to be skipped. `run` is kept on
 * the UNGAPPED parameter so the chase crosses a gate at the same speed it runs
 * along the rail, rather than jumping.
 */
export function railBulbStations(dims: BridgeDims): { x: number; run: number }[] {
  const half = railRunHalfLength(dims)
  const halfDeck = deckLength(dims.span) / 2
  const count = Math.round(half * 2)
  const out: { x: number; run: number }[] = []
  for (let i = 0; i <= count; i++) {
    const x = -half + (i * half * 2) / count
    const along = Math.abs(x) - halfDeck
    const inGate = along > APPROACH_GATE.near && along < APPROACH_GATE.far
    if (!inGate) out.push({ x, run: i / count })
  }
  return out
}

// ---------------------------------------------------------------------------
// What the night lighting needs
// ---------------------------------------------------------------------------

/**
 * THE TWO ARCH CENTRELINES, AS SAMPLEABLE PATHS — published for the lighting.
 *
 * §5 of the reference sheet is explicit that the arch TUBES THEMSELVES are the
 * light source: they read as continuous glowing lines along the arches, not as
 * spot-lit surfaces. So whatever traces them has to walk the real centreline of
 * the real leaning arch, and must not re-derive it from a rise and an offset —
 * that is how a light run ends up beside the thing it is lighting.
 *
 * `samples` stations per arch, spaced evenly ALONG THE CURVE (the lean
 * included), springing to springing. Fresh vectors: the caller keeps them.
 */
export function archCentreline(
  dims: BridgeDims,
  side: 1 | -1,
  samples: number,
): Vector3[] {
  return arcLengthStations(Math.max(2, samples), dims).map((t) =>
    archPoint(dims, t, side),
  )
}

/**
 * The two points where the arches cross, and the two splayed tips: the four
 * places the silhouette is decided, in local metres.
 *
 * Everything that has to sit ON the structure — a beacon, a chase's turning
 * point, a reflection sample — should ask for these rather than add a ratio to
 * a rise.
 */
export function archLandmarks(dims: BridgeDims): {
  crossings: Vector3[]
  tips: { side: 1 | -1; point: Vector3 }[]
} {
  return {
    crossings: archCrossingStations().map((t) => archPoint(dims, t, 1)),
    tips: ([1, -1] as const).map((side) => ({
      side,
      point: archPoint(dims, 0, side),
    })),
  }
}

// ---------------------------------------------------------------------------
// Bounding sphere
// ---------------------------------------------------------------------------

/**
 * One generous sphere shared by every part of the bridge.
 *
 * The arch is 32 m tall and 78 m long, so a per-part tight sphere makes the
 * renderer cull the ribs and the deck independently and at different moments
 * as you swing past — you get a bridge that loses its arch for a frame. One
 * sphere round the whole structure, with a margin for the additive bloom the
 * Points leave outside their own geometry, culls the lot as a unit.
 */
export function bridgeBoundingSphere(dims: BridgeDims): Sphere {
  // The APPROACHES, not just the deck plate: the aprons and their parapets run
  // 12 m past each end, and a sphere drawn round the plate alone would pop them
  // out of view whenever the crossing left frame edge-on.
  const length = walkLength(dims.span)
  const crownY = dims.deckHeight + dims.archRise + 1
  const centreY = crownY / 2
  // Both the springings (widest at deck level) and the splayed tips lie inside
  // this: the lean only ever carries the arch from +springingZ to -tipZ.
  const halfZ = archSpringingZ(dims) + 1.5
  const radius =
    Math.sqrt((length / 2) ** 2 + (crownY - centreY) ** 2 + halfZ ** 2) * 1.08
  return new Sphere(new Vector3(0, centreY, 0), radius)
}

/** Footprint of the glow the bridge throws on the water, for the pool quad. */
export function waterPoolSize(dims: BridgeDims): { length: number; width: number } {
  return { length: deckLength(dims.span) + 18, width: archSpringingZ(dims) * 2 + 20 }
}

// ---------------------------------------------------------------------------
// What the water should reflect
// ---------------------------------------------------------------------------

/** One light the water module can reflect. Structurally its `Reflector`. */
export type BridgeReflector = {
  x: number
  z: number
  y: number
  color: string
  intensity: number
}

/**
 * A handful of representative lights, in LOCAL bridge coordinates, for the
 * water to reflect.
 *
 * Not one per bulb: there are 350 of them, the water has 24 slots in total, and
 * a column per bulb would be 350 near-identical columns rather than the two
 * bright arcs and the line of cool soffit light a photograph of this bridge
 * actually puts on the channel. So the arch is sampled at six stations a rib
 * (where the bulbs are densest in screen terms — the haunches and the crown),
 * the soffit strips contribute three cool sources each, and the crown beacon
 * one. Fifteen, which leaves the walkway and the boats room in the 24.
 *
 * The caller transforms these into world space; nothing here knows where the
 * bridge is.
 */
export function bridgeReflectors(dims: BridgeDims): BridgeReflector[] {
  const out: BridgeReflector[] = []
  const point = new Vector3()

  // The lit ribs. Biased towards the haunches, which is where the arch meets
  // the water in the frame and where its reflection reads.
  for (const side of [1, -1] as const) {
    for (const t of [-0.82, -0.42, 0, 0.42, 0.82] as const) {
      archPoint(dims, t, side, point)
      out.push({
        x: point.x,
        z: point.z,
        y: point.y,
        color: LIGHT_WARM,
        // The crown is 20 m up and throws a long, weak column; the haunches sit
        // low and throw a short bright one. Weight accordingly.
        intensity: 0.55 + 0.45 * Math.abs(t),
      })
    }
  }

  // The cool soffit wash, a couple of metres over the water: the blue half of
  // "gold and blue reflections", and the one source here low enough to lay a
  // hard bright column rather than a long soft one.
  const length = deckLength(dims.span)
  for (const side of [1, -1] as const) {
    for (const u of [-0.3, 0, 0.3] as const) {
      out.push({
        x: u * length,
        z: side * (dims.deckWidth / 2 + 0.09),
        y: dims.deckHeight - DECK_THICKNESS * 0.75,
        color: LIGHT_COOL,
        intensity: 1.15,
      })
    }
  }

  out.push({
    x: 0,
    z: 0,
    y: dims.deckHeight + dims.archRise + 0.5,
    color: LIGHT_WARM,
    intensity: 0.8,
  })

  return out
}
