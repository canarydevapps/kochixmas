/**
 * THE COLUMBUS RIDE PLOT. The ground of the swinging pirate-ship ride (a
 * "Columbus", as Indian melas call it), now built on it.
 *
 * The owner, on the aerial map (2026-12-25): "here in between E12 and F13 put
 * a ride - boat Columbus land ride diagonally between the two land". Then, the
 * same day: "not do the Columbus fully, just the plot area mark for the
 * progress". So, like `giantwheel/plot.ts`, this began as a reservation only:
 * where the ride will stand, which way it swings, how much ground it needs, and
 * a status. No three.js, no React. The ride is built ON this constant
 * (2026-12-26, "now build the Columbus"): `./site.ts`, `./ColumbusRide.tsx`.
 *
 * WHERE. "The two land" are the two ground fills that meet in E12/F13: the
 * plain olive ground to the west and the surveyed Veli recreation-ground grass
 * to the east (`city/layoutData`, its south-west edge running from
 * (-77, -81) to (-24, 23)). That edge crosses the map DIAGONALLY, from E12
 * down into F13. The ride stands ON it, centred on the edge where it passes
 * closest to the E12/F13 corner (-60, -60) -- in E13, the cell between them --
 * with its swing plane running along the edge: the boat swings from E12
 * (north-north-west) toward F13 (south-south-east), half its plot on each
 * ground. Its north end is in E12, its south corner in F13.
 *
 * SIZE. A fairground Columbus: a ~15 m boat with ~4.5 m beam on two pivot
 * arms ~11 m long from an A-frame axle ~13 m up, swinging to ~75 degrees. At
 * full swing the boat's centre is R sin 75 = 10.6 m out and its tilted hull
 * reaches another ~2 m, so the swing arc is held clear 13 m either side of
 * the axle along the swing, and 3.5 m either side across it. (As built the
 * axle is 12.2 m up, so the boat's floor at rest is level with a 1.2 m deck.) Round that a
 * fence 15 m x 7 m out, and on the grass (east) side a loading platform and a
 * queue/watching apron, so the plot is 34 m along the swing by 20 m across.
 *
 * GUARANTEED by `city/extent.ts` (`RESERVED_SITES`: the land holds it) and by
 * `tests/unit/columbusPlot.test.ts` (on land, on the edge, nothing else on it).
 *
 * World metres, +x east, +z south (north is -z).
 */

export type ColumbusStatus = 'planned' | 'building' | 'built'

/** The surveyed grass edge the ride straddles: two vertices of its polygon. */
export const COLUMBUS_EDGE: readonly [readonly [number, number], readonly [number, number]] = [
  [-77, -81],
  [-24, 23],
]

const EDGE_DIR = (() => {
  const dx = COLUMBUS_EDGE[1][0] - COLUMBUS_EDGE[0][0]
  const dz = COLUMBUS_EDGE[1][1] - COLUMBUS_EDGE[0][1]
  const len = Math.hypot(dx, dz)
  return [dx / len, dz / len] as const
})()

/**
 * Back up the edge from its closest point to the E12/F13 corner, metres: so
 * the plot's south corner clears Club effigy 7, at (-43.5, -43), by 8 m.
 */
const BACK_UP_EDGE = 2.5

/** On the edge, BACK_UP_EDGE north of where it passes closest to the E12/F13 corner (-60, -60). */
const PLOT_CENTRE: readonly [number, number] = (() => {
  const [ax, az] = COLUMBUS_EDGE[0]
  const t = (-60 - ax) * EDGE_DIR[0] + (-60 - az) * EDGE_DIR[1] - BACK_UP_EDGE
  // Rounded to the decimetre so the numbers read; still on the edge to 5 cm.
  return [Math.round((ax + EDGE_DIR[0] * t) * 10) / 10, Math.round((az + EDGE_DIR[1] * t) * 10) / 10]
})()

export type ColumbusPlot = {
  readonly id: 'columbus'
  /** Centre of the ride: under the axle, world metres. */
  readonly x: number
  readonly z: number
  /**
   * Direction the boat SWINGS, in the ground, radians from +x toward +z (the
   * scene's yaw is the negative of this about +y). The axle runs square to it.
   * Here about 63 degrees: south-south-east, along the grass edge.
   */
  readonly swingYaw: number
  /** Reserved plot: along the swing (u), and across it (v, along the axle). */
  readonly length: number
  readonly width: number
  /** Ground the swinging boat sweeps, held clear: +-swingReach along u, +-swingHalfWidth along v. */
  readonly swingReach: number
  readonly swingHalfWidth: number
  /** The safety fence round the swing, half-extents along u and v. */
  readonly fenceHalfLength: number
  readonly fenceHalfWidth: number
  /**
   * Loading platform and queue/watching apron, between the fence and the
   * plot's grass-side (-v, east-north-east) edge, centred on u = 0.
   */
  readonly apronHalfLength: number
  /** The A-frame's four footings, in the plot frame (u, v). */
  readonly footings: readonly (readonly [number, number])[]
  /** The ride's headline numbers (`./site.ts` holds the built ride's own; the tests keep them equal). */
  readonly ride: {
    readonly pivotHeight: number
    readonly armLength: number
    readonly boatLength: number
    readonly boatBeam: number
    readonly maxSwingDeg: number
    readonly seats: number
  }
  readonly status: ColumbusStatus
  /** Map cell its centre is in, and the cells the plot covers (see `map/grid.ts`). */
  readonly cell: string
  readonly cells: readonly string[]
  readonly note: string
}

