/**
 * The boats players can ride, described the same way so one ride system
 * serves them all:
 *
 *   yacht, yacht-2 .. yacht-5  the five luxury yachts (flybridge, cruiser,
 *          modern, sport, main): luxury jetty -> the canal loop and the
 *          Pappanji landing (`./route.ts`, `./yachtTrip`);
 *   ferry  the Kochi Water Metro ferry: terminal -> the same loop. Its
 *          timetable is the fleet module's (`watermetro/ferryTimetable`); this
 *          file only reads it.
 *
 * They run as one rotation at the landing, a boat leaving it every `route.SLOT` seconds:
 * yacht, yacht, yacht, yacht, yacht, Water Metro (`./route.ts`).
 *
 * For each: where the boat is at a clock time, where people stand on it (its
 * deck rectangles, boat-local), and at each of its two stops which door they
 * use and the spot on the pier they step off onto.
 *
 * Boat-local frame (both modules agree): +z the bow, +x port, y up from the
 * waterline. World = rotate by yaw about +y, then translate:
 *   wx = x + lx cos(yaw) + lz sin(yaw),   wz = z - lx sin(yaw) + lz cos(yaw).
 *
 * Pure: no three.js, no React, no clock read.
 */

import {
  FERRY_BERTHS,
  FERRY_COUNT,
  FERRY_FENDER,
  ferryAt,
  makeFerryStates,
  nextDepartureAt as ferryNextDepartureAt,
  ferryNextArrivalAt,
  ferryGateAt,
} from '../watermetro/ferryTimetable'
import { FERRY_DOOR_Z, FERRY_DOOR_WIDTH, FERRY_WALK_AREAS } from '../watermetro/ferryModel'
import { WM_BOARDING_EDGE, WM_BOARDING_HALF, WM_FERRY } from '../watermetro/waterMetroSite'
import { ferryDeckLift } from '../watermetro/ferryLive'
import { FLYBRIDGE_DECK, luxuryBoat, posedDeckLift, TRIP_BOAT_ID, type LuxuryBoat, type LuxuryBoatId } from '../yacht/yachtSite'
import { LANDING_BOARDING_EDGE, LANDING_WATER_Y } from './landingSite'
import { JETTY_BOARDING_EDGE } from '../jetty/jettySite'
import {
  TRIP_YACHTS,
  YACHT_FENDER,
  makeYachtTripState,
  tripYachtAt,
  tripYachtGateAt,
  tripYachtNextArrivalAt,
  tripYachtNextDepartureAt,
  type TripYacht,
} from './yachtTrip'

export type Vec2 = readonly [number, number]

export type TripBoatId = 'ferry' | 'ferry-2' | 'yacht' | 'yacht-2' | 'yacht-3' | 'yacht-4' | 'yacht-5'

/** A walkable rectangle on deck, boat-local, `y` over the waterline. */
export type DeckArea = {
  readonly x0: number
  readonly x1: number
  readonly z0: number
  readonly z1: number
  readonly y: number
  /** A doorway: walkable only while the boat's doors are open (`TripBoat.gateAt`). */
  readonly gate?: boolean
}

export type TripStop = {
  readonly id: 'terminal' | 'landing' | 'jetty'
  /** Said on the prompt: "to the Pappanji landing". */
  readonly name: string
  /** Where on deck a boarding player lands, boat-local. */
  readonly door: Vec2
  /** Which side of the boat faces the pier here: +1 port (+x), -1 starboard. */
  readonly side: 1 | -1
  /** World point on the pier a player steps off onto. */
  readonly stepOff: Vec2
}

export type TripPose = {
  x: number
  z: number
  yaw: number
  /** Stop index the boat is alongside at (0 or 1), or -1 under way. */
  docked: number
  /** Stop index it is making for, or lying at. */
  heading: number
}

