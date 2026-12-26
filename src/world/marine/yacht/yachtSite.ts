/**
 * THE LUXURY BERTHS at the jetty, as a contract: which boats lie where, how big
 * they are and how deep they sit. No three.js, so the placement can be checked
 * in plain Node (`tests/unit/luxuryYacht.test.ts`).
 *
 * FIVE BOATS (owner, 2026-12-25: "yachts need 5 or 6"), three designs after
 * the owner's reference photos, kept original -- no make, no logo -- and two
 * repainted, resized variants. The pier cannot grow (it ends at x <= 78), so
 * they lie the way a real marina packs them: alongside every free face, and
 * two on swinging moorings in the open water up-frame of the show berth.
 *
 *   main       18 m   design `main` (photo 46, "exactly this, in white"):
 *                     all-white flybridge -- three long dark hull windows,
 *                     thin rub line, wraparound dark glazing, raked screen,
 *                     hardtop on slim posts, radar arch with two domes and a
 *                     mast, orange lifebuoy, cream bow sunpads. `head-north`,
 *                     the show berth along the up-frame (left) face.
 *   flybridge  15 m   design `fly` (photo 38): white flybridge, long dark hull
 *                     window band, bimini top. Across the head's SEAWARD END,
 *                     bow up-frame. The boat-trips module (`marine/trips`)
 *                     sails her to the beach landing via `setLuxuryBoatPose`.
 *   modern   13.5 m   design `modern` (photo 39): angular light-grey hull,
 *                     black glazing, teak swim platform and aft deck, cream
 *                     pads, open cockpit (hardtop removed). On a buoy 3 m off the main.
 *   cruiser  12.5 m   design `fly`, navy topsides under a white sheer band. On
 *                     a buoy one row further out.
 *   sport      10 m   design `modern`, navy and white. In the pocket of water
 *                     down-frame of the forecourt, alongside its south face.
 *
 * WHY NONE OF THEM USES THE PONTOON. Its two faces are the fleet's boarding
 * berths (`jetty/fleetBerths.ts`): `pontoon-south` is where `BOAT_LANES[3]`
 * brings its launches alongside every few minutes, and `pontoon-north` is the
 * basin between head and pontoon. The flybridge stops at the head's down-frame
 * edge (t = -5.5), so the basin mouth stays open; the sport yacht lies west of
 * the gangway, 10 m up-frame of the launches' berth with the pontoon between.
 * The moored pair stay 6 m short of the canal's south edge (z = -145).
 *
 * LOCAL AXES are the fleet's (`boats/boatModel.ts`): +z the bow, +x port,
 * y = 0 the WATERLINE, z = 0 amidships.
 */

import {
  APRON_HALF_WIDTH,
  BERTHS,
  DECK_Y,
  HEAD_S1,
  JETTY_BOLLARDS,
  WATER_Y,
  fromJettyFrame,
  toJettyFrame,
  type Berth,
  type Vec2,
} from '../jetty/jettySite'

export type LuxuryBoatId = 'main' | 'flybridge' | 'modern' | 'cruiser' | 'sport'

/** Which model she is built from (`yachtGeometry`), and how she is painted. */
export type LuxuryDesign = 'main' | 'fly' | 'modern'
export type LuxuryPaint = 'white' | 'grey' | 'navy'

