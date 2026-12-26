/**
 * The festival's camera-collision table, derived from the survey tables rather
 * than typed out again. Every number here comes from `veli/park/site` or
 * `veli/dj/danceZone`; if the fort moves, this moves with it.
 *
 * Read-only imports: nothing in this file touches another agent's module.
 */

import {
  CANOPIES,
  EQUIPMENT,
  FORT,
  RAIN_TREE_AT,
  TREE,
} from '../../veli/park/site'
import {
  RIG_FOOTPRINT_OBB,
  RIG_MAX_HEIGHT,
  SPEAKER_STACKS,
} from '../../veli/dj/danceZone'
import { SPEAKER_TOWER_OBBS, SPEAKER_TOWER_TOP } from '../../veli/dj/speakerSite'
import type { CameraBox, CameraCylinder, CameraPrism, ObstacleSet } from './obstacles'
import { rotatedRectBounds } from './obstacles'

/**
 * How high the fort's core reaches: the tallest deck, plus the eaves clearance
 * over it, plus the roof rise. 2.4 + 1.95 + 0.95 = 5.3 m.
 */
const FORT_CORE_TOP =
  Math.max(...FORT.towers.map((tower) => tower.deck)) + FORT.roofClear + FORT.roofRise

/**
 * The tube-slide corridors are only as tall as the chute that runs down them,
 * which leaves its tower deck and flattens out at ankle height. Taking the
 * entry deck plus the tube's own diameter is a tight, honest ceiling — using
 * FORT_CORE_TOP here would wall off five metres of air either side of the fort
 * and have the camera dive for no reason.
 */
function corridorTop(index: number): number {
  const tube = FORT.tubes[index]
  if (!tube) return 1.5
  const tower = FORT.towers[tube.tower]
  return (tower ? tower.deck : 1.6) + tube.radius * 2
}

/** Heights of each of the three plan rectangles in `FORT.obstacles`. */
const FORT_RECT_TOPS = [FORT_CORE_TOP, corridorTop(0), corridorTop(1)]

/**
 * Build the obstacle set in VELI survey coordinates.
 *
 * `clearance` inflates every footprint. A small positive value is right: these
 * primitives are convex hulls of things with handrails, guy wires and roof
 * overhangs, and it is far better for the camera to stop twenty centimetres
 * clear of a tower than to clip a rail nobody modelled in the hull.
 */
export function buildVeliCameraObstacles(clearance = 0.2): ObstacleSet {
  const boxes: CameraBox[] = []
  const cylinders: CameraCylinder[] = []
  const prisms: CameraPrism[] = []

  /* ---------------- the rain tree ---------------- */

  /**
   * The trunk and its buttress roots, as the survey's own keep-out radius. The
   * cylinder stops at 12 m: above that the camera is inside the crown, which is
   * foliage the renderer already draws as a soft mass — stopping the lens
   * there would mean a camera that cannot look up at the one thing in the park
   * people came to see.
   */
  cylinders.push({
    x: RAIN_TREE_AT.x,
    z: RAIN_TREE_AT.z,
    radius: TREE.trunkKeepOut + clearance,
    bottom: 0,
    top: 12,
    label: 'rain-tree-trunk',
  })

  /* ---------------- the play fort ---------------- */

  const fort = EQUIPMENT.find((piece) => piece.id === 'play-fort')
  if (fort) {
    FORT.obstacles.forEach((rect, index) => {
      const [x0, z0, x1, z1] = rect
      const bounds = rotatedRectBounds(x0, z0, x1, z1, fort.x, fort.z, fort.yaw)
      boxes.push({
        minX: bounds.minX - clearance,
        maxX: bounds.maxX + clearance,
        minZ: bounds.minZ - clearance,
        maxZ: bounds.maxZ + clearance,
        bottom: 0,
        top: (FORT_RECT_TOPS[index] ?? FORT_CORE_TOP) + clearance,
        label: `play-fort-${index}`,
      })
    })
  }

  /* ---------------- shade canopies ---------------- */

  /**
   * Only the fabric, never the air beneath it. A canopy is a roof on six slim
   * posts and the whole point of it is that you stand underneath; a camera at
   * shoulder height should glide straight under too. What it must not do is
   * rise THROUGH the roof when the player tilts the view up, so the cylinder
   * starts at the eaves.
   */
  for (const canopy of CANOPIES) {
    cylinders.push({
      x: canopy.x,
      z: canopy.z,
      radius: canopy.radius + clearance,
      bottom: canopy.eaves - clearance,
      top: canopy.eaves + canopy.rise + clearance,
      label: `canopy-${canopy.id}`,
    })
  }

  /* ---------------- the DJ rig ---------------- */

  // The stage is turned to face the opening camera: an oriented prism, not
  // the axis-aligned box of a rotated footprint (which walls off empty air).
  prisms.push({
    x: RIG_FOOTPRINT_OBB.x,
    z: RIG_FOOTPRINT_OBB.z,
    hu: RIG_FOOTPRINT_OBB.hu + clearance,
    hv: RIG_FOOTPRINT_OBB.hv + clearance,
    cu: RIG_FOOTPRINT_OBB.cu,
    su: RIG_FOOTPRINT_OBB.su,
    bottom: 0,
    top: RIG_MAX_HEIGHT + clearance,
    label: 'dj-rig',
  })

  for (let i = 0; i < SPEAKER_STACKS.length; i++) {
    const stack = SPEAKER_STACKS[i]
    cylinders.push({
      x: stack[0],
      z: stack[1],
      radius: 1.2 + clearance,
      bottom: 0,
      // The stacks are 2.9 m per the rig's clearance note.
      top: 2.9 + clearance,
      label: `speaker-stack-${i}`,
    })
  }

  // The two 25 m speaker towers either side of the wall (veli/dj/speakerSite.ts).
  SPEAKER_TOWER_OBBS.forEach((tower, i) => {
    prisms.push({
      x: tower.x,
      z: tower.z,
      hu: tower.hu + clearance,
      hv: tower.hv + clearance,
      cu: tower.cu,
      su: tower.su,
      bottom: 0,
      top: SPEAKER_TOWER_TOP + clearance,
      label: `speaker-tower-${i}`,
    })
  })

  // No prisms: every footprint in the park is either on the grid or a circle.
  // The runs that are not — the bridge parapets, the jetty rails — come from
  // `worldObstacles`, which reads them from the navigation module's own table.
  return { boxes, cylinders, prisms }
}
