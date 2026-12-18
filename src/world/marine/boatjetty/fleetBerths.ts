/**
 * This jetty's quay faces, in the shape the FLEET asked for — and the reason
 * none of them is handed over.
 *
 * `boats/berth.ts` publishes a registry and says, in its own header, that
 * "whoever builds the jetty calls `publishBerths('jetty', [...])` from an
 * effect on mount". `marine/jetty/fleetBerths.ts` is that call for the big
 * pier. This is the same adapter for the bridge-foot jetty, written the same
 * way and with the same trigonometry, so that whoever frees a mooring here
 * does not have to invent the wiring.
 *
 * ---------------------------------------------------------------------------
 * NOTHING IS REGISTERED TODAY, AND THAT IS A DECISION, NOT AN OMISSION.
 *
 * All three faces have one of this module's own MOORED boats lying on them —
 * the client asked for "two or three moored passenger boats", and they are
 * static hulls, because the one the client also asked players to walk onto has
 * to have a fixed walking surface and the fleet's hulls move.
 *
 * The fleet knows nothing about static hulls. `sailing.ts` avoids other FLEET
 * boats; a call point published here would steer a tour launch into a moored
 * one, and the launch would lie exactly where the ferry already is. So
 * `boatJettyFleetBerths()` filters on `vacant`, every face is `vacant: false`,
 * and the fleet is told nothing.
 *
 * WORTH KNOWING FOR WHOEVER OWNS THE FLEET, because the obvious next move does
 * not work on its own. `composition.BOAT_LANES[0]` runs the channel centreline
 * at z = -158, which is the nearest lane to this jetty, and it passes the
 * nearest of these three call points by 31.05 m — measured, in
 * `boatJetty.test.ts`'s own terms. A lane calls at a berth when it passes
 * within `standOff + ACCEPTABLE_SET`, which here is 1.6 + 9 = 10.6 m. So even
 * freeing a mooring and flipping its `vacant` flag would NOT give the boats
 * somewhere to stop: the lane would have to come in as well, and lane 0 is the
 * channel, which it cannot leave without going aground.
 *
 * That is better than the pier's position, not worse — it publishes two berths
 * that no lane passes within 202 m of — but it is the same shape of problem,
 * and the fix is the same one its own header asks for: a spur off the lane,
 * ending at `BerthFace.entry`. These faces' entries are 40 m square off each
 * quay in genuinely open backwaters, with no basin to foul, so a spur CAN be
 * drawn to them. That drawing is the fleet's to do, not this module's.
 */

import type { Berth as FleetBerth } from '../boats/berth'
import { BERTH_FACES, type BerthFace } from './boatJettySite'

/** Midpoint of a quay face. */
function midpoint(face: BerthFace): [number, number] {
  return [
    (face.face[0][0] + face.face[1][0]) / 2,
    (face.face[0][1] + face.face[1][1]) / 2,
  ]
}

/**
 * Which side of the hull touches the deck.
 *
 * The fleet's convention is forward = (sin h, cos h), so with +y up the hull's
 * PORT hand is 90 degrees to the left of forward, which in this frame (+x east,
 * +z south) is (fz, -fx). The deck lies opposite the water, so if port points
 * away from the water the deck is to port. Character for character the same
 * derivation the pier's adapter makes, because it is the same convention.
 */
function touchingSide(face: BerthFace): 'port' | 'starboard' {
  const portX = face.bow[1]
  const portZ = -face.bow[0]
  const towardsDeck = -portX * face.waterSide[0] - portZ * face.waterSide[1]
  return towardsDeck > 0 ? 'port' : 'starboard'
}

/** One quay face as a fleet call point. Exported so it can be tested on its own. */
export function toFleetBerth(face: BerthFace): FleetBerth {
  const mid = midpoint(face)
  return {
    key: `boat-jetty-${face.id}`,
    // Midships, not the face: offset into the water by the berth's own
    // stand-off, which is where the fleet expects to find the hull's centre.
    x: mid[0] + face.waterSide[0] * face.standOff,
    z: mid[1] + face.waterSide[1] * face.standOff,
    heading: Math.atan2(face.bow[0], face.bow[1]),
    side: touchingSide(face),
    deckY: face.edgeY,
    length: face.maxLength,
    clearWater: face.maxBeam,
    standOff: face.standOff,
    dwell: face.dwell,
  }
}

/**
 * The faces that are free for an arriving boat AND that a passenger could
 * cross. Empty today; see the header.
 *
 * Built fresh on each call and never cached, for the same reason the pier's is:
 * a cache here would be a stale berth after a re-seat, which is exactly the
 * ghost the registry's own comment warns about.
 */
export function boatJettyFleetBerths(): FleetBerth[] {
  return BERTH_FACES.filter((face) => face.vacant && face.boarding).map(toFleetBerth)
}
