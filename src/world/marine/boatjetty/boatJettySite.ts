/**
 * THE BRIDGE-FOOT BOAT JETTY, as a contract.
 *
 * A SECOND, SMALL jetty, asked for by the client in these words:
 *
 *   "Location: on Land 1, on the canal bank right beside the bridge foot, on
 *    the side facing the walkway. Its gate should be visible from both the
 *    walkway and the bridge. [...] a ramp or a few steps down to a wooden or
 *    concrete platform about 3 m wide and 12-15 m long, running along the bank
 *    so it does not block the canal under the bridge."
 *
 * It is NOT the 46 m pier in `marine/jetty`, which is 160 m down the promenade
 * and which the client listed under do-not-touch. Nothing in this directory
 * imports anything from that one except its geometry kit, and nothing in that
 * one knows this exists.
 *
 * Pure data and pure arithmetic: no three.js, no JSX, no React, no clock — so
 * every number below can be checked in plain Node by `tests/unit/boatJetty.test.ts`
 * instead of by looking at a screenshot.
 *
 * ---------------------------------------------------------------------------
 * WHERE IT IS, AND WHY IT IS NOT ON THE CHANNEL'S SOUTH BANK
 *
 * The literal reading of the brief — a platform on the channel's own south
 * bank, east of the bridge — was measured and rejected, and the measurement is
 * worth recording because it is the first thing anybody will want to change:
 *
 *   * That bank is 6.1 m wide. `CHANNEL`'s south edge is z = -145 and the
 *     backwaters' west edge crosses z = -145 at x = 54.0, with the bridge's own
 *     handrail line at x = 47.9. `marine/overlook` already fills all 6.1 m of
 *     it with the south-east apron (x 47.90..53.20), its flank parapet at
 *     x = 52.95 and eight bollards. There is no room for a gate, a ticket hut
 *     and a queue lane, and the overlook is bridgehead furniture the client
 *     also listed under do-not-touch.
 *   * A platform projecting into the channel from that bank puts moored hulls
 *     inside boat lane 0. The lane runs the channel centreline at z = -158 with
 *     `LANE_HALF_WIDTH[0]` = 9 m, so its corridor reaches z = -149. A 3 m
 *     platform hugging the bank reaches z = -148 and a launch lying on its
 *     outer face reaches z = -151.3 — 2.3 m inside a corridor that fourteen
 *     boats drive down.
 *
 * So the jetty sits on the WATERFRONT BANK immediately at the bridge foot
 * instead: its gate is an opening in the promenade's sea-wall railing whose
 * north edge IS the bridge's south approach foot, and its platform runs south
 * along that bank, entirely outside `CHANNEL`. The span under the bridge is
 * untouched — `boatJettyChannelClearance()` measures it — the gate is in plain
 * view from the promenade and from the bridge deck above it, and the moored
 * boats lie in open backwaters 17 m clear of the nearest lane corridor.
 *
 * ---------------------------------------------------------------------------
 * THE FRAME. (a, b) metres, origin at the promenade's EAST KERB where the
 * promenade meets the bridge's south approach apron:
 *
 *   a   metres SOUTH along the kerb, away from the bridge. a = 0 is the
 *       bridgehead; the gate, the court and everything else runs to +a.
 *   b   metres EAST of the kerb, into the water. b = 0 is the sea wall.
 *
 * NOTHING HERE IS A TYPED-IN COORDINATE. The origin is `composition.WALKWAY`'s
 * last point plus half the promenade's width on its water side, and that last
 * point is — by `composition.ts`'s own construction and by the assertion in
 * the test — the bridge's south apron foot. Move the bridge or re-cut the
 * promenade and this whole structure follows.
 */

import { BRIDGE, WALKWAY } from '../composition'
import { SEA_WALL_DROP } from '../walkway/paving'
import {
  APPROACH_LENGTH,
  DECK_THICKNESS,
  DEFAULT_DECK_HEIGHT,
  DEFAULT_SPAN,
  SOFFIT_MARGIN,
  deckLength,
} from '../bridge/bridgeGeometry'
import { LAUNCH_4, LAUNCH_6, airDraftOf, type CraftClass } from '../boats/craft'

export type Vec2 = readonly [number, number]

/* ------------------------------------------------------------- frame --- */

/**
 * Full paved width of the promenade, metres.
 *
 * The same literal `Walkway.tsx` defaults to and `navigation/festivalSolids`
 * builds its ribbon with. There is no exported constant to import — if one is
 * ever added, this is the third reader that wants it.
 */
export const WALKWAY_WIDTH = 12

/** The bridge's south approach foot, world z. Derived, never typed in. */
export const BRIDGE_FOOT_Z =
  // `BRIDGE[1]` is the deck centre; the plate reaches half a deck length each
  // way and the apron another `APPROACH_LENGTH` past that. The sign is +z
  // because the south foot is down-frame of the centre.
  BRIDGE[1] + deckLength(DEFAULT_SPAN) / 2 + APPROACH_LENGTH

