/**
 * THE SHOW YACHT at the luxury jetty, as a contract: where she lies, how big
 * she is, and how deep she sits. No three.js, so the placement can be checked
 * in plain Node (`tests/unit/luxuryYacht.test.ts`).
 *
 * WHY `head-north` AND NOT THE PONTOON. The pontoon's two faces are the fleet's
 * boarding berths: `jetty/fleetBerths.ts` publishes `pontoon-south` and
 * `pontoon-north`, and the jetty loop (`BOAT_LANES[3]`) brings three launches
 * alongside `pontoon-south` every few minutes. A yacht moored there for good
 * would sit in the launches' berth. `head-north` is the jetty contract's own
 * "show berth: a yacht lies alongside here under the lamps" -- mooring only,
 * never published to the fleet, 18 m of face on the head's up-frame side. So
 * she lies there permanently and nothing that moves ever needs that water.
 *
 * LOCAL AXES are the fleet's (`boats/boatModel.ts`): +z the bow, +x port,
 * y = 0 the WATERLINE, z = 0 amidships.
 */

import {
  BERTHS,
  WATER_Y,
  berthHullCentre,
  toJettyFrame,
  type Berth,
  type Vec2,
} from '../jetty/jettySite'

/** The berth she lies at. Throws at import if the jetty ever drops it. */
export const YACHT_BERTH: Berth = (() => {
  const berth = BERTHS.find((b) => b.id === 'head-north')
  if (!berth) throw new Error('[yacht] the jetty no longer publishes head-north')
  return berth
})()

/** A 22 m motor yacht: the most the head-north face takes (`maxLength`). */
export const YACHT = {
  /** Overall length, transom to stem, metres. */
  length: 22,
  /** Widest beam, at the sheer, metres. */
  beam: 5.4,
  /** Keel below the waterline, metres. */
  draught: 1.25,
  /** Fender between hull and quay face, metres. */
  fender: 0.45,
  /** Top of the radar dome above the waterline, metres. */
  airDraft: 7.1,
} as const

/** Hull centreline, world x/z: the face plus half the beam plus the fender. */
export const YACHT_CENTRE: Vec2 = berthHullCentre(YACHT_BERTH, YACHT.beam, YACHT.fender)

/**
 * World yaw for a local +z bow pointing along the berth's `bow`. With three's
 * rotation about +y, local +z maps to (sin yaw, cos yaw).
 */
export const YACHT_YAW = Math.atan2(YACHT_BERTH.bow[0], YACHT_BERTH.bow[1])

/** Still-water world y her local y = 0 (the waterline) sits on. */
export const YACHT_WATERLINE_Y = WATER_Y

/** Bob limits, metres / radians: a 22 m hull on a mooring barely moves. */
export const YACHT_BOB = { heave: 0.12, roll: 0.012, pitch: 0.006 } as const

/** Hull footprint as world corners [stern-port, bow-port, bow-stbd, stern-stbd]. */
export const YACHT_FOOTPRINT: readonly Vec2[] = (() => {
  const fx = Math.sin(YACHT_YAW)
  const fz = Math.cos(YACHT_YAW)
  // Port = local +x, which three's rotation maps to (cos yaw, -sin yaw).
  const px = fz
  const pz = -fx
  const h = YACHT.length / 2
  const w = YACHT.beam / 2
  const at = (along: number, side: number): Vec2 => [
    YACHT_CENTRE[0] + fx * along + px * side,
    YACHT_CENTRE[1] + fz * along + pz * side,
  ]
  return [at(-h, w), at(h, w), at(h, -w), at(-h, -w)]
})()

/** True when a world point is inside the hull's rectangle grown by `pad`. */
export function inYachtFootprint(x: number, z: number, pad = 0): boolean {
  const dx = x - YACHT_CENTRE[0]
  const dz = z - YACHT_CENTRE[1]
  const fx = Math.sin(YACHT_YAW)
  const fz = Math.cos(YACHT_YAW)
  const along = dx * fx + dz * fz
  const side = dx * fz - dz * fx
  return Math.abs(along) <= YACHT.length / 2 + pad && Math.abs(side) <= YACHT.beam / 2 + pad
}

/** The yacht's extent in the jetty frame: [s0, s1, t0, t1]. */
export function yachtJettyExtent(): readonly [number, number, number, number] {
  let s0 = Infinity
  let s1 = -Infinity
  let t0 = Infinity
  let t1 = -Infinity
  for (const corner of YACHT_FOOTPRINT) {
    const [s, t] = toJettyFrame(corner[0], corner[1])
    s0 = Math.min(s0, s)
    s1 = Math.max(s1, s)
    t0 = Math.min(t0, t)
    t1 = Math.max(t1, t)
  }
  return [s0, s1, t0, t1]
}