export type LuxuryBoat = {
  readonly id: LuxuryBoatId
  readonly design: LuxuryDesign
  readonly paint: LuxuryPaint
  /** Which quay face she lies against, or `buoy` for a swinging mooring. */
  readonly face: 'head-north' | 'head-end' | 'forecourt-south' | 'buoy'
  /** Overall hull length, transom to stem, metres (swim platform not counted). */
  readonly length: number
  /** Widest beam, at the sheer, metres. */
  readonly beam: number
  /** Keel below the waterline, metres: the design's, scaled with her length. */
  readonly draught: number
  /** Highest point above the waterline, metres. */
  readonly airDraft: number
  /** Fender between hull and quay face, metres. */
  readonly fender: number
  /** Hull centre in the jetty frame (s, t). */
  readonly frame: Vec2
  /** Hull centreline, world x/z. */
  readonly centre: Vec2
  /** World yaw for a local +z bow (three's rotation about +y). */
  readonly yaw: number
  /** Which local side touches the quay: +1 port, -1 starboard. */
  readonly quaySide: 1 | -1
  /** World points on the quay her stern and bow lines go to [x, y, z] (none on a buoy). */
  readonly lines: readonly (readonly [number, number, number])[]
  /** Bob limits, metres / radians. */
  readonly bob: { readonly heave: number; readonly roll: number; readonly pitch: number }
  /** Phase of her idle roll, radians, so they never rock in step. */
  readonly phase: number
}

/** The show berth the main yacht lies at. Throws at import if the jetty ever drops it. */
export const YACHT_BERTH: Berth = (() => {
  const berth = BERTHS.find((b) => b.id === 'head-north')
  if (!berth) throw new Error('[yacht] the jetty no longer publishes head-north')
  return berth
})()

/** World direction for a unit (s, t) direction. */
function frameDir(ds: number, dt: number): Vec2 {
  const a = fromJettyFrame(0, 0)
  const b = fromJettyFrame(ds, dt)
  return [b[0] - a[0], b[1] - a[1]]
}

function boat(
  spec: Omit<LuxuryBoat, 'centre' | 'yaw' | 'lines'> & {
    readonly bowFrame: Vec2
    readonly lineFrame: readonly Vec2[]
  },
): LuxuryBoat {
  const bow = frameDir(spec.bowFrame[0], spec.bowFrame[1])
  const { bowFrame: _bow, lineFrame, ...rest } = spec
  return {
    ...rest,
    centre: fromJettyFrame(spec.frame[0], spec.frame[1]),
    yaw: Math.atan2(bow[0], bow[1]),
    lines: lineFrame.map((p) => {
      const w = fromJettyFrame(p[0], p[1])
      return [w[0], DECK_Y + 0.3, w[1]] as const
    }),
  }
}

/** Head bollards (the deck-level ones) in s order: the main yacht's lines. */
const HEAD_BOLLARDS_S = JETTY_BOLLARDS.filter((b) => b.y === DECK_Y)
  .map((b) => toJettyFrame(b.x, b.z))
  .sort((a, b) => a[0] - b[0])

const MAIN_LENGTH = 18
const MAIN_BEAM = 4.4
const FLY_LENGTH = 15
const FLY_BEAM = 4
const SPORT_LENGTH = 10
const SPORT_BEAM = 3.4
const MODERN_LENGTH = 13.5
const MODERN_BEAM = 4
const CRUISER_LENGTH = 12.5
const CRUISER_BEAM = 3.6