const ORIGIN: Vec2 = (() => {
  const tail = WALKWAY[WALKWAY.length - 1]
  const prev = WALKWAY[WALKWAY.length - 2]
  const dx = tail[0] - prev[0]
  const dz = tail[1] - prev[1]
  const len = Math.hypot(dx, dz) || 1
  // The ribbon builder's `right` hand with +y up and +z south is (-dz, dx);
  // the promenade is mounted `waterSide="right"`, so that is the sea wall.
  const rightX = -dz / len
  const rightZ = dx / len
  return [tail[0] + (rightX * WALKWAY_WIDTH) / 2, tail[1] + (rightZ * WALKWAY_WIDTH) / 2]
})()

/**
 * The structure's axes in world metres: `a` runs south along the kerb, `b`
 * east into the water. Derived from the promenade's last segment, so the two
 * cannot be rotated apart.
 */
export const BOAT_JETTY_AXIS = (() => {
  const tail = WALKWAY[WALKWAY.length - 1]
  const prev = WALKWAY[WALKWAY.length - 2]
  const dx = tail[0] - prev[0]
  const dz = tail[1] - prev[1]
  const len = Math.hypot(dx, dz) || 1
  // Travel is towards the bridge, so "south along the kerb" is its reverse.
  const ax = -dx / len
  const az = -dz / len
  return {
    rootX: ORIGIN[0],
    rootZ: ORIGIN[1],
    /** Unit world direction of +a. */
    ax,
    az,
    /**
     * Unit world direction of +b: the RIGHT HAND OF TRAVEL along the
     * promenade, which is the side `Scene.tsx` mounts the walkway's water on.
     * Travel is `-a`, and the right hand of (tx, tz) with +y up and +z south is
     * (-tz, tx), so in terms of `a` that is (az, -ax). Getting this backwards
     * builds the whole jetty inland, which is exactly what the first draft did.
     */
    bx: az,
    bz: -ax,
  } as const
})()

/** World metres for an (a, b) point. */
export function fromBoatJettyFrame(a: number, b: number): Vec2 {
  return [
    BOAT_JETTY_AXIS.rootX + a * BOAT_JETTY_AXIS.ax + b * BOAT_JETTY_AXIS.bx,
    BOAT_JETTY_AXIS.rootZ + a * BOAT_JETTY_AXIS.az + b * BOAT_JETTY_AXIS.bz,
  ]
}

/** (a, b) for a world point. The exact inverse of `fromBoatJettyFrame`. */
export function toBoatJettyFrame(x: number, z: number): Vec2 {
  const dx = x - BOAT_JETTY_AXIS.rootX
  const dz = z - BOAT_JETTY_AXIS.rootZ
  return [
    dx * BOAT_JETTY_AXIS.ax + dz * BOAT_JETTY_AXIS.az,
    dx * BOAT_JETTY_AXIS.bx + dz * BOAT_JETTY_AXIS.bz,
  ]
}

/**
 * Yaw that lays a box's local +z along +a and its local +x along +b.
 *
 * `rotation-y` by t sends local +z to world (sin t, cos t), so t is the
 * atan2 of the +a direction; local +x then lands on (cos t, -sin t), which is
 * (az, -ax) — the +b direction, by construction. One rotation for the whole
 * structure, so no part of it can be laid out on a different convention.
 */
export const BOAT_JETTY_YAW = Math.atan2(BOAT_JETTY_AXIS.ax, BOAT_JETTY_AXIS.az)

/* ------------------------------------------------------------ levels --- */

/** Still water, world y. The scene mounts `Backwaters` at exactly this. */
export const WATER_Y = -SEA_WALL_DROP

/** The gate court: flush with the promenade, so the gate is a zero step. */
export const COURT_Y = 0

/**
 * The largest vertical step anywhere a visitor walks, metres.
 *
 * The same figure `marine/jetty` uses and for the same reason: `playerNav`
 * reads a height and puts the feet there, and `avatar/physics/gravity` falls
 * to whatever that height is, so a step is either a kerb you would not notice
 * or a teleport. Every join on this structure is measured against it.
 */
export const MAX_STEP = 0.18

/**
 * Timber coaming: how far the moored ferry's walking sole sits below the top
 * of her gunwale, metres. A flush-decked passenger launch, which is what the
 * Marine Drive associations run — not an open boat with a sole at the keel,
 * which nobody could step down into.
 */
export const COAMING = 0.05

/** The launch a passenger actually boards from the platform. */
export const FERRY_CLASS: CraftClass = LAUNCH_6
/** The two boats lying on their lines, not boarded. */
export const MOORED_CLASS: CraftClass = LAUNCH_4

/** Walking sole of the moored ferry, world y. */
export const FERRY_DECK_Y = WATER_Y + FERRY_CLASS.freeboard - COAMING

/**
 * The step down from the platform lip to the ferry's sole, metres.
 *
 * DELIBERATELY the thing the platform height is derived FROM rather than a
 * consequence of it. The platform is the only surface here whose level is
 * free: the promenade fixes the court, the water fixes the boat. Choosing the
 * platform to make the BOARDING STEP right is the only ordering that cannot
 * end in a 1.4 m drop onto a boat deck, which is what picking a round
 * freeboard first produces.
 */
export const BOARDING_STEP = 0.12

/** The landing platform's walking surface, world y. */
export const PLATFORM_Y = FERRY_DECK_Y + BOARDING_STEP

/** Platform above still water, metres. Reported, not chosen. */
export const PLATFORM_FREEBOARD = PLATFORM_Y - WATER_Y

