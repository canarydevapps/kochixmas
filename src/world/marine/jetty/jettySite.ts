/**
 * THE BOAT JETTY, as a contract.
 *
 * Everything about the pier that another module has to agree with lives here
 * and nowhere else: its footprint, the height you stand at, where a boat comes
 * alongside, where a visitor takes a pass. No three.js, no JSX, no React — so
 * it runs in plain Node and every number below can be checked by a script
 * instead of by looking at a screenshot.
 *
 * ---------------------------------------------------------------------------
 * THE CENTRELINE IS NOT OURS. It is `composition.JETTY` -- once the surveyed
 * 46 m deck, shortened to 25.5 m on the owner's word (2026-12-24) so the pier
 * ends inside aerial grid column L -- seated so its root meets the promenade's east
 * kerb. This file derives its own frame from that line and holds no world
 * coordinate of its own, so moving the line moves the pier, the berths, the
 * railings, the kiosk and the lamps together.
 *
 * ---------------------------------------------------------------------------
 * THE FRAME. (s, t) metres: `s` runs from the shore root towards the head,
 * `t` is metres to the LEFT of that direction. With the surveyed line running
 * east, left is NORTH, so +t is up-frame and -t is down-frame. Converting is
 * `fromJettyFrame`; nothing here does the trigonometry twice.
 *
 * ---------------------------------------------------------------------------
 * WHY THE DECK IS AT y = 0, which is the one decision worth arguing about.
 *
 * The survey says the deck stands 1.55 m above still water. In THIS scene the
 * promenade's walking surface is y = 0 and the water is 2.4 m below it
 * (`SEA_WALL_DROP`) — so a deck at the surveyed 1.55 m above water would sit
 * 0.85 m BELOW the promenade. That is a step down a player cannot take, an
 * 0.85 m drop at the one place the brief wants people to walk through, and it
 * would have had to be ramped away for no gain.
 *
 * So the deck CONTINUES the promenade's own level: y = 0, a zero step at the
 * shore join, 2.4 m of freeboard over the water — which is exactly the
 * freeboard the sea wall beside it already has. The surveyed 1.55 m is not
 * discarded, it is spent on the pontoon: the floating dock at the head sits
 * 0.85 m above water, which is a boarding height a passenger can actually use,
 * and the gangway down to it is the only slope on the structure.
 */

import { JETTY } from '../composition'
import { SEA_WALL_DROP } from '../walkway/paving'

/* ----------------------------------------------------------- the frame --- */

export type Vec2 = readonly [number, number]

function axisOf(line: readonly Vec2[]): {
  rootX: number
  rootZ: number
  ux: number
  uz: number
  length: number
} {
  const root = line[0]
  const head = line[line.length - 1]
  const dx = head[0] - root[0]
  const dz = head[1] - root[1]
  const length = Math.hypot(dx, dz)
  // A degenerate line would publish NaN into navigation, which would then put
  // the player's ground height at NaN and lose the avatar entirely. Fall back
  // to due east so the failure is a visibly misplaced pier, not a dead frame.
  if (!(length > 1)) return { rootX: root[0], rootZ: root[1], ux: 1, uz: 0, length: 1 }
  return { rootX: root[0], rootZ: root[1], ux: dx / length, uz: dz / length, length }
}

/** The surveyed centreline reduced to an origin, a direction and a length. */
export const JETTY_AXIS = axisOf(JETTY)

/** (s, t) for a world point. `s` along the deck from the root, `t` to its left. */
export function toJettyFrame(x: number, z: number): Vec2 {
  const dx = x - JETTY_AXIS.rootX
  const dz = z - JETTY_AXIS.rootZ
  // Left of forward with +y up is (uz, -ux) in this frame (+x east, +z south).
  return [dx * JETTY_AXIS.ux + dz * JETTY_AXIS.uz, dx * JETTY_AXIS.uz - dz * JETTY_AXIS.ux]
}

/** World metres for an (s, t) point. */
export function fromJettyFrame(s: number, t: number): Vec2 {
  return [
    JETTY_AXIS.rootX + s * JETTY_AXIS.ux + t * JETTY_AXIS.uz,
    JETTY_AXIS.rootZ + s * JETTY_AXIS.uz - t * JETTY_AXIS.ux,
  ]
}

/* ---------------------------------------------------------- the levels --- */

/**
 * The walking surface of deck, forecourt and head, world y.
 *
 * Flush with the promenade. See the header for why this is not the surveyed
 * 1.55 m, and do not change it without changing the gangway with it.
 */