export const LUXURY_BOATS: readonly LuxuryBoat[] = [
  boat({
    id: 'main',
    design: 'main',
    paint: 'white',
    face: 'head-north',
    length: MAIN_LENGTH,
    beam: MAIN_BEAM,
    draught: 1.1,
    airDraft: 7.3,
    fender: 0.45,
    // 0.75 m aft of the face's midpoint (s 15.75), so her stem stands 1.95 m
    // clear of the flybridge lying across the head's end. Stern at s = 6, the
    // face's own start; the swim platform reaches back over the forecourt's
    // up-frame water to x 56.5, 1.9 m short of the bank.
    frame: [15, APRON_HALF_WIDTH + 0.45 + MAIN_BEAM / 2],
    bowFrame: [1, 0],
    quaySide: -1,
    lineFrame: [
      [HEAD_BOLLARDS_S[0][0], HEAD_BOLLARDS_S[0][1]],
      [HEAD_BOLLARDS_S[HEAD_BOLLARDS_S.length - 1][0], HEAD_BOLLARDS_S[HEAD_BOLLARDS_S.length - 1][1]],
    ],
    bob: { heave: 0.1, roll: 0.012, pitch: 0.006 },
    phase: 0,
  }),
  boat({
    id: 'flybridge',
    design: 'fly',
    paint: 'white',
    face: 'head-end',
    length: FLY_LENGTH,
    beam: FLY_BEAM,
    draught: 1.05,
    airDraft: 6.5,
    fender: 0.45,
    // Across the head's seaward end, t -5.5 .. 9.5: her stern stops 0.5 m
    // short of the head's down-frame corner (the basin mouth stays open) and
    // her bow runs out past the up-frame corner, abeam the main yacht's stem.
    // Hull to x 81.95: 1.95 m past column L's edge, in open water.
    frame: [HEAD_S1 + 0.45 + FLY_BEAM / 2, 2],
    bowFrame: [0, 1],
    quaySide: 1,
    lineFrame: [
      [HEAD_S1 - 0.3, -5.4],
      [HEAD_S1 - 0.3, APRON_HALF_WIDTH - 0.4],
    ],
    bob: { heave: 0.1, roll: 0.016, pitch: 0.008 },
    phase: 2.1,
  }),
  boat({
    id: 'sport',
    design: 'modern',
    paint: 'navy',
    face: 'forecourt-south',
    length: SPORT_LENGTH,
    beam: SPORT_BEAM,
    draught: 0.85,
    airDraft: 3.4,
    fender: 0.4,
    // s 4.4 .. 14.4: stern 1.6 m off the bank (x 56.4), stem 1.1 m short of
    // the gangway (s 15.5). The neck between s 10 and 13.5 is stepped in to
    // t = -3, so over that stretch she lies off open water, not a deck edge.
    frame: [9.4, -(APRON_HALF_WIDTH + 0.4 + SPORT_BEAM / 2)],
    bowFrame: [1, 0],
    quaySide: 1,
    lineFrame: [
      [5.2, -(APRON_HALF_WIDTH - 0.3)],
      [14.2, -(APRON_HALF_WIDTH - 0.3)],
    ],
    bob: { heave: 0.12, roll: 0.022, pitch: 0.01 },
    phase: 4.0,
  }),
  boat({
    id: 'modern',
    design: 'modern',
    paint: 'grey',
    face: 'buoy',
    length: MODERN_LENGTH,
    beam: MODERN_BEAM,
    draught: 1.15,
    airDraft: 4.3, // hardtop removed 2026-12-26: radar dome on the deckhouse is her top
    fender: 0,
    // t 13.8 .. 17.8 (2.95 m outside the main yacht's port side), s 5.75 ..
    // 19.25 (x 57.75 .. 71.25), bow seaward to a buoy.
    frame: [12.5, 15.8],
    bowFrame: [1, 0],
    quaySide: -1,
    lineFrame: [],
    bob: { heave: 0.12, roll: 0.018, pitch: 0.009 },
    phase: 1.2,
  }),
  boat({
    id: 'cruiser',
    design: 'fly',
    paint: 'navy',
    face: 'buoy',
    length: CRUISER_LENGTH,
    beam: CRUISER_BEAM,
    draught: 0.875,
    airDraft: 5.5,
    fender: 0,
    // t 20.7 .. 24.3 (z down to -138.75, 6.25 m short of the canal's edge),
    // s 4.75 .. 17.25 (x 56.75 .. 69.25), bow seaward to a buoy. Her buoy
    // stays west of x 76 and 8 m off (79.95, -140): x 76..86 north of the
    // head is the trip boat's lane and pivot.
    frame: [11, 22.5],
    bowFrame: [1, 0],
    quaySide: -1,
    lineFrame: [],
    bob: { heave: 0.12, roll: 0.02, pitch: 0.01 },
    phase: 3.3,
  }),
]