/**
 * WORLD y of the lowest structure over the channel, and the headroom under it.
 *
 * Recomputed here from the bridge module's own constants rather than read off
 * `navigationClearance()`, because what this jetty has to state is a WORLD
 * height — the scene mounts the bridge at the waterline, so its local figures
 * are only the real ones if that mount is right, and this project has already
 * lost one soffit assertion to exactly that. The test asserts the two agree.
 */
export function boatJettyChannelClearance(): {
  soffitY: number
  waterY: number
  headroom: number
  tallestMoored: number
  margin: number
} {
  const soffitY = WATER_Y + DEFAULT_DECK_HEIGHT - DECK_THICKNESS
  const headroom = soffitY - WATER_Y - SOFFIT_MARGIN
  const tallestMoored = Math.max(airDraftOf(FERRY_CLASS), airDraftOf(MOORED_CLASS))
  return { soffitY, waterY: WATER_Y, headroom, tallestMoored, margin: headroom - tallestMoored }
}

/* ---------------------------------------------------------- the plan --- */

/** Depth of the gate court along the kerb, metres. */
export const COURT_LENGTH = 7
/** How far the gate court reaches out over the water, metres. */
export const COURT_REACH = 6.8

/** Horizontal run of the ramp, metres. */
export const RAMP_RUN = 9
/** Clear width between the ramp's handrails, metres. */
export const RAMP_WIDTH = 2.4
/** Where the ramp's clear width sits across the court's reach. */
export const RAMP_B0 = 4.1
export const RAMP_B1 = RAMP_B0 + RAMP_WIDTH

/** The platform: the client's "about 3 m wide and 12-15 m long". */
export const PLATFORM_WIDTH = 3
export const PLATFORM_LENGTH = 15
/**
 * How far the platform's landward edge stands off the kerb, metres.
 *
 * The backwaters' west edge runs from (56, -50) to (54, -145), so it is 1.2
 * degrees off the kerb and CONVERGES on it going south: at the platform's far
 * end the bank is 2.96 m east of the kerb. 3.8 keeps the whole landward edge
 * over water with 0.84 m to spare at the worst point, which is what stops the
 * deck from being a slab laid into an earth bank with a 1.7 m wall behind it —
 * the case `boatJettyBankClearance()` measures.
 */
export const PLATFORM_B0 = 3.8
export const PLATFORM_B1 = PLATFORM_B0 + PLATFORM_WIDTH

const RAMP_A0 = COURT_LENGTH
const RAMP_A1 = RAMP_A0 + RAMP_RUN
const PLATFORM_A0 = RAMP_A1
const PLATFORM_A1 = PLATFORM_A0 + PLATFORM_LENGTH

/** Where the ramp's own gradient lands, as 1 : n. Reported, not chosen. */
export const RAMP_GRADIENT = RAMP_RUN / (COURT_Y - PLATFORM_Y)

/* ------------------------------------------------------- the moorings --- */

/** Fender thickness between a hull and a quay face, metres. */
export const FENDER = 0.35

/**
 * One boat lying on its lines, and the face it lies against.
 *
 * `boarding` is the one that matters to navigation: the ferry's sole is a
 * WALKABLE SURFACE and appears in `BOAT_JETTY_ZONES`, so the client's "players
 * can walk onto the moored boat deck" is a height function and not a picture.
 */
export type Mooring = {
  readonly id: 'ferry' | 'outer' | 'court'
  readonly craft: CraftClass
  /** Quay face the hull lies against, as b. */
  readonly faceB: number
  /** Extent of the face along a. */
  readonly faceA0: number
  readonly faceA1: number
  /** Hull centreline, (a, b). */
  readonly a: number
  readonly b: number
  /** Which way the bow points along a: -1 is towards the bridge. */
  readonly bowA: -1 | 1
  /** World y of the lip a passenger would cross, on the JETTY side. */
  readonly edgeY: number
  /** Can a passenger cross here at all? */
  readonly boarding: boolean
  /** Is her lighting on? */
  readonly lit: boolean
  readonly note: string
}

function standOffOf(craft: CraftClass): number {
  return craft.beam / 2 + FENDER
}

/**
 * Every face is cut 0.1 m to 0.2 m LONGER than the hull that lies on it, and
 * that slack is not decoration. `boats/berth.berthRefusal` compares
 * `craft.length > berth.length` with no tolerance, and a face laid out as
 * exactly the hull's length comes out of the arithmetic as 6.199999999999999
 * against a 6.2 m launch — a refusal, from a boat that fits. This project has
 * already lost a day to one float comparison; one is enough.
 */

