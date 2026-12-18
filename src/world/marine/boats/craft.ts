/**
 * THE FLEET SPECIFICATION — what each kind of craft on this water IS.
 *
 * Pure numbers and pure arithmetic. No three.js, no React, no clock, so the
 * whole table can be loaded in plain Node and checked against the bridge, the
 * water polygons and the jetty before anything is drawn. That is not a nicety
 * on this project: the clearance under the Rainbow Bridge is measured in
 * centimetres and has twice been spent by a change that "only looked better".
 *
 * ---------------------------------------------------------------------------
 * WHY THESE ARE TOURIST CRAFT AND NOT FISHING BOATS
 *
 * The client's brief is explicit and has been repeated: yachts and tour boats,
 * not fishing boats. So there are no nets, no outboard wells, no gurry — these
 * are varnished, canopied, bulb-strung launches with upholstered thwarts and a
 * boarding gate, the kind the Marine Drive tourist associations run on a
 * festival evening, plus one double-deck cruise vessel working the open water.
 *
 * ---------------------------------------------------------------------------
 * THREE PASSENGER CLASSES, SIZED TO THEIR CAPACITY
 *
 * The brief asks for 4, 6 and 8 seaters, and a capacity is not a label: four
 * fares need two thwarts and eight need four, and a hull has to be long enough
 * to carry them with the boatman abaft and a locker forward. So length is
 * DERIVED from the seating rather than chosen — see `LAUNCHES` — and the
 * canopy, the roof and the bulb strings follow the hull.
 *
 * ---------------------------------------------------------------------------
 * AIR DRAFT IS THE HARD CONSTRAINT
 *
 * Every craft routed through the channel passes under the Rainbow Bridge. The
 * bridge publishes its own headroom (`navigationClearance()`); the figure this
 * fleet was sized against is the conservative 1.97 m, which is the clearance
 * to the LOWEST LIGHTING STRIP and not to the deck soffit. `airDraftOf` is the
 * number to check, it is worst case (swell + the trim it induces + the heel of
 * a hard turn, all at once), and `verify-fleet.mjs` asserts it per class.
 *
 * The CRUISE vessel does not fit and is not meant to: at 6.1 m of air draft it
 * is four metres too tall, so it is barred from any restricted lane by
 * `fitsUnder` rather than by a comment asking nicely.
 */

/** Which side of a hull lies against a deck when it comes alongside. */
export type Side = 'port' | 'starboard'

/**
 * One kind of craft. Everything the sim, the model builder and the verifier
 * need to agree on about a hull lives here and nowhere else.
 *
 * LOCAL AXES, shared with boatModel.ts: +z forward (the bow), +x to PORT,
 * y up with y = 0 at the WATERLINE, z = 0 amidships.
 */
export type CraftClass = {
  /** Stable id. Used as an audio emitter key prefix and in reports. */
  readonly id: string
  /** What to call it in a log line a human reads. */
  readonly label: string
  /** Fare-paying seats. The boatman is extra and is never counted here. */
  readonly seats: number
  /** Bow to transom, metres. */
  readonly length: number
  /** Widest point, metres. */
  readonly beam: number
  /** Gunwale above the waterline amidships, metres. */
  readonly freeboard: number
  /** Underside of the canopy/awning above the waterline, metres. */
  readonly canopy: number
  /** Canopy roof fore-and-aft, metres. */
  readonly roofLength: number
  /** Canopy roof half-width, metres. */
  readonly roofHalfWidth: number
  /** Build-up above the canopy underside: liner plus slab, metres. */
  readonly roofThickness: number
  /** Comfortable cruise band, m/s. */
  readonly cruiseLow: number
  readonly cruiseHigh: number
  /** Hard ceiling. Nothing should ever reach it; the verifier asserts that. */
  readonly maxSpeed: number
  /** Throttle up, m/s^2. Displacement hulls, not speedboats. */
  readonly accel: number
  /** Chopping the throttle and going astern, m/s^2. */
  readonly brake: number
  /** Hard over at cruise, rad/s. */
  readonly maxYawRate: number
  /**
   * May this class be routed through a restricted (low-headroom) lane at all?
   *
   * Redundant with `airDraftOf` on today's numbers and deliberately kept: a
   * 26 m vessel in a 26 m channel is wrong even if you could lower its mast,
   * because it cannot turn, cannot pass another craft and cannot be stopped in
   * the room available.
   */
  readonly channelCapable: boolean
  /** Why this entry is shaped the way it is. */
  readonly note: string
}