/** The boat the boat-trips module sails to the beach landing. */
export const TRIP_BOAT_ID: LuxuryBoatId = 'flybridge'

export function luxuryBoat(id: LuxuryBoatId): LuxuryBoat {
  const found = LUXURY_BOATS.find((b) => b.id === id)
  if (!found) throw new Error(`[yacht] no luxury boat ${id}`)
  return found
}

/* ---- the show yacht, under the names the rest of the build already uses --- */

const MAIN = luxuryBoat('main')

/** The 18 m main yacht at `head-north`. */
export const YACHT = {
  length: MAIN.length,
  beam: MAIN.beam,
  draught: MAIN.draught,
  fender: MAIN.fender,
  airDraft: MAIN.airDraft,
} as const

export const YACHT_CENTRE: Vec2 = MAIN.centre
export const YACHT_YAW = MAIN.yaw

/** Still-water world y every boat's local y = 0 (the waterline) sits on. */
export const YACHT_WATERLINE_Y = WATER_Y

/* -------------------------------------------------------------- frames --- */

/** World [x, z] for a point in a boat's local frame (x port, z bow). */
export function boatToWorld(b: LuxuryBoat, x: number, z: number): Vec2 {
  const s = Math.sin(b.yaw)
  const c = Math.cos(b.yaw)
  return [b.centre[0] + x * c + z * s, b.centre[1] - x * s + z * c]
}

/** Local [x, y, z] for a world point, y measured from the still waterline. */
export function worldToBoat(b: LuxuryBoat, x: number, y: number, z: number): [number, number, number] {
  const s = Math.sin(b.yaw)
  const c = Math.cos(b.yaw)
  const dx = x - b.centre[0]
  const dz = z - b.centre[1]
  return [dx * c - dz * s, y - WATER_Y, dx * s + dz * c]
}

/** Hull rectangle as world corners [stern-port, bow-port, bow-stbd, stern-stbd]. */
export function boatFootprint(b: LuxuryBoat): readonly Vec2[] {
  const h = b.length / 2
  const w = b.beam / 2
  return [boatToWorld(b, w, -h), boatToWorld(b, w, h), boatToWorld(b, -w, h), boatToWorld(b, -w, -h)]
}

/** True when a world point is inside one boat's hull rectangle grown by `pad`. */
export function inBoatFootprint(b: LuxuryBoat, x: number, z: number, pad = 0): boolean {
  const [lx, , lz] = worldToBoat(b, x, 0, z)
  return Math.abs(lz) <= b.length / 2 + pad && Math.abs(lx) <= b.beam / 2 + pad
}

/** The main yacht's footprint (kept under its old name). */
export const YACHT_FOOTPRINT: readonly Vec2[] = boatFootprint(MAIN)

/**
 * True when a world point is inside ANY luxury hull grown by `pad`. The
 * breakwater reads this to keep its stones off every moored boat.
 */
export function inYachtFootprint(x: number, z: number, pad = 0): boolean {
  for (const b of LUXURY_BOATS) if (inBoatFootprint(b, x, z, pad)) return true
  return false
}

/** A boat's extent in the jetty frame: [s0, s1, t0, t1]. */
export function boatJettyExtent(b: LuxuryBoat): readonly [number, number, number, number] {
  let s0 = Infinity
  let s1 = -Infinity
  let t0 = Infinity
  let t1 = -Infinity
  for (const corner of boatFootprint(b)) {
    const [s, t] = toJettyFrame(corner[0], corner[1])
    s0 = Math.min(s0, s)
    s1 = Math.max(s1, s)
    t0 = Math.min(t0, t)
    t1 = Math.max(t1, t)
  }
  return [s0, s1, t0, t1]
}

/** The main yacht's extent in the jetty frame (kept under its old name). */
export function yachtJettyExtent(): readonly [number, number, number, number] {
  return boatJettyExtent(MAIN)
}