export const MOORINGS: readonly Mooring[] = [
  {
    id: 'ferry',
    craft: FERRY_CLASS,
    faceB: PLATFORM_B1,
    faceA0: PLATFORM_A0 + 0.3,
    faceA1: PLATFORM_A0 + 8.3,
    a: PLATFORM_A0 + 4.3,
    b: PLATFORM_B1 + standOffOf(FERRY_CLASS),
    bowA: -1,
    edgeY: PLATFORM_Y,
    boarding: true,
    lit: true,
    note:
      'The boat you board. Bow towards the bridge, ready to pull out into the ' +
      'channel. Flush-decked, railed, lit, and the only hull in this scene ' +
      'whose sole is a walking surface.',
  },
  {
    id: 'outer',
    craft: MOORED_CLASS,
    faceB: PLATFORM_B1,
    faceA0: PLATFORM_A0 + 8.7,
    faceA1: PLATFORM_A1,
    a: PLATFORM_A0 + 11.85,
    b: PLATFORM_B1 + standOffOf(MOORED_CLASS),
    bowA: -1,
    edgeY: PLATFORM_Y,
    boarding: false,
    lit: false,
    note: 'Lying astern of the ferry on the same face, dark, nobody aboard.',
  },
  {
    id: 'court',
    craft: MOORED_CLASS,
    faceB: COURT_REACH,
    faceA0: 0.3,
    faceA1: 6.7,
    a: 3.5,
    b: COURT_REACH + standOffOf(MOORED_CLASS),
    bowA: -1,
    edgeY: COURT_Y,
    boarding: false,
    lit: false,
    note:
      'Under the court, 2.4 m below its lip — the same freeboard the sea wall ' +
      'beside her has. MOORING ONLY: the court edge is railed its whole length ' +
      'and nobody crosses it. You look down on her from the gate.',
  },
]

/** Look a mooring up; `undefined` rather than a silent substitute. */
export function mooringById(id: Mooring['id']): Mooring | undefined {
  return MOORINGS.find((m) => m.id === id)
}

/** The mooring a passenger boards from, which is the one with a walkable sole. */
export const FERRY: Mooring = MOORINGS[0]

/**
 * The ferry's walking sole, as a rectangle in (a, b).
 *
 * Inset from the hull: 1.1 m fore and aft, where the stem and the transom
 * sheer up out of the deck, and `beam / 2 - 1.0` across, which leaves the
 * gunwale, its capping and the canopy stanchions outboard of anywhere a
 * passenger's feet go.
 */
export const FERRY_DECK = {
  a0: FERRY.a - FERRY.craft.length / 2 + 1.1,
  a1: FERRY.a + FERRY.craft.length / 2 - 1.1,
  b0: FERRY.b - 1,
  b1: FERRY.b + 1,
} as const

/**
 * The BROW: the boarding plank from the platform lip across the fender gap to
 * the ferry's sole.
 *
 * It exists because the stand-off is real. The hull lies `standOff` off the
 * face, so between the platform lip at b = 6.8 and the sole at b = 7.4 there
 * is 0.6 m of fender and gunwale — half a metre of nothing, and a player whose
 * body centre lands in it is standing on neither surface. A plank is what a
 * boatman puts there, it is 0.12 m of fall over 0.6 m, and it makes the
 * boarding route continuous rather than a leap of faith.
 */
export const BROW = {
  a0: FERRY.a - 0.75,
  a1: FERRY.a + 0.75,
  b0: PLATFORM_B1,
  b1: FERRY_DECK.b0,
} as const

/* ------------------------------------------------------------- zones --- */

/**
 * One rectangle of walkable structure in (a, b), with the height rule over it.
 *
 * `slope` names the axis the fall runs along, the two coordinates it runs
 * between, and the y at the second of them. A level zone has `slope: null`.
 */
export type BoatJettyZone = {
  readonly id: 'court' | 'ramp' | 'platform' | 'brow' | 'ferry'
  readonly a0: number
  readonly a1: number
  readonly b0: number
  readonly b1: number
  /** World y of the level surface, or of the HIGH end of a slope. */
  readonly y: number
  readonly slope: { readonly axis: 'a' | 'b'; readonly from: number; readonly to: number; readonly yTo: number } | null
}

/**
 * The structure, as five rectangles. They do not overlap; where they MEET the
 * two answers agree by construction, so a point on a seam gets the same height
 * whichever rectangle claims it. The test asserts every seam at 0.00 m.
 */
export const BOAT_JETTY_ZONES: readonly BoatJettyZone[] = [
  { id: 'court', a0: 0, a1: COURT_LENGTH, b0: 0, b1: COURT_REACH, y: COURT_Y, slope: null },
  {
    id: 'ramp',
    a0: RAMP_A0,
    a1: RAMP_A1,
    b0: RAMP_B0,
    b1: RAMP_B1,
    y: COURT_Y,
    slope: { axis: 'a', from: RAMP_A0, to: RAMP_A1, yTo: PLATFORM_Y },
  },
  {
    id: 'platform',
    a0: PLATFORM_A0,
    a1: PLATFORM_A1,
    b0: PLATFORM_B0,
    b1: PLATFORM_B1,
    y: PLATFORM_Y,
    slope: null,
  },
  {
    id: 'brow',
    a0: BROW.a0,
    a1: BROW.a1,
    b0: BROW.b0,
    b1: BROW.b1,
    y: PLATFORM_Y,
    slope: { axis: 'b', from: BROW.b0, to: BROW.b1, yTo: FERRY_DECK_Y },
  },
  {
    id: 'ferry',
    a0: FERRY_DECK.a0,
    a1: FERRY_DECK.a1,
    b0: FERRY_DECK.b0,
    b1: FERRY_DECK.b1,
    y: FERRY_DECK_Y,
    slope: null,
  },
]

function insideZone(zone: BoatJettyZone, a: number, b: number, pad: number): boolean {
  return a >= zone.a0 - pad && a <= zone.a1 + pad && b >= zone.b0 - pad && b <= zone.b1 + pad
}