export type TripBoat = {
  readonly id: TripBoatId
  /** 'ferry' or 'yacht': which service (the prompt names it, the ride camera frames it). */
  readonly kind: 'ferry' | 'yacht'
  /** The luxury boat this is (yachts only), for the renderer. */
  readonly luxuryId?: LuxuryBoatId
  /** "the Water Metro". */
  readonly label: string
  readonly stops: readonly [TripStop, TripStop]
  readonly areas: readonly DeckArea[]
  /** Hull half-length and half-beam, metres, for footprint tests. */
  readonly halfLength: number
  readonly halfBeam: number
  /** Local |x| beyond which a step off the deck counts as stepping ashore at a door. */
  readonly sheer: number
  poseAt(clock: number, out: TripPose): TripPose
  /** Clock seconds of the next departure at or after `clock`. */
  nextDepartureAt(clock: number): number
  /** Clock seconds the boat is next alongside `stop`, at or after `clock`. */
  nextArrivalAt(stop: number, clock: number): number
  /**
   * Optional: where the E prompt puts a boarding player (boat-local) and which
   * way they face (radians from the bow, boat-local: 0 looks at the bow). Absent:
   * just inside the stop's door, facing as they were.
   */
  readonly seat?: { readonly at: Vec2; readonly facing: number }
  /**
   * Optional: how the camera frames a player aboard. Absent: the ordinary
   * follow camera (still carried with the boat; the boat's own meshes are the
   * boat module's to keep out of its way).
   */
  readonly camera?: RideCameraProfile
  /**
   * Optional: metres a deck point (boat-local) stands above its still-water
   * height right now, as the boat is drawn heaving and rolling. Absent: 0.
   */
  deckLift?(lx: number, lz: number): number
  /**
   * Optional: how far open her boarding gate / side doors are at `clock`
   * (0 shut, 1 open), on the timetable: open only while she lies alongside.
   * People step off (and walk on) only through an open gate. Absent: open
   * whenever she is alongside.
   */
  gateAt?(clock: number): number
}

/**
 * A CHASE camera for riding: the lens orbits a point on the boat, not the
 * body, far and high enough to see the boat, the water, the shore and where it
 * is going, and the boat's own hull is never an occluder. For boats whose
 * passengers ride inside (the ferry's 2.2 m cabin has no room for a boom).
 */
export type RideCameraProfile = {
  /** The orbited point, boat-local: [x, y over the waterline, z]. */
  readonly pivot: readonly [number, number, number]
  /** Boom, metres: resting, and the wheel-zoom range. */
  readonly distance: number
  readonly minDistance: number
  readonly maxDistance: number
  /** Pitch up from level, radians: resting, and the range the mouse may take it. */
  readonly pitch: number
  readonly pitchMin: number
  readonly pitchMax: number
}

/* ------------------------------------------------------------ helpers --- */

export function toWorld(pose: { x: number; z: number; yaw: number }, lx: number, lz: number, out: { x: number; z: number }): void {
  const c = Math.cos(pose.yaw)
  const s = Math.sin(pose.yaw)
  out.x = pose.x + lx * c + lz * s
  out.z = pose.z - lx * s + lz * c
}

export function toLocal(pose: { x: number; z: number; yaw: number }, wx: number, wz: number, out: { x: number; z: number }): void {
  const c = Math.cos(pose.yaw)
  const s = Math.sin(pose.yaw)
  const dx = wx - pose.x
  const dz = wz - pose.z
  out.x = dx * c - dz * s
  out.z = dx * s + dz * c
}

/** Rotate a world direction into the boat frame. */
export function dirToLocal(yaw: number, dx: number, dz: number, out: { x: number; z: number }): void {
  const c = Math.cos(yaw)
  const s = Math.sin(yaw)
  out.x = dx * c - dz * s
  out.z = dx * s + dz * c
}

/** The deck area containing a local point (with `pad`), or null. */
export function areaAt(areas: readonly DeckArea[], lx: number, lz: number, pad = 0): DeckArea | null {
  let best: DeckArea | null = null
  for (const a of areas) {
    if (lx >= a.x0 - pad && lx <= a.x1 + pad && lz >= a.z0 - pad && lz <= a.z1 + pad) {
      // Highest floor wins on overlaps (a cabin floor over the deck under it).
      if (!best || a.y > best.y) best = a
    }
  }
  return best
}

function stepOffAt(berth: { x: number; z: number; yaw: number }, side: 1 | -1, reach: number, doorZ: number): Vec2 {
  const out = { x: 0, z: 0 }
  toWorld(berth, side * reach, doorZ, out)
  return [out.x, out.z]
}