/** Roof build-up, metres: a 3 cm warm liner under a 7 cm slab. */
const ROOF_THICKNESS = 0.105

/**
 * Canopy underside above the waterline, metres, SHARED BY ALL THREE LAUNCHES.
 *
 * 1.47 and not 1.50, and not a style choice. A seated fare's head reaches
 * 1.353 m above the waterline (`SEATED_HEAD`), so this leaves 11.7 cm of
 * headroom and a tall passenger already ducks — there is nothing left to give.
 * It is shared rather than scaled with the hull because the thing it is sized
 * against, the bridge soffit, does not scale with the hull either: a taller
 * canopy on the 8-seater would buy nothing you can see and spend the margin
 * that keeps the roof off the concrete.
 */
const LAUNCH_CANOPY = 1.47

/**
 * The three passenger launches.
 *
 * Length is derived, not picked. Two fares sit abreast on a thwart, thwarts
 * are pitched 1.7 m apart (knee room, and what a 2+2 bench actually needs),
 * and the hull carries 2.2 m of foredeck and locker forward of the first
 * thwart plus 2.3 m of boatman, engine box and boarding platform aft of the
 * last. So length = 1.7 * (rows - 1) + 4.5, rounded to the 10 cm a boatyard
 * would work to: 4 seats -> 6.2 m, 6 -> 7.9 m, 8 -> 9.6 m.
 *
 * Beam, freeboard and the canopy follow from the length the way a hull form
 * does — beam is about 0.30 of length on a launch of this type.
 */
function launch(
  seats: number,
  length: number,
  beam: number,
  freeboard: number,
  speed: readonly [number, number, number],
  turn: readonly [number, number, number],
  note: string,
): CraftClass {
  return {
    id: `launch${seats}`,
    label: `${seats}-seat tour launch`,
    seats,
    length,
    beam,
    freeboard,
    canopy: LAUNCH_CANOPY,
    // The roof oversails the seating but stops short of the stem and the
    // transom, so there is dry deck to step onto at both ends.
    roofLength: length - 2.2,
    roofHalfWidth: beam / 2 - 0.09,
    roofThickness: ROOF_THICKNESS,
    cruiseLow: speed[0],
    cruiseHigh: speed[1],
    maxSpeed: speed[2],
    accel: turn[0],
    brake: turn[1],
    maxYawRate: turn[2],
    channelCapable: true,
    note,
  }
}

/** 4 fares: the nippy little one, two thwarts, quickest on the helm. */
export const LAUNCH_4 = launch(
  4,
  6.2,
  2.1,
  0.56,
  [2.3, 3.1, 3.5],
  [0.6, 1.9, 0.32],
  'Two thwarts, 2+2. Shortest hull, so the quickest to answer the helm and the ' +
    'fastest of the three — a small launch planes nothing but it does turn.',
)

/**
 * 6 fares: the reference craft, and the one every tuning constant in the
 * movement model was measured against. Changing THIS hull's numbers re-opens
 * the deadlock work; adding a class alongside it does not.
 */
export const LAUNCH_6 = launch(
  6,
  7.9,
  2.5,
  0.62,
  [2.2, 3.0, 3.4],
  [0.55, 1.8, 0.28],
  'Three thwarts, 2+2+2. The reference craft: the gap controller, the give-way ' +
    'rule and the lane widths were all measured on this hull.',
)

/** 8 fares: the big party launch, slower and statelier, widest canopy. */
export const LAUNCH_8 = launch(
  8,
  9.6,
  2.9,
  0.68,
  [2.1, 2.8, 3.2],
  [0.5, 1.7, 0.24],
  'Four thwarts, 2+2+2+2. The one that carries the sound system, so it also ' +
    'carries the loudest music emitter and the longest bulb string.',
)