/**
 * Walking height on the boat jetty, or `null` off it — the counterpart of
 * `bridgeHeightAt` and `jettyHeightAt`, and `playerNav.groundAt` consults it
 * BEFORE it tests for water, because every surface but the landward strip of
 * the court is over the backwaters.
 */
export function boatJettyHeightAt(x: number, z: number): number | null {
  const frame = toBoatJettyFrame(x, z)
  const a = frame[0]
  const b = frame[1]
  for (const zone of BOAT_JETTY_ZONES) {
    if (!insideZone(zone, a, b, 0)) continue
    if (!zone.slope) return zone.y
    const { axis, from, to, yTo } = zone.slope
    const along = axis === 'a' ? a : b
    // Clamped, so a seam cannot overshoot on a rounding error.
    const k = Math.min(1, Math.max(0, (along - from) / (to - from)))
    return zone.y + (yTo - zone.y) * k
  }
  return null
}

/** True anywhere on the structure, `pad` metres grown on every side. */
export function inBoatJettyFootprint(x: number, z: number, pad = 0): boolean {
  const frame = toBoatJettyFrame(x, z)
  for (const zone of BOAT_JETTY_ZONES) {
    if (insideZone(zone, frame[0], frame[1], pad)) return true
  }
  return false
}

/**
 * The gate: the stretch of the promenade's sea-wall railing that has to be
 * OPEN, as (a) metres from the bridgehead.
 *
 * It is the court's full depth, because the court is at y = 0 and the
 * promenade is at y = 0, so the whole 7 m is flush standable ground and a
 * narrower gate would only be a funnel to aim for.
 */
export const BOAT_JETTY_GATE = { a0: 0, a1: COURT_LENGTH } as const

/* ------------------------------------------------------------ railings --- */

/** Half-thickness of a railing, metres. Matches the bridge's and the pier's. */
export const RAIL_RADIUS = 0.08
/** Height of a railing above its deck, metres. */
export const RAIL_HEIGHT = 1.05

/**
 * Railings, as (a0, b0, a1, b1) runs.
 *
 * EVERY open edge is railed. The deliberate openings are absences from this
 * list and not special cases anywhere else:
 *
 *   * the gate, b = 0 over the court's whole depth, where the promenade is;
 *   * the ramp mouth in the court's south edge;
 *   * the two ramp shoulders where the 2.4 m ramp meets the 3 m platform —
 *     those ARE railed, because the 0.3 m either side is water;
 *   * the brow, in the platform's quay face, which is the only way to the boat.
 *
 * The last run is not an edge of this structure at all; see `KERB_CLOSURE`.
 */
export const BOAT_JETTY_RAILS: readonly (readonly [number, number, number, number])[] = [
  // Court: north edge (butting the bridgehead apron), east quay face, and the
  // south edge broken by the ramp mouth.
  [0, 0, 0, COURT_REACH],
  [0, COURT_REACH, COURT_LENGTH, COURT_REACH],
  [COURT_LENGTH, 0, COURT_LENGTH, RAMP_B0],
  [COURT_LENGTH, RAMP_B1, COURT_LENGTH, COURT_REACH],
  // Ramp, both sides, so there is no way off it but down.
  [RAMP_A0, RAMP_B0, RAMP_A1, RAMP_B0],
  [RAMP_A0, RAMP_B1, RAMP_A1, RAMP_B1],
  // Platform: the two shoulders either side of the ramp mouth, the landward
  // edge over the strip of water between the deck and the bank, and the far end.
  [PLATFORM_A0, PLATFORM_B0, PLATFORM_A0, RAMP_B0],
  [PLATFORM_A0, RAMP_B1, PLATFORM_A0, PLATFORM_B1],
  [PLATFORM_A0, PLATFORM_B0, PLATFORM_A1, PLATFORM_B0],
  [PLATFORM_A1, PLATFORM_B0, PLATFORM_A1, PLATFORM_B1],
  // The quay face, broken only at the brow.
  [PLATFORM_A0, PLATFORM_B1, BROW.a0, PLATFORM_B1],
  [BROW.a1, PLATFORM_B1, PLATFORM_A1, PLATFORM_B1],
]

/**
 * The ferry's own guard rail, in the same (a, b) frame, based at `FERRY_DECK_Y`.
 *
 * A moored launch's gunwale is a 5 cm coaming, which is not a barrier, and the
 * client asked that railings stop anyone falling in — so the boat a passenger
 * stands on gets stanchions and a top rail round her sole, with a gate at the
 * brow. That is also how a licensed passenger launch is actually fitted.
 *
 * They are STATIC solids at the still-water position. The hull's visible
 * motion is capped at `MOORED_HEAVE`, which is why that constant is half a
 * `MAX_STEP` and not a free parameter.
 */
export const FERRY_RAILS: readonly (readonly [number, number, number, number])[] = [
  [FERRY_DECK.a0, FERRY_DECK.b0, BROW.a0, FERRY_DECK.b0],
  [BROW.a1, FERRY_DECK.b0, FERRY_DECK.a1, FERRY_DECK.b0],
  [FERRY_DECK.a0, FERRY_DECK.b1, FERRY_DECK.a1, FERRY_DECK.b1],
  [FERRY_DECK.a0, FERRY_DECK.b0, FERRY_DECK.a0, FERRY_DECK.b1],
  [FERRY_DECK.a1, FERRY_DECK.b0, FERRY_DECK.a1, FERRY_DECK.b1],
]