/* -------------------------------------------------------------- ferry --- */

const FERRY_HALF_BEAM = WM_FERRY.beam / 2

/**
 * Where people stand: the clear aisle and vestibule, the open bow and aft
 * decks, the side decks, plus the door openings that join them (a cabin wall
 * stands between the vestibule and each side deck except at the doors, and
 * between the aisle and the aft deck except at the stern door). The bench rows
 * either side of the aisle are left out on purpose: nobody stands in a bench.
 */
const FERRY_AREAS: readonly DeckArea[] = (() => {
  const w = FERRY_WALK_AREAS
  const d0 = FERRY_DOOR_Z - FERRY_DOOR_WIDTH / 2
  const d1 = FERRY_DOOR_Z + FERRY_DOOR_WIDTH / 2
  const floorY = w.aisle.y
  return [
    w.aisle,
    w.vestibule,
    w.bowDeck,
    w.aftDeck,
    w.sideDeckPort,
    w.sideDeckStarboard,
    // Port and starboard doors through the cabin wall: sliding doors, open only at a berth.
    { x0: w.vestibule.x1 - 0.05, x1: w.sideDeckPort.x0 + 0.05, z0: d0, z1: d1, y: floorY, gate: true },
    { x0: w.sideDeckStarboard.x1 - 0.05, x1: w.vestibule.x0 + 0.05, z0: d0, z1: d1, y: floorY, gate: true },
    // The stern door, aisle to aft deck.
    { x0: -0.5, x1: 0.5, z0: w.aftDeck.z1 - 0.05, z1: w.aisle.z0 + 0.05, y: floorY },
  ]
})()

/** Stepped-off spot: 1 m onto the pier past the fender gap. */
const FERRY_REACH = FERRY_HALF_BEAM + FERRY_FENDER + 1.0

/**
 * Where the E prompt puts a ferry passenger: the clear front of the cabin, in
 * the vestibule between the two doors, on the centre line and facing the bow:
 * never in a bench row, a metre and more from every wall.
 */
export const FERRY_SEAT = {
  at: [0, (FERRY_WALK_AREAS.vestibule.z0 + FERRY_WALK_AREAS.vestibule.z1) / 2 + 0.25] as Vec2,
  facing: 0,
} as const

/**
 * Riding the ferry: a chase view over the stern. The pivot is a little over
 * the roof and forward of midships, so the 18 m boat sits in the lower part of
 * the frame with the channel, the shore and the far landing over it; the mouse
 * orbits it all the way round and the wheel zooms 12 to 32 m. The shortest
 * boom still clears the 9 m half-length from any side, and the lowest pitch
 * keeps the lens above the wheelhouse roof.
 */
export const FERRY_CAMERA: RideCameraProfile = {
  pivot: [0, 4.6, 1.5],
  distance: 18,
  minDistance: 12,
  maxDistance: 32,
  pitch: 0.3,
  pitchMin: 0.12,
  pitchMax: 1.25,
}