export const DECK_Y = 0

/** Still water, world y. The scene mounts `Backwaters` at exactly this. */
export const WATER_Y = -SEA_WALL_DROP

/**
 * The floating pontoon's walking surface, world y.
 *
 * 0.85 m above still water: a working pontoon freeboard, and the height a
 * passenger steps across from rather than down onto. This is where the
 * surveyed 1.55 m deck height ends up — measured from the water, the pontoon
 * IS the surveyed deck; the promenade is simply higher than the survey's.
 */
export const PONTOON_Y = WATER_Y + 0.85

/** Deck above still water, metres. Reported by the verification script. */
export const DECK_FREEBOARD = DECK_Y - WATER_Y

/** Pontoon above still water, metres. */
export const PONTOON_FREEBOARD = PONTOON_Y - WATER_Y

/**
 * The largest vertical step anywhere a visitor walks, metres.
 *
 * The project has no step limit because, until now, nothing stepped: the
 * bridge deck stands 2.4 m up and reaches the ground down a 1 : 5 ramp rather
 * than a stair, and `playerNav` has no step-up logic at all — it reads a
 * height and puts the feet there. A step is therefore a teleport, and the only
 * honest limit is "a kerb you would not notice". Every join on this structure
 * measures 0.00 m against it; the constant exists so the check has a number to
 * fail against rather than an opinion.
 */
export const MAX_STEP = 0.18

/* -------------------------------------------------------- the platform --- */

/**
 * One rectangle of the structure, in (s, t), with the height rule that applies
 * over it. `fall` is null for a level platform; for the gangway it is the two
 * `t` values the slope runs between.
 */
export type JettyZone = {
  readonly id: 'forecourt' | 'deck' | 'head' | 'gangway' | 'pontoon'
  readonly s0: number
  readonly s1: number
  readonly t0: number
  readonly t1: number
  /** World y of the level surface, or of the HIGH end of a slope. */
  readonly y: number
  /** Sloped zones only: [t at `y`, t at `yLow`, yLow]. */
  readonly slope: readonly [number, number, number] | null
}

/** Half-width of the plain deck, metres. The survey's 6 m walkway. */
export const DECK_HALF_WIDTH = 3
/** Half-width of the forecourt and the head, metres. */
export const APRON_HALF_WIDTH = 6
/** Clear width of the gangway, metres. */
export const GANGWAY_WIDTH = 2.4
/** Width of the floating pontoon, metres. */
export const PONTOON_WIDTH = 3
/*
 * SHORTENED (2026-12-24). The owner found the 46 m pier too long a walk with
 * few people about, and asked for it to end inside aerial grid cell L10 rather
 * than run on into M10 (column L is x 60..80). The root stays on the kerb at
 * x = 52; the whole structure now ends at s = 25.5, x = 77.5 -- 77.58 counting
 * the end railing. What went: 14.5 m of the walkway (18 m -> a 3.5 m neck),
 * 6 m of the head (18 m -> 12 m) and 17 m of the pontoon (28 m -> 11 m).
 * The forecourt, kiosk, gate and queue are untouched.
 *
 * The cruise vessel never called here anyway (she cannot turn into the pocket
 * west of the pier -- see `composition.BOAT_LANES[4]`), so the pontoon is now
 * sized to the launches: one 9.6 m 8-seater with room to spare.
 */

/** Where the narrow neck ends and the head begins, metres from the root. */
export const HEAD_S0 = 13.5
/**
 * The seaward end of the head and of the pontoon, metres from the root: the
 * surveyed-line length itself, so nothing reaches past `composition.JETTY`.
 */
export const HEAD_S1 = JETTY_AXIS.length
/** Where the gangway leaves the head's down-frame edge, metres from the root. */
export const GANGWAY_S0 = HEAD_S0 + 2
/** The gangway's foot: the pontoon's up-frame edge, `t` metres. */
export const GANGWAY_FOOT_T = -14
/** Where the pontoon starts along the deck, metres from the root. */
export const PONTOON_S0 = 14.5
/** Where the pontoon ends: flush with the head's seaward end. */
export const PONTOON_S1 = HEAD_S1

/**
 * The structure, as five rectangles.
 *
 * Shaped to the brief rather than to the survey's rectangle: a FORECOURT at
 * the shore where the gate, the kiosk and the queue stand clear of people
 * walking out; a narrow DECK; a wide HEAD to wait on and watch the water from;
 * a GANGWAY down to a floating PONTOON where boats actually come alongside.
 *
 * Every `s` stays inside [0, length], so nothing reaches past the surveyed
 * centreline, and every `t` stays inside ±17 m, which is well inside the 44 m
 * across that OSM maps for the whole facility.
 */