export const COLUMBUS_PLOT: ColumbusPlot = {
  id: 'columbus',
  x: PLOT_CENTRE[0],
  z: PLOT_CENTRE[1],
  swingYaw: Math.atan2(EDGE_DIR[1], EDGE_DIR[0]),
  length: 34,
  width: 20,
  swingReach: 13,
  swingHalfWidth: 3.5,
  fenceHalfLength: 15,
  fenceHalfWidth: 7,
  apronHalfLength: 9,
  footings: [
    [-4, -5],
    [4, -5],
    [-4, 5],
    [4, 5],
  ],
  ride: { pivotHeight: 12.2, armLength: 11, boatLength: 15, boatBeam: 4.5, maxSwingDeg: 75, seats: 40 },
  status: 'built',
  cell: 'E13',
  cells: ['E12', 'E13', 'F13'],
  note:
    'The Columbus (swinging pirate-ship) ride on Tree Side, on the diagonal edge between the ' +
    'plain ground and the recreation-ground grass, map cells E12 to F13. Built 2026-12-26: ' +
    'see ./site.ts and ./ColumbusRide.tsx; keep this ground clear of anything else.',
}

/** Its name on the map ("(in progress)" while it was only a plot). */
export const COLUMBUS_LABEL = COLUMBUS_PLOT.status === 'built' ? 'Columbus ride' : 'Columbus ride (in progress)'

/** A point in the plot's own frame: `u` along the swing, `v` along the axle. */
export function toColumbusFrame(x: number, z: number): { u: number; v: number } {
  const c = Math.cos(COLUMBUS_PLOT.swingYaw)
  const s = Math.sin(COLUMBUS_PLOT.swingYaw)
  const dx = x - COLUMBUS_PLOT.x
  const dz = z - COLUMBUS_PLOT.z
  return { u: dx * c + dz * s, v: -dx * s + dz * c }
}

/** The plot's frame back to world metres. */
export function fromColumbusFrame(u: number, v: number): readonly [number, number] {
  const c = Math.cos(COLUMBUS_PLOT.swingYaw)
  const s = Math.sin(COLUMBUS_PLOT.swingYaw)
  return [COLUMBUS_PLOT.x + u * c - v * s, COLUMBUS_PLOT.z + u * s + v * c]
}

/** Is this point on the reserved plot (grown by `pad` metres)? */
export function inColumbusPlot(x: number, z: number, pad = 0): boolean {
  const { u, v } = toColumbusFrame(x, z)
  return Math.abs(u) <= COLUMBUS_PLOT.length / 2 + pad && Math.abs(v) <= COLUMBUS_PLOT.width / 2 + pad
}

/** Is this point in the ground the swinging boat sweeps? */
export function inColumbusSwing(x: number, z: number, pad = 0): boolean {
  const { u, v } = toColumbusFrame(x, z)
  return Math.abs(u) <= COLUMBUS_PLOT.swingReach + pad && Math.abs(v) <= COLUMBUS_PLOT.swingHalfWidth + pad
}

/** Distance from a point to the plot rectangle; 0 inside. */
export function distanceToColumbusPlot(x: number, z: number): number {
  const { u, v } = toColumbusFrame(x, z)
  const du = Math.max(0, Math.abs(u) - COLUMBUS_PLOT.length / 2)
  const dv = Math.max(0, Math.abs(v) - COLUMBUS_PLOT.width / 2)
  return Math.hypot(du, dv)
}

/** The plot's four corners, world metres, in order round it. */
export const COLUMBUS_CORNERS: readonly (readonly [number, number])[] = (() => {
  const hl = COLUMBUS_PLOT.length / 2
  const hw = COLUMBUS_PLOT.width / 2
  return [fromColumbusFrame(-hl, -hw), fromColumbusFrame(hl, -hw), fromColumbusFrame(hl, hw), fromColumbusFrame(-hl, hw)]
})()

/** Axis-aligned box round the whole plot, world metres. */
export const COLUMBUS_PLOT_BOUNDS = {
  minX: Math.min(...COLUMBUS_CORNERS.map((p) => p[0])),
  maxX: Math.max(...COLUMBUS_CORNERS.map((p) => p[0])),
  minZ: Math.min(...COLUMBUS_CORNERS.map((p) => p[1])),
  maxZ: Math.max(...COLUMBUS_CORNERS.map((p) => p[1])),
} as const