function makeFerryTrip(index: number): TripBoat {
  const state = makeFerryStates()[0]
  /** Clock seconds this ferry is next alongside `stop` (0 the terminal, 1 the Pappanji landing). */
  const ferryArrivalAt = (stop: number, clock: number) => ferryNextArrivalAt(stop, clock, index)
  const stops = FERRY_BERTHS.map((berth) => ({
    id: berth.id,
    name: berth.id === 'terminal' ? 'the Water Metro terminal' : 'the Pappanji landing',
    // Just inside the door on the pier side, in the vestibule: the PORT door
    // at the terminal (bow north, quay to the west), the STARBOARD door at the
    // landing (bow west, pontoon to the north).
    door: (berth.id === 'terminal'
      ? [FERRY_WALK_AREAS.vestibule.x1 - 0.6, FERRY_DOOR_Z]
      : [FERRY_WALK_AREAS.vestibule.x0 + 0.6, FERRY_DOOR_Z]) as Vec2,
    side: (berth.id === 'terminal' ? 1 : -1) as 1 | -1,
    stepOff: stepOffAt(berth, berth.id === 'terminal' ? 1 : -1, FERRY_REACH, FERRY_DOOR_Z),
  })) as unknown as readonly [TripStop, TripStop]
  return {
    id: index === 0 ? 'ferry' : 'ferry-2',
    kind: 'ferry',
    label: 'the Water Metro',
    stops,
    areas: FERRY_AREAS,
    halfLength: WM_FERRY.length / 2,
    halfBeam: FERRY_HALF_BEAM,
    sheer: FERRY_WALK_AREAS.sideDeckPort.x1,
    poseAt(clock, out) {
      ferryAt(index, clock, state)
      out.x = state.x
      out.z = state.z
      out.yaw = state.yaw
      out.docked = state.moored ? state.berth : -1
      // Making for: the timetable's `berth` is still the one she is LEAVING
      // while she crabs off and pivots, so under way ask which stop is next.
      out.heading = state.moored
        ? state.berth
        : ferryArrivalAt(1, clock) < ferryArrivalAt(0, clock)
          ? 1
          : 0
      return out
    },
    nextDepartureAt(clock) {
      return ferryNextDepartureAt(index, clock)
    },
    nextArrivalAt: ferryArrivalAt,
    seat: FERRY_SEAT,
    camera: FERRY_CAMERA,
    deckLift: (lx, lz) => ferryDeckLift(index, lx, lz),
    gateAt: (clock) => ferryGateAt(index, clock),
  }
}

/** The Water Metro ferry (the fleet has one), by fleet index. */
export const FERRY_TRIPS: readonly TripBoat[] = Array.from({ length: FERRY_COUNT }, (_, i) => makeFerryTrip(i))
export const FERRY_TRIP: TripBoat = FERRY_TRIPS[0]

/* -------------------------------------------------------------- yacht --- */

const FLY = luxuryBoat(TRIP_BOAT_ID)

/**
 * Where people stand on the yacht: her SUN DECK, up on the flybridge, and only
 * there (owner, 2026-12-25: "not need inside, can direct enter to top and view
 * the view of the world"). Boarding puts a rider straight up on it, in the
 * open between the aft settee and the helm, with nothing overhead; the cockpit
 * and the saloon below are not part of the ride. The rects are the yacht
 * module's `FLYBRIDGE_DECK.sunDeck`, already inset by a body radius from every
 * piece of furniture and the bulwarks, so walking about up there never puts
 * a body in a seat or through the rail.
 */
const YACHT_AREAS: readonly DeckArea[] = FLYBRIDGE_DECK.sunDeck.rects.map((r) => ({
  x0: r[0],
  x1: r[1],
  z0: r[2],
  z1: r[3],
  y: FLYBRIDGE_DECK.sunDeck.y,
}))

/** Where a boarding rider lands: mid sun deck, a step toward the pier side. */
const YACHT_BOARD = FLYBRIDGE_DECK.sunDeck.board

/**
 * Where the E prompt puts a yacht rider: the middle of the open sun deck, on
 * the centre line, facing the bow over the helm -- the view ahead.
 */
export const YACHT_SEAT = {
  at: [0, (YACHT_AREAS[0].z0 + YACHT_AREAS[0].z1) / 2] as Vec2,
  facing: 0,
} as const

/**
 * Riding the yacht: a chase view from astern and above, orbiting the rider's
 * chest height in the middle of the sun deck. At rest the lens is 8 m out and
 * 2.4 m over the deck's head height, behind her stern, so the rider, the open
 * fly deck, her bow and the water and shore ahead all sit in frame; drag
 * orbits her all the way round, the wheel takes it from 3.5 m (just the rider
 * and the deck) to 26 m (the whole canal). Nothing of hers stands over the
 * open deck (the bimini stops short of it), so the lens never looks through
 * canvas; the lowest pitch keeps it over her 4.4 m fly rail at the shortest
 * boom.
 */
export const YACHT_CAMERA: RideCameraProfile = {
  pivot: [0, FLYBRIDGE_DECK.sunDeck.y + 1.15, YACHT_SEAT.at[1] + 0.4],
  distance: 8,
  minDistance: 3.5,
  maxDistance: 26,
  pitch: 0.3,
  pitchMin: 0.14,
  pitchMax: 1.3,
}