export const JETTY_ZONES: readonly JettyZone[] = [
  { id: 'forecourt', s0: 0, s1: 10, t0: -APRON_HALF_WIDTH, t1: APRON_HALF_WIDTH, y: DECK_Y, slope: null },
  { id: 'deck', s0: 10, s1: HEAD_S0, t0: -DECK_HALF_WIDTH, t1: DECK_HALF_WIDTH, y: DECK_Y, slope: null },
  { id: 'head', s0: HEAD_S0, s1: HEAD_S1, t0: -APRON_HALF_WIDTH, t1: APRON_HALF_WIDTH, y: DECK_Y, slope: null },
  // The gangway hangs off the head's down-frame edge and drops to the pontoon
  // over 8 m, which is 1 : 5.16 — the same gradient family as the bridge's
  // approach ramps, so it reads as an approach and not as a hill.
  {
    id: 'gangway',
    s0: GANGWAY_S0,
    s1: GANGWAY_S0 + GANGWAY_WIDTH,
    t0: GANGWAY_FOOT_T,
    t1: -APRON_HALF_WIDTH,
    y: DECK_Y,
    slope: [-APRON_HALF_WIDTH, GANGWAY_FOOT_T, PONTOON_Y],
  },
  {
    id: 'pontoon',
    s0: PONTOON_S0,
    s1: PONTOON_S1,
    t0: GANGWAY_FOOT_T - PONTOON_WIDTH,
    t1: GANGWAY_FOOT_T,
    y: PONTOON_Y,
    slope: null,
  },
]

function insideZone(zone: JettyZone, s: number, t: number, pad: number): boolean {
  return s >= zone.s0 - pad && s <= zone.s1 + pad && t >= zone.t0 - pad && t <= zone.t1 + pad
}

/**
 * Walking height on the jetty, or `null` off it — the exact counterpart of
 * `bridgeHeightAt`, and for the same reason: this is the structure's whole
 * third dimension, and nothing else in navigation needs to know it exists.
 *
 * The zones are tested in order and they do not overlap except where they
 * MEET, where both answers agree by construction (the gangway's high end is
 * the head's level and its low end is the pontoon's), so a point on a seam
 * gets the same height whichever rectangle claims it.
 */
export function jettyHeightAt(x: number, z: number): number | null {
  const frame = toJettyFrame(x, z)
  const s = frame[0]
  const t = frame[1]
  for (const zone of JETTY_ZONES) {
    if (!insideZone(zone, s, t, 0)) continue
    if (!zone.slope) return zone.y
    const [tHigh, tLow, yLow] = zone.slope
    // Clamped, so the seam at each end cannot overshoot by a rounding error.
    const k = Math.min(1, Math.max(0, (t - tHigh) / (tLow - tHigh)))
    return zone.y + (yLow - zone.y) * k
  }
  return null
}

/** True anywhere on the structure, `pad` metres grown on every side. */
export function inJettyFootprint(x: number, z: number, pad = 0): boolean {
  const frame = toJettyFrame(x, z)
  for (const zone of JETTY_ZONES) {
    if (insideZone(zone, frame[0], frame[1], pad)) return true
  }
  return false
}

/**
 * The gate: the stretch of the promenade's sea wall that has to be OPEN for
 * the jetty to be reachable at all.
 *
 * `festivalSolids` draws a railing down the whole water edge of the promenade
 * and a wall along the whole shoreline. Both of them cross this jetty's root.
 * Left alone they would make the one structure in the scene whose purpose is
 * to be walked onto the one structure you bounce off — so both are gapped over
 * this span, and this is the authoritative width of that gap.
 *
 * It is the full forecourt width rather than the deck's 6 m: the forecourt
 * surface is at y = 0, the same as the promenade, so the whole 12 m is flush
 * standable ground and a narrower gate would only be a funnel to aim for.
 */
export const JETTY_GATE = {
  halfWidth: APRON_HALF_WIDTH,
  /** How far up-frame of the root the gate reaches; the forecourt's own depth. */
  depth: 10,
} as const