/**
 * Calm water over the luxury berths, read by `water/calm.ts` into the water
 * shader and the CPU float height alike: centred off the show berth, reaching
 * every hull, so the moored boats ride a near-flat sea beside fixed piles.
 */
export const LUXURY_CALM = (() => {
  const c = fromJettyFrame(15, 8)
  return { x: c[0], z: c[1], r: 17, fade: 10 }
})()

/** How far ahead of her stem a moored boat's buoy floats, metres. */
export const BUOY_AHEAD = 2.5

/** World [x, z] of a buoy boat's mooring buoy, or null for a boat at the quay. */
export function boatBuoy(b: LuxuryBoat): Vec2 | null {
  return b.face === 'buoy' ? boatToWorld(b, 0, b.length / 2 + BUOY_AHEAD) : null
}

/* ------------------------------------------------------- trips / pose --- */

/**
 * A pose another module can put a luxury boat in -- the boat-trips module
 * (`marine/trips`) sails the flybridge between the jetty and the beach
 * landing. World metres; `yaw` is three's rotation about +y for a local +z bow
 * (as `LuxuryBoat.yaw`). `y` is the waterline's world y; omitted, the renderer
 * floats her on the swell at (x, z) as it does at the berth.
 */
export type LuxuryBoatPose = {
  x: number
  z: number
  yaw: number
  y?: number
  /** Alongside and made fast: her mooring lines and fenders are shown. */
  moored?: boolean
  /** Her boarding gates: how far open (0 shut, 1 fully open), and which side (+1 port, -1 starboard). */
  gate?: number
  gateSide?: 1 | -1
}

/**
 * A boat SAILED by the trips (posed) holds her waterline and only sways a
 * little, as a pure function of the shared boat time `t` -- never of the
 * swell under her, which at 10 m/s changes faster than the eye can follow and
 * shook her a couple of centimetres a frame against the people on her deck.
 * The rider's deck height (`trips/tripBoats` `deckLift`) is the same function,
 * so feet and deck move together exactly.
 */
export const POSED_PITCH = 0.003
export const POSED_ROLL = 0.006

/** Her pitch (x, positive dips the bow) and roll (z, positive lifts port) at boat time `t`. */
export function posedTrim(b: LuxuryBoat, t: number, out: { pitch: number; roll: number }): { pitch: number; roll: number } {
  out.pitch = POSED_PITCH * Math.sin(t * 0.5 + b.phase)
  out.roll = POSED_ROLL * Math.sin(t * 0.37 + b.phase * 1.7)
  return out
}

const trimScratch = { pitch: 0, roll: 0 }

/**
 * How far a deck point (boat-local x, y over the waterline, z) stands above
 * where it would on an even keel at boat time `t`, metres: the bone's YXZ
 * rotation (yaw, then pitch about x, then roll about z) applied to it.
 */
export function posedDeckLift(b: LuxuryBoat, t: number, lx: number, ly: number, lz: number): number {
  const { pitch, roll } = posedTrim(b, t, trimScratch)
  return (lx * Math.sin(roll) + ly * Math.cos(roll)) * Math.cos(pitch) - lz * Math.sin(pitch) - ly
}

/**
 * THE BOARDING GATES: on each side of every luxury boat, the stretch of
 * bulwark and rail beside her boarding station is a separate gate that slides
 * open (along the boat, outboard of the fixed bulwark) when she is made fast,
 * so the side people step off through is visibly open. Two runs a side on the
 * flybridges (the sun deck's, where trip riders ride, and the cockpit's), one
 * on the others. Animated by a bone per side (`LuxuryYacht`): no geometry is
 * rebuilt, nothing recompiles.
 *
 * `slide` is how far the gate travels along the boat when fully open, local
 * metres (+ forward), and `out` how far it first steps outboard to clear the
 * fixed bulwark it slides past; the boat's own scale is applied by the caller.
 */
export const GATE_OPEN_SECONDS = 1.5
export const GATE_CLOSE_BEFORE = 2