/**
 * The other designs' open aft decks, in their own design frame (the yacht
 * module scales the 'fly' and 'modern' models from 15 m and 10 m designs:
 * length and height by `k`, beam by `kb`), so the deck, the boarding spot,
 * the seat and the camera scale the same way.
 *
 *   main    the 18 m motor yacht: her teak aft deck, abaft the saloon doors
 *   modern  the 10 m sport design: the cockpit sole behind the helm seats
 */
const DESIGN_DECK: Record<'main' | 'modern', { length: number; beam: number; rect: readonly [number, number, number, number]; y: number; board: Vec2 }> = {
  main: { length: 18, beam: 4.4, rect: [-1.6, 1.6, -6.9, -5.6], y: 1.8, board: [1.0, -6.2] },
  modern: { length: 10, beam: 3.4, rect: [-1.2, 1.2, -1.6, -1.0], y: 1.3, board: [0.8, -1.3] },
}

type YachtDeck = { areas: readonly DeckArea[]; board: Vec2; seat: { readonly at: Vec2; readonly facing: number }; camera: RideCameraProfile }

function yachtDeck(b: LuxuryBoat): YachtDeck {
  if (b.design === 'fly') {
    const k = b.length / FLY.length
    const kb = b.beam / FLY.beam
    if (k === 1 && kb === 1) return { areas: YACHT_AREAS, board: YACHT_BOARD as Vec2, seat: YACHT_SEAT, camera: YACHT_CAMERA }
    return {
      areas: YACHT_AREAS.map((a) => ({ x0: a.x0 * kb, x1: a.x1 * kb, z0: a.z0 * k, z1: a.z1 * k, y: a.y * k })),
      board: [YACHT_BOARD[0] * kb, YACHT_BOARD[1] * k],
      seat: { at: [0, YACHT_SEAT.at[1] * k], facing: 0 },
      camera: { ...YACHT_CAMERA, pivot: [0, YACHT_CAMERA.pivot[1] * k, YACHT_CAMERA.pivot[2] * k] },
    }
  }
  const d = DESIGN_DECK[b.design === 'main' ? 'main' : 'modern']
  const k = b.length / d.length
  const kb = b.beam / d.beam
  const [x0, x1, z0, z1] = d.rect
  const area: DeckArea = { x0: x0 * kb, x1: x1 * kb, z0: z0 * k, z1: z1 * k, y: d.y * k }
  const zMid = (area.z0 + area.z1) / 2
  return {
    areas: [area],
    board: [d.board[0] * kb, d.board[1] * k],
    seat: { at: [0, zMid], facing: 0 },
    camera: { ...YACHT_CAMERA, pivot: [0, area.y + 1.15, zMid + 0.4] },
  }
}

/** A trip yacht: her deck (`yachtDeck`), her two stops, her timetable (`./yachtTrip`). */
function makeYachtTrip(yacht: TripYacht): TripBoat {
  const state = makeYachtTripState(yacht)
  const b = yacht.boat
  const { areas, board, seat, camera } = yachtDeck(b)
  const deckY = areas[0].y
  let poseClock = 0
  /** Stepped-off spot: 1 m onto the pier past the fender gap, at her door station (opposite the landing's yacht gate and the jetty head's end). */
  const reach = b.beam / 2 + YACHT_FENDER + 1.0
  // At the jetty her PORT side lies against the head's end (yachtSite: quaySide
  // 1); at the Pappanji landing (bow west) her STARBOARD side lies against the pontoon's south face.
  const jettySide = 1 as const
  const landingSide = -1 as const
  const stops: readonly [TripStop, TripStop] = [
    {
      id: 'jetty',
      name: 'the Luxury jetty',
      door: [jettySide * board[0], board[1]],
      side: jettySide,
      stepOff: stepOffAt(yacht.jettyBerth, jettySide, reach, yacht.doorZ),
    },
    {
      id: 'landing',
      name: 'the Pappanji landing',
      door: [landingSide * board[0], board[1]],
      side: landingSide,
      stepOff: stepOffAt(yacht.landingBerth, landingSide, reach, yacht.doorZ),
    },
  ]
  return {
    id: (yacht.index === 0 ? 'yacht' : `yacht-${yacht.index + 1}`) as TripBoatId,
    kind: 'yacht',
    luxuryId: yacht.id,
    label: 'the yacht',
    stops,
    areas,
    halfLength: b.length / 2,
    halfBeam: b.beam / 2,
    sheer: areas[0].x1,
    poseAt(clock, out) {
      poseClock = clock
      tripYachtAt(yacht, clock, state)
      out.x = state.x
      out.z = state.z
      out.yaw = state.yaw
      out.docked = state.docked
      out.heading = state.phase === 'jetty' || state.phase === 'back' ? 0 : 1
      return out
    },
    nextDepartureAt: (clock) => tripYachtNextDepartureAt(yacht, clock),
    nextArrivalAt: (stop, clock) => tripYachtNextArrivalAt(yacht, stop, clock),
    seat,
    camera,
    // Her deck as drawn: the renderer sways her by `posedTrim` on the same
    // boat time her pose was last asked for (the ride always asks first).
    deckLift: (lx, lz) => posedDeckLift(b, poseClock, lx, deckY, lz),
    gateAt: (clock) => tripYachtGateAt(yacht, clock),
  }
}