/**
 * The name painted on the gateway over that gate.
 *
 * Bilingual, as asked for. Malayalam first, which is how Kochi's own jetty
 * boards are painted and the same order `shops/shopfronts.ts` and
 * `stage/ledWall.ts` already use. A device with no Malayalam font falls back to
 * Latin and the English line still carries the name, so the board never goes
 * blank.
 *
 * MERGED IN from `marine/boatjetty`, the small bridge-foot landing this pier
 * replaced. The arch and the lit board were already here; the lettering was
 * the one thing only that module had, and it came across with the brief rather
 * than being invented twice.
 */
export const GATE_SIGN = {
  malayalam: 'ബോട്ട് ജെട്ടി',
  english: 'BOAT JETTY',
} as const

/** Both lines, in painting order. */
export const GATE_SIGN_LINES = [GATE_SIGN.malayalam, GATE_SIGN.english] as const

/**
 * Where the two boards hang, in (s, t), with the face they look at.
 *
 * TWO of them, one each way, because this gate is read from both sides: from
 * the promenade by somebody walking up to it, and from the water and the bridge
 * by somebody looking back at the shore. `facing` is +1 out towards the head
 * and -1 back at the promenade.
 *
 * `s` straddles the arch's own board box — `JettyPier` draws that at s = 0.6,
 * 0.14 m thick — so each quad sits 0.01 m proud of its own face and neither
 * z-fights with it.
 */
export const GATE_SIGN_BOARDS: readonly {
  readonly s: number
  readonly t: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly facing: 1 | -1
}[] = [
  { s: 0.68, t: 0, y: DECK_Y + 3.4 - 0.55, width: 7, height: 0.72, facing: 1 },
  { s: 0.52, t: 0, y: DECK_Y + 3.4 - 0.55, width: 7, height: 0.72, facing: -1 },
]

/* ----------------------------------------------------------- the berths --- */

/**
 * WHERE A BOAT COMES ALONGSIDE — the contract the boat fleet is built against.
 *
 * A berth is a straight quay FACE and the water beside it:
 *
 *   face       the two world end points of the quay line, in the order a boat
 *              lying alongside would read them bow-first;
 *   waterSide  unit world direction from that line INTO the water the hull
 *              occupies — the side the boat lies on, which is not always the
 *              side it arrives from;
 *   entry      a world point in open water, clear of the structure, from which
 *              the final approach is made. Published rather than derived
 *              because one of these three berths is inside a basin and the
 *              obvious "40 m straight off the face" would put a boat on the
 *              pontoon. See `pontoon-north`.
 *   edgeY      world y of the lip a passenger would cross;
 *   freeboard  the same, measured from still water.
 *
 * NOTHING HERE MODELS DEPTH. There is no bathymetry in this scene; the whole
 * basin is `OPEN_WATER` and is navigable everywhere. If the fleet wants a
 * dredged channel it has to invent one, and should say so where it does.
 */
export type Berth = {
  readonly id: 'pontoon-south' | 'pontoon-north' | 'head-north'
  readonly face: readonly [Vec2, Vec2]
  /** Usable length of the face, metres. */
  readonly length: number
  readonly waterSide: Vec2
  /** Unit world direction the BOW points when a boat lies here. */
  readonly bow: Vec2
  readonly entry: Vec2
  readonly edgeY: number
  readonly freeboard: number
  /** Largest beam that can lie here without fouling anything, metres. */
  readonly maxBeam: number
  /** Longest vessel the face takes without overhanging a pile, metres. */
  readonly maxLength: number
  /** Face to hull centreline when alongside: half the widest beam, plus fender. */
  readonly standOff: number
  /** Seconds a boat lies here — passengers off, passengers on, lines gone. */
  readonly dwell: number
  /** Can passengers cross here, or is it mooring only? */
  readonly boarding: boolean
  readonly note: string
}

function face(s0: number, t0: number, s1: number, t1: number): readonly [Vec2, Vec2] {
  return [fromJettyFrame(s0, t0), fromJettyFrame(s1, t1)]
}

/** Unit world direction for an (s, t) direction. */
function direction(ds: number, dt: number): Vec2 {
  const len = Math.hypot(ds, dt) || 1
  const a = fromJettyFrame(0, 0)
  const b = fromJettyFrame(ds / len, dt / len)
  return [b[0] - a[0], b[1] - a[1]]
}

/** Where the show-yacht face starts, metres from the root (see head-north). */
const YACHT_FACE_S0 = 6