/**
 * THE KERB CLOSURE, and it is not decoration.
 *
 * `festivalSolids` chops the promenade's sea-wall railing into runs of up to
 * `MAX_RUN` = 6 m and drops a whole run when its MIDPOINT falls inside this
 * jetty's footprint. That is a coarse gate: measured against the ribbon the
 * promenade actually builds, it opens the railing from z = -122.49 to the
 * bridgehead, which is 0.96 m MORE than the gate needs. Nine tenths of a metre
 * of missing handrail at the top of a 2.4 m sea wall is exactly the defect
 * this project keeps finding after the fact, and with the body now under real
 * gravity it is a fall rather than a bounce.
 *
 * So this jetty re-closes it. One run along the kerb from the court's south
 * edge, long enough to cover anything the midpoint rule can drop: half of
 * `MAX_RUN` plus a 0.5 m lap. The test sweeps the kerb rather than trusting
 * this arithmetic.
 */
export const KERB_CLOSURE: readonly [number, number, number, number] = [
  COURT_LENGTH,
  0,
  COURT_LENGTH + 3.5,
  0,
]

/* ------------------------------------------------------- the entrance --- */

/**
 * The ticket hut, as an (a, b) footprint. Its window faces +a, down the court
 * towards the ramp, so the queue never stands in the lane people walk out
 * along and never blocks the gate.
 */
export const TICKET_HUT = {
  a: 2,
  b: 5.4,
  /** Along a, metres. */
  length: 3,
  /** Along b, metres. */
  depth: 2.2,
  height: 2.6,
} as const

/**
 * The queue lane in front of the window, as one (a, b) run.
 *
 * It runs ALONG the court, parallel to the hut's window wall, so the queue
 * stands seaward of it (b > 3.9, under the awning) and the 3.9 m between it
 * and the gate stays a clear walking lane. Both ends are open: a closed pen in
 * front of a window is a pocket nobody fits in, and more to the point the lane
 * has to get PAST it to reach the ramp mouth, which it does round the south
 * end at a = 5.6 with 0.4 m to spare on a 0.35 m body.
 */
export const QUEUE_RAIL: readonly [number, number, number, number] = [3, 3.9, 5.6, 3.9]

/**
 * The gateway over the gate, and the board on it.
 *
 * Bilingual, as asked. Malayalam first, which is how Kochi's own boards are
 * painted and the same order `shops/shopfronts.ts` and `stage/ledWall.ts` use.
 */
export const GATEWAY = {
  /** Where the arch stands, as a: just inside the court, on the kerb line. */
  b: 0.6,
  headroom: 3.4,
  /** Legs land on the court's north and south railing lines. */
  legA: [BOAT_JETTY_GATE.a0, BOAT_JETTY_GATE.a1] as const,
  sign: { malayalam: 'ബോട്ട് ജെട്ടി', english: 'BOAT JETTY' },
} as const

/* ------------------------------------------------- furniture placements --- */

/** Lamp heads in (a, b) with their height above the local walking surface. */
export const BOAT_JETTY_LAMPS: readonly {
  readonly a: number
  readonly b: number
  readonly height: number
  readonly warm: boolean
}[] = [
  // Court: on its rail lines, so a lamp post is already inside a railing
  // capsule and adds nothing to the solid world — the pier's rule, and it is a
  // navigation decision rather than a styling one.
  { a: 0, b: 2.2, height: 3.2, warm: true },
  { a: 1.5, b: COURT_REACH, height: 3.2, warm: true },
  { a: 5.5, b: COURT_REACH, height: 3.2, warm: true },
  { a: COURT_LENGTH, b: 1.6, height: 3.2, warm: false },
  // Ramp: one at each end and one at the midpoint, on the landward rail.
  { a: RAMP_A0 + 1, b: RAMP_B0, height: 3, warm: true },
  { a: RAMP_A0 + 4.5, b: RAMP_B1, height: 3, warm: false },
  { a: RAMP_A1 - 0.5, b: RAMP_B0, height: 3, warm: true },
  // Platform: tall on the landward rail, knee-high down the quay face so the
  // light lands on the water and on the boats.
  { a: PLATFORM_A0 + 1.5, b: PLATFORM_B0, height: 3, warm: true },
  { a: PLATFORM_A0 + 7.5, b: PLATFORM_B0, height: 3, warm: true },
  { a: PLATFORM_A1 - 1.5, b: PLATFORM_B0, height: 3, warm: true },
  { a: PLATFORM_A0 + 2, b: PLATFORM_B1, height: 0.9, warm: true },
  { a: PLATFORM_A0 + 6, b: PLATFORM_B1, height: 0.9, warm: true },
  { a: PLATFORM_A0 + 10.5, b: PLATFORM_B1, height: 0.9, warm: true },
  { a: PLATFORM_A1 - 1, b: PLATFORM_B1, height: 0.9, warm: true },
  // The lit board over the gate, and the hut window.
  { a: GATEWAY.legA[0] + 3.5, b: GATEWAY.b, height: 3.1, warm: true },
  { a: TICKET_HUT.a + TICKET_HUT.length / 2 + 0.3, b: TICKET_HUT.b, height: 2.2, warm: true },
]