/**
 * THE CRUISE VESSEL. One of her, and she is the centrepiece of the water.
 *
 * A Vembanad-style double-deck backwater cruiser: enclosed saloon on the main
 * deck with a continuous window band, an open sun deck above it under an
 * awning, a funnel, mast-head and side lights, and festival strings fore and
 * aft. Forty-eight covers, which is what a 26 m hull of this type licenses.
 *
 * SHE CANNOT PASS UNDER THE BRIDGE AND MUST NOT BE ROUTED THROUGH THE CHANNEL.
 * Air draft 6.09 m against 1.97 m of headroom — she is four metres too tall,
 * which is not a margin problem but a different vessel entirely. `fitsUnder`
 * and `channelCapable` both say so, the fleet builder refuses to place her on
 * a restricted lane, and `verify-fleet.mjs` asserts over twenty simulated
 * minutes that she never enters the channel polygon.
 *
 * She also needs sea room the launches do not: at 0.09 rad/s and 3 m/s her
 * turning circle is 33 m, so a lane whose hairpin is 13 m across is a shape
 * she physically cannot hold. See `minTurnRadius`.
 */
export const CRUISE: CraftClass = {
  id: 'cruise',
  label: 'double-deck cruise vessel',
  seats: 48,
  length: 26,
  beam: 7.2,
  freeboard: 1.35,
  // Underside of the sun-deck awning: main deck head 2.35, saloon roof at
  // 3.9, sun-deck sole 4.0, 1.6 m of standing room, awning at 5.6.
  canopy: 5.6,
  roofLength: 18,
  roofHalfWidth: 3.3,
  roofThickness: ROOF_THICKNESS,
  cruiseLow: 2.6,
  cruiseHigh: 3.4,
  maxSpeed: 4,
  // Heavy, twin screw, slow to gather way and slower to lose it.
  accel: 0.3,
  brake: 0.9,
  maxYawRate: 0.09,
  channelCapable: false,
  note:
    '26 m, 48 covers, two decks and a sun deck. 6.09 m of air draft: barred ' +
    'from the channel by fitsUnder(), not by convention.',
}

/** The three passenger launches, smallest first. */
export const LAUNCHES: readonly CraftClass[] = [LAUNCH_4, LAUNCH_6, LAUNCH_8]

/** Everything that floats here. */
export const CRAFT_CLASSES: readonly CraftClass[] = [...LAUNCHES, CRUISE]

/** Look a class up by id; `undefined` rather than a silent substitute. */
export function craftById(id: string): CraftClass | undefined {
  return CRAFT_CLASSES.find((craft) => craft.id === id)
}

/* ------------------------------------------------------------------ *
 * Derived numbers — one definition, used by the sim, the model and the test
 * ------------------------------------------------------------------ */

/** Top of a thwart above the waterline, metres. Same on every launch. */
export const SEAT_HEIGHT = 0.4

/**
 * Top of a seated passenger's head above the waterline, metres. The figure
 * the canopy height is set against, so it lives next to it.
 */
export const SEATED_HEAD = SEAT_HEIGHT + 0.953

/** Highest point of a craft above its own waterline, dead level, metres. */
export function roofTop(craft: CraftClass): number {
  return craft.canopy + craft.roofThickness
}

/**
 * WORST-CASE height of the highest point above STILL water, metres: the swell,
 * the trim it induces and the heel of a hard turn, all added at once.
 *
 * This is the number that has to clear the bridge. The defaults match the
 * water module's own bounds — `MAX_WAVE_HEIGHT` 0.202 m and `MAX_WAVE_SLOPE`
 * 0.0602 rad/m — and are passed rather than imported so this file stays free
 * of cross-module coupling. Pass the real ones if they ever move.
 *
 * The damping factors (0.55 on pitch, 0.45 on roll, 0.6 on the turn heel) are
 * NOT free parameters: they are the same ones `stepFleet` applies when it sits
 * a hull on the swell. If one changes, both change, or this stops being a
 * bound on anything.
 */
export function airDraftOf(
  craft: CraftClass,
  waveHeight = 0.202,
  waveSlope = 0.0602,
): number {
  // Trim comes from the height difference across the hull, bounded either by
  // twice the wave amplitude or by the slope over that baseline, whichever
  // binds first. A long hull bridges short chop; a short one follows it.
  const alongRise = Math.min(2 * waveHeight, waveSlope * craft.length)
  const acrossRise = Math.min(2 * waveHeight, waveSlope * craft.beam)
  const pitch = Math.atan2(alongRise, craft.length) * 0.55
  const heel = craft.maxYawRate * 0.1 * 0.6
  const roll = Math.atan2(acrossRise, craft.beam) * 0.45 + heel
  const lift =
    (craft.roofLength / 2) * Math.sin(Math.abs(pitch)) +
    craft.roofHalfWidth * Math.sin(Math.abs(roll))
  return roofTop(craft) + lift + waveHeight
}