export const BERTHS: readonly Berth[] = [
  {
    /*
     * The primary berth, and the only one with real sea room behind it: open
     * backwaters down-frame.
     *
     * 11 m of face since the pier was shortened: one launch at a time (the
     * 8-seater is 9.6 m), and the jetty loop queues the others astern. Its
     * midpoint, x = 72, is what `composition.BOAT_LANES[3]` is drawn against.
     * Bow seaward, so she lies ready to pull straight out.
     */
    id: 'pontoon-south',
    face: face(PONTOON_S0, GANGWAY_FOOT_T - PONTOON_WIDTH, PONTOON_S1, GANGWAY_FOOT_T - PONTOON_WIDTH),
    length: PONTOON_S1 - PONTOON_S0,
    waterSide: direction(0, -1),
    bow: direction(1, 0),
    entry: fromJettyFrame((PONTOON_S0 + PONTOON_S1) / 2, -47),
    edgeY: PONTOON_Y,
    freeboard: PONTOON_FREEBOARD,
    maxBeam: 8,
    maxLength: PONTOON_S1 - PONTOON_S0,
    standOff: 4.4,
    dwell: 26,
    boarding: true,
    note:
      'Primary. One launch at a time; the loop queues the rest astern. Floating ' +
      'pontoon: the lip holds 0.85 m over the water whatever the swell does, ' +
      'which is why this is the only berth where the step is right for a launch.',
  },
  {
    /*
     * The basin between the head and the pontoon: 8 m of water, closed at the
     * shore end, so a boat noses in bow-first and backs out. Launches only, and
     * that is a fact about an 8 m basin rather than a rule imposed on it.
     */
    id: 'pontoon-north',
    face: face(GANGWAY_S0 + GANGWAY_WIDTH, GANGWAY_FOOT_T, PONTOON_S1, GANGWAY_FOOT_T),
    length: PONTOON_S1 - (GANGWAY_S0 + GANGWAY_WIDTH),
    // The hull lies on the UP-FRAME side of this face, in the basin — the only
    // berth here where the boat is not on the seaward side of its own quay.
    waterSide: direction(0, 1),
    bow: direction(-1, 0),
    entry: fromJettyFrame(HEAD_S1 + 20, -10),
    edgeY: PONTOON_Y,
    freeboard: PONTOON_FREEBOARD,
    maxBeam: 3,
    maxLength: PONTOON_S1 - (GANGWAY_S0 + GANGWAY_WIDTH),
    standOff: 1.95,
    dwell: 18,
    boarding: true,
    note:
      'Inner basin, 8 m wide and closed at the shore end — enter from seaward, ' +
      'bow in. One 4- or 6-seater. No room to turn inside.',
  },
  {
    /*
     * Deliberately NOT a boarding berth, and deliberately still published so
     * that nobody has to guess. The head stands 2.4 m over the water and is
     * railed its whole length so a visitor cannot walk off it; against a
     * launch's 0.6 m gunwale that is a 1.8 m climb, which the fleet's own
     * `stepRefusal` would — correctly — refuse. A passenger transfer here
     * means punching a gap in that rail, and nothing has asked for one.
     */
    id: 'head-north',
    /*
     * The whole up-frame side at t = +6, forecourt AND head, since the pier was
     * shortened: the 12 m head alone is too short for the show yacht. Between
     * s 10 and 13.5 the walking edge steps in to the neck's t = +3, so over
     * that stretch the face is the line of the fenders, not of a deck edge;
     * the hull lies at t >= 6.45 all along it either way.
     */
    face: face(YACHT_FACE_S0, APRON_HALF_WIDTH, HEAD_S1, APRON_HALF_WIDTH),
    length: HEAD_S1 - YACHT_FACE_S0,
    waterSide: direction(0, 1),
    bow: direction(1, 0),
    /*
     * RE-PUBLISHED when the pier moved to the bridge end of the promenade.
     *
     * It used to be `fromJettyFrame(37, 46)` -- 46 m out on the same side as the
     * hull, which at the old seat was open backwaters. At this seat up-frame is
     * the CANAL: 46 m lands at z = -160.45, inside `CHANNEL` and 100 m east of
     * the bridge. An entry point in the navigation channel is not an entry
     * point, whatever the berth is for.
     *
     * 24 m instead, which is as far out as the water goes on this side: the
     * channel's south edge is z = -145 and this sits 6.55 m down-frame of it.
     * Still 18 m off the quay face and clear of the whole structure.
     */
    entry: fromJettyFrame((YACHT_FACE_S0 + HEAD_S1) / 2, 24),
    edgeY: DECK_Y,
    freeboard: DECK_FREEBOARD,
    maxBeam: 8,
    maxLength: HEAD_S1 - YACHT_FACE_S0,
    standOff: 4.4,
    dwell: 0,
    boarding: false,
    note:
      'Show berth: a yacht lies alongside here under the lamps. Bollards at 8 m, ' +
      'fenders at deck level, 2.4 m of freeboard. MOORING ONLY — the deck edge ' +
      'is railed continuously and no passenger crosses it.',
  },
]