/**
 * How far open a boat's gates are, from how long she has lain alongside
 * (`since`, seconds) and how long until she leaves (`until`): opening over
 * `GATE_OPEN_SECONDS` once made fast, open through the dwell, shut again
 * `GATE_CLOSE_BEFORE` s before she casts off. 0 under way.
 */
export function gateOpenness(since: number, until: number): number {
  if (!(since >= 0) || !(until >= 0)) return 0
  const opening = since / GATE_OPEN_SECONDS
  const closing = (until - GATE_CLOSE_BEFORE) / GATE_OPEN_SECONDS
  const k = Math.max(0, Math.min(1, opening, closing))
  return k * k * (3 - 2 * k)
}

const poseOverrides = new Map<LuxuryBoatId, LuxuryBoatPose>()

/**
 * Drive a boat (call every frame while she moves; the object may be reused and
 * mutated in place), or pass `null` to hand her back to her berth. While a
 * pose is set her mooring lines and fenders are hidden.
 */
export function setLuxuryBoatPose(id: LuxuryBoatId, pose: LuxuryBoatPose | null): void {
  if (pose) poseOverrides.set(id, pose)
  else poseOverrides.delete(id)
}

/** The pose a boat has been put in, or undefined when she lies at her berth. */
export function luxuryBoatPose(id: LuxuryBoatId): LuxuryBoatPose | undefined {
  return poseOverrides.get(id)
}

/**
 * The flybridge's walkable decks in her LOCAL frame (+z bow, +x port, y from
 * the waterline), matching `yachtGeometry.flybridgeYacht`. Rects are
 * [x0, x1, z0, z1] at height `y`. `board` is where people step on and off:
 * the middle of the swim platform's aft edge.
 */
export const FLYBRIDGE_DECK = {
  /*
   * Clear floor, no furniture inside either rect: the cockpit's settee is aft
   * of z -6.7 and its bulwarks outboard of x +-1.64; the swim platform is
   * bare teak. The platform is 1.14 m below the cockpit with no steps
   * modelled, so treat them as two standing zones. The saloon is a solid
   * block (no interior) and is not walkable. Headroom over the cockpit: the
   * flybridge slab's underside is at y 3.45, 1.9 m over the sole. (Trip
   * riders no longer use the cockpit: they ride on `sunDeck` below.)
   */
  cockpit: { y: 1.55, rect: [-1.5, 1.5, -6.7, -4.0] as const },
  swimPlatform: { y: 0.41, rect: [-1.6, 1.6, -8.65, -7.55] as const },
  board: [0, 0.41, -8.4] as const,
  /*
   * THE SUN DECK, up on the flybridge: where trip riders ride, in the open
   * with the whole world around them. Its floor is the fly slab's top
   * (y 3.45 + 0.15). Rects are the BODY CENTRE's room, i.e. every piece of
   * furniture and the bulwarks already less a 0.25-0.3 m body radius:
   *
   *   open deck   between the aft settee (front face z -4.9) and the helm
   *               bench (aft face z -2.3), bulwark to bulwark (inner face
   *               x +-1.82). No furniture in it, no canvas over it: the
   *               bimini starts at z -2.7.
   *   port way    past the bench's port end (x 0.4) up beside the helm seat
   *               (x 0.1..1.0 from z -1.35).
   *   stbd way    past the bench's starboard end (x -0.8) up to the console
   *               (aft face z -0.6).
   *
   * `board` is where a boarding rider is put: mid open deck, a step toward
   * the pier side at each stop (the trip module mirrors x).
   */
  sunDeck: {
    y: 3.6,
    rects: [
      [-1.45, 1.45, -4.6, -2.6],
      [0.75, 1.45, -2.6, -1.6],
      [-1.45, -1.05, -2.6, -0.9],
    ] as const,
    board: [1.0, -4.1] as const,
  },
} as const