/** Mooring bollards in (a, b), with the surface they stand on. */
export const BOAT_JETTY_BOLLARDS: readonly {
  readonly a: number
  readonly b: number
  readonly y: number
}[] = [
  { a: PLATFORM_A0 + 0.8, b: PLATFORM_B1 - 0.45, y: PLATFORM_Y },
  { a: PLATFORM_A0 + 5.8, b: PLATFORM_B1 - 0.45, y: PLATFORM_Y },
  { a: PLATFORM_A0 + 9.8, b: PLATFORM_B1 - 0.45, y: PLATFORM_Y },
  { a: PLATFORM_A1 - 0.8, b: PLATFORM_B1 - 0.45, y: PLATFORM_Y },
  { a: 1, b: COURT_REACH - 0.45, y: COURT_Y },
  { a: 6, b: COURT_REACH - 0.45, y: COURT_Y },
]

/**
 * Tyre fenders, hung from the quay faces at the waterline where a hull rubs.
 *
 * `y` is the tyre's CENTRE. Hung at the water and not at the deck lip, which
 * is where they would be useless on a 2.4 m face.
 */
export const BOAT_JETTY_FENDERS: readonly { readonly a: number; readonly b: number; readonly y: number }[] =
  (() => {
    const out: { a: number; b: number; y: number }[] = []
    for (let a = PLATFORM_A0 + 1.5; a <= PLATFORM_A1 - 1; a += 3.4) {
      out.push({ a, b: PLATFORM_B1, y: WATER_Y + 0.3 })
    }
    for (const a of [1.5, 5.5]) out.push({ a, b: COURT_REACH, y: WATER_Y + 0.3 })
    return out
  })()

/** Life rings, mounted on a rail so they add no solid of their own. */
export const BOAT_JETTY_LIFE_RINGS: readonly { readonly a: number; readonly b: number; readonly y: number }[] = [
  { a: 6.4, b: COURT_REACH, y: COURT_Y + 0.9 },
  { a: PLATFORM_A0 + 4, b: PLATFORM_B0, y: PLATFORM_Y + 0.9 },
  { a: PLATFORM_A1 - 3, b: PLATFORM_B0, y: PLATFORM_Y + 0.9 },
]

/** Benches, facing the water across their own deck. */
export const BOAT_JETTY_BENCHES: readonly {
  readonly a: number
  readonly b: number
  readonly faceB: number
  readonly y: number
}[] = [
  { a: 1.2, b: 2, faceB: 1, y: COURT_Y },
  { a: PLATFORM_A0 + 12.5, b: PLATFORM_B0 + 0.9, faceB: 1, y: PLATFORM_Y },
]

/**
 * Piles in (a, b) with the radius to keep clear of each, and the deck they
 * carry.
 *
 * Only where there is water under the structure: the court's landward strip is
 * on the bank. `boatJettyPiles()` filters that in world metres against the
 * published water rings rather than against a guessed b, because the bank is
 * 1.2 degrees off this frame and converges on it.
 */
export const BOAT_JETTY_PILES: readonly {
  readonly a: number
  readonly b: number
  readonly r: number
}[] = (() => {
  const out: { a: number; b: number; r: number }[] = []
  // Court: only its SEAWARD half is piled. Its landward strip stands on the
  // bank itself — the backwaters' west edge crosses this frame at b = 2.3 to
  // 2.4 over the court's depth — and a pile driven into dry ground is the kind
  // of thing that reads as a modelling error from the promenade. The renderer
  // carries that strip on a masonry plinth off the sea wall instead.
  for (let a = 1; a <= COURT_LENGTH - 0.4; a += 2.75) {
    for (const b of [3.4, COURT_REACH - 0.4]) out.push({ a, b, r: 0.21 })
  }
  // Ramp: two legs every 3 m. Their caps follow `boatJettyHeightAt`, so there
  // is no table of which-pile-is-how-tall to keep in step with the gradient.
  for (let a = RAMP_A0 + 1.5; a < RAMP_A1; a += 3) {
    for (const b of [RAMP_B0 + 0.3, RAMP_B1 - 0.3]) out.push({ a, b, r: 0.19 })
  }
  // Platform: two legs every 3.75 m.
  for (let a = PLATFORM_A0 + 1.875; a < PLATFORM_A1; a += 3.75) {
    for (const b of [PLATFORM_B0 + 0.4, PLATFORM_B1 - 0.4]) out.push({ a, b, r: 0.21 })
  }
  return out
})()

/* ------------------------------------------------------- berth faces --- */

/**
 * WHERE A BOAT COMES ALONGSIDE, in the shape `marine/jetty/jettySite.Berth`
 * publishes — deliberately, so the fleet's adapter pattern works here with no
 * new vocabulary. See `fleetBerths.ts` for why none of these is registered.
 */
export type BerthFace = {
  readonly id: 'platform-ferry' | 'platform-outer' | 'court'
  readonly face: readonly [Vec2, Vec2]
  readonly length: number
  /** Unit world direction from the face INTO the water the hull occupies. */
  readonly waterSide: Vec2
  /** Unit world direction the BOW points when a boat lies here. */
  readonly bow: Vec2
  /** A world point in open water from which the final approach is made. */
  readonly entry: Vec2
  readonly edgeY: number
  readonly freeboard: number
  readonly maxBeam: number
  readonly maxLength: number
  readonly standOff: number
  readonly dwell: number
  readonly boarding: boolean
  /** Is the face clear for an arriving boat, or is one of ours lying on it? */
  readonly vacant: boolean
  readonly note: string
}