/** Midpoint of a berth's face, where a single boat would lie centred. */
export function berthCentre(berth: Berth): Vec2 {
  return [
    (berth.face[0][0] + berth.face[1][0]) / 2,
    (berth.face[0][1] + berth.face[1][1]) / 2,
  ]
}

/**
 * Where a hull's centreline sits when it is lying against a berth: the face
 * offset into the water by half the beam plus a fender's thickness.
 *
 * Published so the fleet does not have to re-derive which way "out" is, and so
 * the two modules cannot disagree about which side of the pier is boarded.
 */
export function berthHullCentre(berth: Berth, beam: number, fender = 0.35): Vec2 {
  const mid = berthCentre(berth)
  const out = beam / 2 + fender
  return [mid[0] + berth.waterSide[0] * out, mid[1] + berth.waterSide[1] * out]
}

/* ------------------------------------------------------------- the pass --- */

/**
 * The ticket kiosk window — where the pass prompt triggers.
 *
 * In the forecourt's up-frame half, so the queue never stands in the lane
 * people walk out along, and 5.5 m off the promenade's kerb so that walking
 * PAST the jetty does not raise the prompt.
 */
export const TICKET_POINT = {
  at: fromJettyFrame(5.5, 2.6),
  /** Prompt radius, metres. Generous: a prompt you have to hunt for is a bug. */
  radius: 4.5,
  /** Where the visitor is facing when they use it, world yaw-ish direction. */
  facing: direction(0, 1),
} as const

/* ------------------------------------------------- furniture placements --- */

/**
 * Half-width of the boarding opening in the head's seaward end, where the
 * trip yachts lie across it (the flybridge's berth, `yacht/yachtSite`, hull
 * t -5.5 .. 9.5, her door station near t -3). The end is open over this
 * width; a metre of rail stays at each corner.
 */
export const HEAD_END_OPEN_HALF = 5

/**
 * Railings, as (s, t) runs.
 *
 * Every open edge with no berth on it is railed. `playerNav` has no fall:
 * walking off a deck is a hard stop against non-standable ground, so where an
 * edge IS a berth it is left open with an unseen stop at its lip instead
 * (`JETTY_OPEN_EDGES`). The gaps are the shore gate (no rail at s = 0 at
 * all), the gangway mouth in the head's down-frame edge, and -- since
 * 2026-12-25, owner: "a direct, easy, straight way" to the boat -- the head's
 * seaward end across the yacht berth, which you walk straight out to down the
 * pier's centre line.
 */
export const JETTY_RAILS: readonly (readonly [number, number, number, number])[] = [
  // Forecourt
  [0, APRON_HALF_WIDTH, 10, APRON_HALF_WIDTH],
  [0, -APRON_HALF_WIDTH, 10, -APRON_HALF_WIDTH],
  [10, DECK_HALF_WIDTH, 10, APRON_HALF_WIDTH],
  [10, -APRON_HALF_WIDTH, 10, -DECK_HALF_WIDTH],
  // Deck
  [10, DECK_HALF_WIDTH, HEAD_S0, DECK_HALF_WIDTH],
  [10, -DECK_HALF_WIDTH, HEAD_S0, -DECK_HALF_WIDTH],
  // Head
  [HEAD_S0, DECK_HALF_WIDTH, HEAD_S0, APRON_HALF_WIDTH],
  [HEAD_S0, -APRON_HALF_WIDTH, HEAD_S0, -DECK_HALF_WIDTH],
  [HEAD_S0, APRON_HALF_WIDTH, HEAD_S1, APRON_HALF_WIDTH],
  // The head's seaward end: only its two corners (the yacht berth is open).
  [HEAD_S1, -APRON_HALF_WIDTH, HEAD_S1, -HEAD_END_OPEN_HALF],
  [HEAD_S1, HEAD_END_OPEN_HALF, HEAD_S1, APRON_HALF_WIDTH],
  [HEAD_S0, -APRON_HALF_WIDTH, GANGWAY_S0, -APRON_HALF_WIDTH],
  [GANGWAY_S0 + GANGWAY_WIDTH, -APRON_HALF_WIDTH, HEAD_S1, -APRON_HALF_WIDTH],
  // Gangway, both sides, so there is no way off it but down
  [GANGWAY_S0, GANGWAY_FOOT_T, GANGWAY_S0, -APRON_HALF_WIDTH],
  [GANGWAY_S0 + GANGWAY_WIDTH, GANGWAY_FOOT_T, GANGWAY_S0 + GANGWAY_WIDTH, -APRON_HALF_WIDTH],
  // Pontoon: full perimeter less the gangway mouth
  [PONTOON_S0, GANGWAY_FOOT_T, GANGWAY_S0, GANGWAY_FOOT_T],
  [GANGWAY_S0 + GANGWAY_WIDTH, GANGWAY_FOOT_T, PONTOON_S1, GANGWAY_FOOT_T],
  [PONTOON_S0, GANGWAY_FOOT_T - PONTOON_WIDTH, PONTOON_S1, GANGWAY_FOOT_T - PONTOON_WIDTH],
  [PONTOON_S0, GANGWAY_FOOT_T - PONTOON_WIDTH, PONTOON_S0, GANGWAY_FOOT_T],
  [PONTOON_S1, GANGWAY_FOOT_T - PONTOON_WIDTH, PONTOON_S1, GANGWAY_FOOT_T],
]

