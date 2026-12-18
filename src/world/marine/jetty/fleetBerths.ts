/**
 * The jetty's berths, in the shape the FLEET asked for.
 *
 * `boats/berth.ts` publishes a registry and says, in its own header, that
 * "whoever builds the jetty calls `publishBerths('jetty', [...])` from an
 * effect on mount". This is that call's payload — and it is a separate file
 * from `jettySite.ts` on purpose: the site module must stay importable from a
 * plain Node script, and the boats directory is a large tree of three.js
 * components that a verification script has no business loading.
 *
 * THE TWO CONTRACTS DESCRIBE DIFFERENT THINGS, which is why this adapter has
 * to exist rather than one module simply exporting the other's type:
 *
 *   `jettySite.Berth`   a QUAY FACE — two end points, which side the water is
 *                       on, how long the face is. A property of the structure.
 *   `boats/berth.Berth` a CALL POINT — where one hull's midships comes to rest,
 *                       what yaw it lies on, which of its sides touches. A
 *                       property of a boat visiting the structure.
 *
 * Deriving the second from the first is four lines of trigonometry, and doing
 * it here once means the fleet never has to know which way round this pier is.
 *
 * ONLY BOARDING BERTHS ARE PUBLISHED. `head-north` is a mooring face 2.4 m over
 * the water; the fleet's own `stepRefusal` would refuse every craft at it, and
 * publishing a berth whose only possible outcome is a refusal line in the
 * console is worse than not publishing it. It stays in `BERTHS` so that a
 * module wanting a yacht to lie alongside can find it.
 */

import type { Berth as FleetBerth } from '../boats/berth'
import { BERTHS, type Berth as QuayFace } from './jettySite'

/** Midpoint of a quay face. */
function midpoint(face: QuayFace): [number, number] {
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
 * away from the water the deck is to port.
 */
function touchingSide(face: QuayFace): 'port' | 'starboard' {
  const portX = face.bow[1]
  const portZ = -face.bow[0]
  const towardsDeck = -portX * face.waterSide[0] - portZ * face.waterSide[1]
  return towardsDeck > 0 ? 'port' : 'starboard'
}

/**
 * The jetty's boarding berths as the fleet's registry wants them.
 *
 * Built fresh on each call and never cached: it is called once per mount, and a
 * cache here would be a stale berth after a re-seat — exactly the ghost the
 * registry's own comment warns about.
 */
export function jettyFleetBerths(): FleetBerth[] {
  const out: FleetBerth[] = []
  for (const face of BERTHS) {
    if (!face.boarding) continue
    const mid = midpoint(face)
    out.push({
      key: `jetty-${face.id}`,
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
    })
  }
  return out
}