function faceOf(a0: number, b0: number, a1: number, b1: number): readonly [Vec2, Vec2] {
  return [fromBoatJettyFrame(a0, b0), fromBoatJettyFrame(a1, b1)]
}

/** Unit world direction for an (a, b) direction. */
function direction(da: number, db: number): Vec2 {
  const len = Math.hypot(da, db) || 1
  const o = fromBoatJettyFrame(0, 0)
  const p = fromBoatJettyFrame(da / len, db / len)
  return [p[0] - o[0], p[1] - o[1]]
}

export const BERTH_FACES: readonly BerthFace[] = MOORINGS.map((m) => {
  const bowA = m.bowA
  return {
    id:
      m.id === 'ferry' ? 'platform-ferry' : m.id === 'outer' ? 'platform-outer' : 'court',
    face: faceOf(m.faceA0, m.faceB, m.faceA1, m.faceB),
    length: m.faceA1 - m.faceA0,
    waterSide: direction(0, 1),
    bow: direction(bowA, 0),
    // 40 m off the face, square to it, which on this bank is genuinely open
    // backwaters — no basin, nothing to foul, unlike the pier's inner berth.
    entry: fromBoatJettyFrame(m.a, m.faceB + 40),
    edgeY: m.edgeY,
    freeboard: m.edgeY - WATER_Y,
    maxBeam: m.craft.beam + 1.2,
    maxLength: m.faceA1 - m.faceA0,
    standOff: standOffOf(m.craft),
    dwell: m.boarding ? 24 : 0,
    boarding: m.boarding,
    vacant: false,
    note: m.note,
  }
})

/* --------------------------------------------------- measured answers --- */

/**
 * The smallest distance from any part of this structure to `CHANNEL`, and the
 * clear width left under the bridge, metres.
 *
 * The client's own check — "it does not block the canal under the bridge" — so
 * it is a function and not a sentence. Takes the polygon as an argument rather
 * than importing it, because `composition` is already imported for the
 * promenade and a second importer of the channel is a second thing to keep in
 * step; the test hands it the real one.
 */
export function boatJettyChannelGap(channel: readonly Vec2[]): number {
  let best = Infinity
  const corners: Vec2[] = []
  for (const zone of BOAT_JETTY_ZONES) {
    for (const a of [zone.a0, zone.a1]) {
      for (const b of [zone.b0, zone.b1]) corners.push(fromBoatJettyFrame(a, b))
    }
  }
  for (const m of MOORINGS) {
    const half = m.craft.length / 2
    const beam = m.craft.beam / 2
    for (const a of [m.a - half, m.a + half]) {
      for (const b of [m.b - beam, m.b + beam]) corners.push(fromBoatJettyFrame(a, b))
    }
  }
  for (let i = 0; i < channel.length; i += 1) {
    const p = channel[i]
    const q = channel[(i + 1) % channel.length]
    for (const c of corners) {
      const vx = q[0] - p[0]
      const vz = q[1] - p[1]
      const len2 = vx * vx + vz * vz || 1
      let t = ((c[0] - p[0]) * vx + (c[1] - p[1]) * vz) / len2
      t = Math.min(1, Math.max(0, t))
      const d = Math.hypot(c[0] - (p[0] + vx * t), c[1] - (p[1] + vz * t))
      if (d < best) best = d
    }
  }
  return best
}

/**
 * How much water there is between the platform's landward edge and the bank,
 * at both ends. Positive means the deck stands off the bank; negative means it
 * is cut into it, which is the failure this number exists to catch.
 */
export function boatJettyBankClearance(bank: readonly [Vec2, Vec2]): {
  near: number
  far: number
} {
  const measure = (a: number): number => {
    const p = fromBoatJettyFrame(a, PLATFORM_B0)
    const [s, e] = bank
    const vx = e[0] - s[0]
    const vz = e[1] - s[1]
    const len2 = vx * vx + vz * vz || 1
    let t = ((p[0] - s[0]) * vx + (p[1] - s[1]) * vz) / len2
    t = Math.min(1, Math.max(0, t))
    return Math.hypot(p[0] - (s[0] + vx * t), p[1] - (s[1] + vz * t))
  }
  return { near: measure(PLATFORM_A0), far: measure(PLATFORM_A1) }
}

/**
 * Peak heave of a moored hull, metres.
 *
 * HALF a `MAX_STEP`, and that is the whole of its justification. The ferry's
 * sole is a STATIC walking surface in `BOAT_JETTY_ZONES` while the drawn hull
 * rises and falls on the swell, so the two disagree by whatever this is. Half
 * a step means the disagreement is never worse than a kerb you would not
 * notice, which is the only honest way to have a bobbing boat you can stand on
 * without giving `playerNav` a moving floor.
 */
export const MOORED_HEAVE = MAX_STEP / 2

/** Peak roll of a moored hull, radians. A hull on her lines barely works. */
export const MOORED_ROLL = 0.016