/** The open berth edge as an unseen stop just past the head's end, (s, t) runs. */
export const JETTY_OPEN_EDGES: readonly (readonly [number, number, number, number])[] = [
  [HEAD_S1 + 0.05, -HEAD_END_OPEN_HALF, HEAD_S1 + 0.05, HEAD_END_OPEN_HALF],
]

/**
 * The boarding edge for the yachts' prompt, WORLD [ax, az, bx, bz]: across the
 * open end of the head, a little in from its lip.
 */
export const JETTY_BOARDING_EDGE: readonly [number, number, number, number] = (() => {
  const a = fromJettyFrame(HEAD_S1 - 0.4, -HEAD_END_OPEN_HALF)
  const b = fromJettyFrame(HEAD_S1 - 0.4, HEAD_END_OPEN_HALF)
  return [a[0], a[1], b[0], b[1]] as const
})()

/** Half-thickness of a railing, metres. Matches the bridge's. */
export const RAIL_RADIUS = 0.08
/** Height of a railing above its deck, metres. */
export const RAIL_HEIGHT = 1.05

/** The ticket kiosk, as an (s, t) footprint. The window faces down-frame. */
export const KIOSK = {
  s: 5.5,
  t: 4.6,
  /** Along s, metres. */
  length: 3,
  /** Along t, metres. */
  depth: 2.4,
  height: 2.6,
} as const

/**
 * The queue rail in front of the kiosk window, as (s, t) runs. EMPTY since
 * 2026-12-25: the 4 m rail at t = +1 stood a metre off the pier's centre
 * line, in the straight walk from the gate to the boats, and the owner asked
 * for every barrier on the way to a boat to go. The kiosk itself stands at
 * the forecourt's side.
 */
export const QUEUE_RAILS: readonly (readonly [number, number, number, number])[] = []

/**
 * Benches. The brief's "people can stand and watch the river and the boats" —
 * so they face OUT over the water, at ±5 m across the wide aprons, which
 * leaves 8 m of clear lane between them.
 */
export const JETTY_BENCHES: readonly { s: number; t: number; faceT: number }[] = [
  { s: 2.5, t: -4.6, faceT: -1 },
  { s: 7.5, t: -4.6, faceT: -1 },
  { s: HEAD_S0 + 3, t: 5, faceT: 1 },
  { s: HEAD_S1 - 3.5, t: 5, faceT: 1 },
  { s: GANGWAY_S0 + GANGWAY_WIDTH + 2.5, t: -5, faceT: -1 },
  // (A bench at s HEAD_S1 - 1.5, t -5 stood in the corner of the boarding
  // edge, beside the yachts' door station: taken out 2026-12-25.)
]

/**
 * Pile positions in WORLD metres, with the radius to keep clear of each.
 *
 * Exported for one reason: the fleet's lanes and this pier's legs are the two
 * things in the scene that occupy the same water, and nothing else in the
 * build would notice a pile standing in a boat lane. The verification script
 * asserts the separation against `BOAT_LANES`.
 */