/** The five trip yachts, in rotation order. */
export const YACHT_TRIPS: readonly TripBoat[] = TRIP_YACHTS.map(makeYachtTrip)
export const YACHT_TRIP: TripBoat = YACHT_TRIPS[0]

/** Every rideable boat. The ferry and the first yacht lead, as before. */
export const TRIP_BOATS: readonly TripBoat[] = [FERRY_TRIP, YACHT_TRIP, ...FERRY_TRIPS.slice(1), ...YACHT_TRIPS.slice(1)]

export function tripBoat(id: TripBoatId): TripBoat {
  return TRIP_BOATS.find((b) => b.id === id) ?? FERRY_TRIP
}

/** Still water both boats float on, world y (the same datum everywhere). */
export const TRIP_WATER_Y = LANDING_WATER_Y

/** World y of a deck area's floor. */
export function deckWorldY(area: DeckArea): number {
  return TRIP_WATER_Y + area.y
}

/**
 * The pill a rider sees (the E key gets them off, and only alongside):
 *   alongside  "Get off at the Pappanji landing · leaves for the Water Metro terminal in 0:45"
 *   under way  "On the Water Metro to the Pappanji landing · arriving in 1:05 · drag to look around"
 */
export function aboardLabel(boat: TripBoat, pose: TripPose, now: number): string {
  if (pose.docked >= 0) {
    const here = boat.stops[pose.docked]
    const next = boat.stops[1 - pose.docked]
    return `Get off at ${here.name} · leaves for ${next.name} in ${formatWait(boat.nextDepartureAt(now) - now)}`
  }
  const to = boat.stops[pose.heading]
  return `On ${boat.label} to ${to.name} · arriving in ${formatWait(boat.nextArrivalAt(pose.heading, now) - now)} · drag to look around`
}

/** Metres from a stop's pier spot inside which its prompt shows. */
export const BOARDING_RADIUS = 3.5

/**
 * The places people board at, each served by one or more boats: the terminal
 * (the ferry), the jetty (the five yachts), the Pappanji landing (all six).
 * ONE prompt per place, offering whichever boat is alongside NOW (else the
 * one that will be soonest), then the boat after it:
 *   "Board the yacht to the Luxury jetty · leaves in 0:42 · next: Water Metro in 1:00"
 */
export type BoardingPlace = {
  id: string
  x: number
  z: number
  radius: number
  /**
   * The open boarding edge, world [ax, az, bx, bz]: where it has one, the
   * prompt shows within `radius` of ANY point of it, so walking up to the
   * boat anywhere along the edge is enough (owner, 2026-12-25: "directly
   * enter the boat easily").
   */
  segment?: readonly [number, number, number, number]
  calls: { boat: TripBoat; stop: number }[]
}

/** Metres from a place's boarding edge inside which its prompt shows. */
export const BOARDING_EDGE_REACH = 3.5