/**
 * Does this craft fit under `clearance` metres of headroom, with `margin` to
 * spare? Default margin is 2 cm — paint, tolerance, and the fact that a real
 * soffit is never dead flat, which is the same allowance the bridge makes.
 */
export function fitsUnder(craft: CraftClass, clearance: number, margin = 0.02): boolean {
  if (!craft.channelCapable) return false
  return airDraftOf(craft) + margin <= clearance
}

/**
 * Tightest arc this craft can actually hold, metres: speed over yaw rate at
 * the slowest it will creep round a turn rather than losing steerage.
 *
 * A lane's hairpin is an arc of its own half-width, so a craft whose turning
 * circle exceeds that half-width is being asked to follow a shape it cannot
 * follow. The launches turn inside 2 m and will hold anything; the cruise
 * vessel needs 5 m to creep round and 33 m at cruise, which is why she gets a
 * lane of her own instead of a share of one.
 */
export function minTurnRadius(craft: CraftClass, speed = 0.45): number {
  return speed / craft.maxYawRate
}

/**
 * Gap a boatman holds behind the craft ahead on his own leg, metres.
 *
 * 1.9 hull lengths. On the reference 7.9 m launch that is 15 m, which is the
 * figure the gap controller was tuned on; a cruise vessel holds 49 m, which is
 * what a 26 m ship astern of anything actually keeps.
 */
export function followGapOf(craft: CraftClass): number {
  return craft.length * 1.9
}

/** Range at which a craft starts giving way to one on another lane, metres. */
export function giveWayRangeOf(craft: CraftClass): number {
  return craft.length * 3.25
}

/**
 * Closest approach between CENTRES that still counts as a clean pass, metres.
 *
 * 2.6 beams on a pair of reference launches (6.5 m), so two hulls pass with
 * the better part of four metres of water between their gunwales. Written
 * against the pair rather than against one craft because a launch passing the
 * cruise vessel needs the cruise vessel's beam in the sum, and an earlier
 * single-figure version is exactly how a verifier run found a 0.68 m pass.
 */
export function safePass(a: CraftClass, b: CraftClass): number {
  return (a.beam + b.beam) * 1.3
}

/**
 * Range inside which two craft are in each other's water whatever the rules
 * say, metres between centres: the sum of their half-lengths, plus a tenth.
 */
export function closeQuarters(a: CraftClass, b: CraftClass): number {
  return (a.length + b.length) * 0.525
}

/* ------------------------------------------------------------------ *
 * Back-compatible view of the reference craft
 * ------------------------------------------------------------------ */

/**
 * The reference launch, in the shape the movement model and the renderer used
 * before there were classes. Kept because a surprising amount of tuning is
 * expressed against "the boat" — wake width, lantern streaks, the diagnostics
 * — and because a single number is the right thing for anything that is about
 * the FLEET rather than about one hull.
 */
export const BOAT = {
  length: LAUNCH_6.length,
  beam: LAUNCH_6.beam,
  freeboard: LAUNCH_6.freeboard,
  canopy: LAUNCH_6.canopy,
  seats: LAUNCH_6.seats,
  cruiseLow: LAUNCH_6.cruiseLow,
  cruiseHigh: LAUNCH_6.cruiseHigh,
  maxSpeed: LAUNCH_6.maxSpeed,
  accel: LAUNCH_6.accel,
  brake: LAUNCH_6.brake,
  maxYawRate: LAUNCH_6.maxYawRate,
  followGap: followGapOf(LAUNCH_6),
  giveWay: giveWayRangeOf(LAUNCH_6),
} as const

/** The tallest craft in the fleet, for a one-line budget report. */
export const MAX_AIR_DRAFT = Math.max(...CRAFT_CLASSES.map((c) => airDraftOf(c)))

/** The tallest craft that is allowed through a channel. */
export const CHANNEL_AIR_DRAFT = Math.max(
  ...CRAFT_CLASSES.filter((c) => c.channelCapable).map((c) => airDraftOf(c)),
)