export const JETTY_PILES: readonly { x: number; z: number; r: number }[] = (() => {
  const out: { x: number; z: number; r: number }[] = []
  const push = (s: number, t: number, r: number) => {
    const p = fromJettyFrame(s, t)
    out.push({ x: p[0], z: p[1], r })
  }
  // Bents under the aprons: three legs, since a 12 m slab on two is a bridge.
  for (let s = 1; s <= 9; s += 4) {
    for (const t of [-5.5, 0, 5.5]) push(s, t, 0.21)
  }
  for (let s = HEAD_S0 + 1; s <= HEAD_S1 - 0.5; s += 3.5) {
    for (const t of [-5.5, 0, 5.5]) push(s, t, 0.21)
  }
  // One bent under the short neck, two legs.
  for (const t of [-2.55, 2.55]) push((10 + HEAD_S0) / 2, t, 0.19)
  // The pontoon FLOATS. Its only fixed structure is the guide piles it rides
  // up and down against, which is why the berth freeboard is constant.
  for (const s of [PONTOON_S0 + 0.6, (PONTOON_S0 + PONTOON_S1) / 2, PONTOON_S1 - 0.6]) {
    push(s, GANGWAY_FOOT_T - PONTOON_WIDTH / 2, 0.24)
  }
  return out
})()

/**
 * Lamp heads in WORLD metres with their height above the local deck.
 *
 * The client's most repeated note on this whole project is that it reads as
 * black after dark, so this is deliberately over-lit: both edges of every
 * walking surface, 4.5 m apart, plus the kiosk sign and low lights down the
 * pontoon. Thirty-four warm sources on one Points system cost one draw call.
 *
 * EVERY EDGE LAMP SITS EXACTLY ON ITS RAILING LINE, which is a navigation
 * decision and not a styling one: a lamp post standing half a metre inboard of
 * a rail is a bollard in the walking lane that the player's shoulder catches
 * on, and it would have to be published as its own solid. Mounted on the rail
 * it is already inside the railing capsule and adds nothing to the solid world.
 */
export const JETTY_LAMPS: readonly { x: number; z: number; y: number; warm: boolean }[] =
  (() => {
    const out: { x: number; z: number; y: number; warm: boolean }[] = []
    const post = (s: number, t: number, deckY: number, height: number, warm: boolean) => {
      const p = fromJettyFrame(s, t)
      out.push({ x: p[0], z: p[1], y: deckY + height, warm })
    }
    for (let s = 1.5; s <= 9.5; s += 4) {
      post(s, APRON_HALF_WIDTH, DECK_Y, 3.2, true)
      post(s, -APRON_HALF_WIDTH, DECK_Y, 3.2, false)
    }
    post((10 + HEAD_S0) / 2, DECK_HALF_WIDTH, DECK_Y, 3.2, true)
    post((10 + HEAD_S0) / 2, -DECK_HALF_WIDTH, DECK_Y, 3.2, false)
    for (let s = HEAD_S0 + 1; s <= HEAD_S1 - 0.5; s += 3.5) {
      post(s, APRON_HALF_WIDTH, DECK_Y, 3.2, true)
      post(s, -APRON_HALF_WIDTH, DECK_Y, 3.2, false)
    }
    // Pontoon: knee-high, so the light lands on the water and the boats.
    for (let s = PONTOON_S0 + 1; s <= PONTOON_S1 - 0.5; s += 3) {
      post(s, GANGWAY_FOOT_T - PONTOON_WIDTH, PONTOON_Y, 0.9, true)
    }
    // The lit sign over the gate, and the kiosk window.
    post(0.6, 0, DECK_Y, 3.1, true)
    post(KIOSK.s, KIOSK.t - KIOSK.depth / 2 - 0.2, DECK_Y, 2.2, true)
    return out
  })()

/** Mooring bollards in WORLD metres, 6 m apart down the two boarding faces. */
export const JETTY_BOLLARDS: readonly { x: number; z: number; y: number }[] = (() => {
  const out: { x: number; z: number; y: number }[] = []
  for (const s of [PONTOON_S0 + 1.5, PONTOON_S1 - 1.5]) {
    const p = fromJettyFrame(s, GANGWAY_FOOT_T - PONTOON_WIDTH + 0.45)
    out.push({ x: p[0], z: p[1], y: PONTOON_Y })
  }
  // The show yacht's lines: one aft on the forecourt (clear of the kiosk,
  // which ends at s = 7), one amidships, one at the head's far corner.
  for (const s of [8.5, HEAD_S0 + 6, HEAD_S1 - 1]) {
    const p = fromJettyFrame(s, APRON_HALF_WIDTH - 0.6)
    out.push({ x: p[0], z: p[1], y: DECK_Y })
  }
  return out
})()
