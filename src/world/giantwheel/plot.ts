/**
 * THE GIANT WHEEL PLOT. Ground reserved for a Ferris wheel that is NOT built.
 *
 * The owner, on the aerial map: "F4 for giant wheel plot, in progress, for
 * later, at giant wheel size." So, like `lighthouse/plot.ts`, this is a
 * reservation only: where the wheel will stand, how much ground it gets, and a
 * status. No three.js, no React.
 *
 * SIZE. A real festival giant wheel is 50-60 m across. Its two A-frame legs
 * and the boarding platform stand on a base about 30 m along the wheel's
 * plane by 16 m across it; round that a boarding apron and a queue lane, so
 * the plot is 36 m x 24 m.
 *
 * WHERE AND WHICH WAY. Map cell F4 on Party Side (land 2), between the main
 * stage's audience and the DJ, with the wheel's face to the opening camera.
 * See `GIANT_WHEEL_PLOT` for the exact numbers and why.
 *
 * GUARANTEED by `city/extent.ts` (`RESERVED_SITES`: the land holds it) and
 * by `tests/unit/giantWheelPlot.test.ts` (on land, and nothing else on it).
 *
 * World metres, +x east, +z south (north is -z).
 */

import { OPENING_CAMERA_POSITION } from '../openingView'

export type GiantWheelStatus = 'planned' | 'building' | 'built'

export type GiantWheelPlot = {
  readonly id: 'giantWheel'
  /** Centre of the wheel's base, world metres. */
  readonly x: number
  readonly z: number
  /**
   * Direction of the wheel's PLANE in the ground, radians from +x toward +z.
   * 0 = the wheel runs east-west and its face looks north-south.
   */
  readonly planeYaw: number
  /** Reserved plot: along the wheel's plane, and across it (along the axle). */
  readonly length: number
  readonly width: number
  /** The base the legs and the boarding platform stand on, same axes. */
  readonly baseLength: number
  readonly baseWidth: number
  /** Planned wheel diameter, metres. For whoever builds it; nothing reads it. */
  readonly wheelDiameter: number
  readonly status: GiantWheelStatus
  /** Map cell its centre is in (see `map/grid.ts`). */
  readonly cell: string
  readonly note: string
}

const PLOT_CENTRE: readonly [number, number] = [-41, -236]

export const GIANT_WHEEL_PLOT: GiantWheelPlot = {
  id: 'giantWheel',
  // Centre in F4 (x -60..-40, z -240..-220), on the cell's east side and 6 m
  // north of where it first stood (-41, -230). The main stage's audience
  // (26 m wide, 43 m deep, running south-south-east from the deck at
  // (-84, -247.5), turned to the opening camera) fills the west of the cell;
  // the plot's nearest corner stands 2 m clear of it.
  x: PLOT_CENTRE[0],
  z: PLOT_CENTRE[1],
  // TURNED TO THE OPENING CAMERA, 2026-12-24 ("the wheel and Pappanji and
  // stage straight to this view"). The wheel's plane is square to the line
  // from the plot to the opening camera's ground point (`openingView.ts`),
  // so its FACE looks straight at the countdown's establishing shot: about
  // 14 degrees off east-west, rim to the north-east and south-west. It was
  // north-south (planeYaw π/2), face to the bridge landing and the main stage.
  planeYaw: Math.atan2(
    -(OPENING_CAMERA_POSITION[0] - PLOT_CENTRE[0]),
    OPENING_CAMERA_POSITION[2] - PLOT_CENTRE[1],
  ),
  length: 36,
  width: 24,
  baseLength: 30,
  baseWidth: 16,
  wheelDiameter: 55,
  status: 'planned',
  cell: 'F4',
  note:
    'Reserved for a future giant wheel (about 55 m) on Party Side, map cell F4, ' +
    'its face to the opening view. Nothing is built yet; keep this ground clear.',
}

/** Shown on the map while the wheel is not built. */
export const GIANT_WHEEL_LABEL =
  GIANT_WHEEL_PLOT.status === 'built' ? 'Giant wheel' : 'Giant wheel (in progress)'

/** A point in the plot's own frame: `u` along the wheel's plane, `v` along its axle. */
export function toGiantWheelFrame(x: number, z: number): { u: number; v: number } {
  const c = Math.cos(GIANT_WHEEL_PLOT.planeYaw)
  const s = Math.sin(GIANT_WHEEL_PLOT.planeYaw)
  const dx = x - GIANT_WHEEL_PLOT.x
  const dz = z - GIANT_WHEEL_PLOT.z
  return { u: dx * c + dz * s, v: -dx * s + dz * c }
}

/** The plot's frame back to world metres. */
export function fromGiantWheelFrame(u: number, v: number): readonly [number, number] {
  const c = Math.cos(GIANT_WHEEL_PLOT.planeYaw)
  const s = Math.sin(GIANT_WHEEL_PLOT.planeYaw)
  return [GIANT_WHEEL_PLOT.x + u * c - v * s, GIANT_WHEEL_PLOT.z + u * s + v * c]
}

/** Is this point on the reserved plot (grown by `pad` metres)? */
export function inGiantWheelPlot(x: number, z: number, pad = 0): boolean {
  const { u, v } = toGiantWheelFrame(x, z)
  return Math.abs(u) <= GIANT_WHEEL_PLOT.length / 2 + pad && Math.abs(v) <= GIANT_WHEEL_PLOT.width / 2 + pad
}

/** Distance from a point to the plot rectangle; 0 inside. */
export function distanceToGiantWheelPlot(x: number, z: number): number {
  const { u, v } = toGiantWheelFrame(x, z)
  const du = Math.max(0, Math.abs(u) - GIANT_WHEEL_PLOT.length / 2)
  const dv = Math.max(0, Math.abs(v) - GIANT_WHEEL_PLOT.width / 2)
  return Math.hypot(du, dv)
}

/** The plot's four corners, world metres, in order round it. */
export const GIANT_WHEEL_CORNERS: readonly (readonly [number, number])[] = (() => {
  const hl = GIANT_WHEEL_PLOT.length / 2
  const hw = GIANT_WHEEL_PLOT.width / 2
  return [fromGiantWheelFrame(-hl, -hw), fromGiantWheelFrame(hl, -hw), fromGiantWheelFrame(hl, hw), fromGiantWheelFrame(-hl, hw)]
})()

/** Axis-aligned box round the whole plot, world metres. */
export const GIANT_WHEEL_PLOT_BOUNDS = {
  minX: Math.min(...GIANT_WHEEL_CORNERS.map((p) => p[0])),
  maxX: Math.max(...GIANT_WHEEL_CORNERS.map((p) => p[0])),
  minZ: Math.min(...GIANT_WHEEL_CORNERS.map((p) => p[1])),
  maxZ: Math.max(...GIANT_WHEEL_CORNERS.map((p) => p[1])),
} as const