/**
 * Each place's open boarding edge and how far from it the prompt reaches, by
 * stop id (`*Site` modules publish the edges). The terminal's edge runs down
 * the lane's centre line from the gangway's top to the boat, so it reaches
 * the full width of the opening in the pontoon's face either side of it.
 */
const BOARDING_EDGES: Record<string, { edge: readonly [number, number, number, number]; reach: number }> = {
  landing: { edge: LANDING_BOARDING_EDGE, reach: BOARDING_EDGE_REACH },
  terminal: { edge: WM_BOARDING_EDGE, reach: Math.max(BOARDING_EDGE_REACH, WM_BOARDING_HALF + 0.5) },
  jetty: { edge: JETTY_BOARDING_EDGE, reach: BOARDING_EDGE_REACH },
}

export function boardingPlaces(): BoardingPlace[] {
  const places: BoardingPlace[] = []
  for (const boat of TRIP_BOATS) {
    boat.stops.forEach((stop, index) => {
      let place = places.find((p) => p.id === stop.id)
      if (!place) {
        place = { id: stop.id, x: 0, z: 0, radius: BOARDING_RADIUS, calls: [] }
        places.push(place)
      }
      place.calls.push({ boat, stop: index })
    })
  }
  // Centred among its boats' step-off spots, and wide enough to reach each.
  for (const p of places) {
    const spots = p.calls.map((c) => c.boat.stops[c.stop].stepOff)
    p.x = spots.reduce((s, q) => s + q[0], 0) / spots.length
    p.z = spots.reduce((s, q) => s + q[1], 0) / spots.length
    p.radius = BOARDING_RADIUS + Math.max(...spots.map((q) => Math.hypot(q[0] - p.x, q[1] - p.z)))
    const open = BOARDING_EDGES[p.id]
    if (open) {
      p.segment = open.edge
      p.radius = open.reach
    }
  }
  return places
}

/** "Water Metro" / "Yacht", for "Yacht to the Luxury jetty · next boat in 0:50". */
function serviceName(boat: TripBoat): string {
  const name = boat.label.replace(/^the /, '')
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/**
 * The prompt at a place, and the boat E boards (null: nothing alongside):
 *   alongside  "Board the yacht to the Luxury jetty · leaves in 0:42 · next: Water Metro in 1:42"
 *   between    "Yacht to the Luxury jetty · next boat in 0:12 · then Yacht in 1:12"
 * (the prompt pill draws its own E key after the text.)
 */
export function placePrompt(place: BoardingPlace, now: number, scratch: TripPose): { label: string; boat: TripBoat | null } {
  // Alongside now: the one leaving soonest (all of them would do).
  let best: { boat: TripBoat; stop: number; at: number } | null = null
  for (const c of place.calls) {
    if (c.boat.poseAt(now, scratch).docked !== c.stop) continue
    const at = c.boat.nextDepartureAt(now)
    if (!best || at < best.at) best = { ...c, at }
  }
  // The next arrivals here (not counting the boat alongside), soonest first.
  let next: { boat: TripBoat; stop: number; at: number } | null = null
  let after: { boat: TripBoat; stop: number; at: number } | null = null
  for (const c of place.calls) {
    if (best && c.boat === best.boat) continue
    const at = c.boat.nextArrivalAt(c.stop, now)
    if (!next || at < next.at) {
      after = next
      next = { ...c, at }
    } else if (!after || at < after.at) after = { ...c, at }
  }
  if (best) {
    const to = best.boat.stops[1 - best.stop].name
    const then = next ? ` · next: ${serviceName(next.boat)} in ${formatWait(next.at - now)}` : ''
    return { label: `Board ${best.boat.label} to ${to} · leaves in ${formatWait(best.at - now)}${then}`, boat: best.boat }
  }
  if (!next) return { label: '', boat: null }
  const to = next.boat.stops[1 - next.stop].name
  const then = after ? ` · then ${serviceName(after.boat)} in ${formatWait(after.at - now)}` : ''
  return { label: `${serviceName(next.boat)} to ${to} · next boat in ${formatWait(next.at - now)}${then}`, boat: null }
}

/** "1:05". */
export function formatWait(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${m}:${r < 10 ? '0' : ''}${r}`
}
