/**
 * THE LIGHTHOUSE PLOT. Ground reserved for a lighthouse that is NOT built yet.
 *
 * The owner, on the aerial map: "here I want a lighthouse in future ... don't
 * show the lighthouse now, just fix the plot -- fix the land for it." So this
 * module is a reservation and nothing more: where the tower will stand, how
 * much ground it gets, and a status. No three.js, no React.
 *
 * WHERE. Map cell K3 (x 40..60, z -260..-240), on Party Side's (land 2) east
 * shore, inside the Party Side fence and against the backwaters to the east
 * (`composition.OPEN_WATER` has its west edge at x = 54 all the way up this
 * side). It first stood one cell north in K2, outside the fence on the land's
 * north-east tip; the owner moved it to K3.
 *
 * WHAT IS GUARANTEED, and by whom:
 *   - `city/extent.ts` lists it in `RESERVED_SITES`: the land always reaches
 *     `SHORE_CLEARANCE` metres past the plot, and the shoreline's wander is
 *     never allowed to bite into it, whatever the rest of the festival does.
 *   - `tests/unit/lighthousePlot.test.ts` checks it is dry land at the water's
 *     edge and that nothing else -- stalls, stages, the DJ rig, effigies, photo
 *     spots, stars, fence posts, solids, the crowd -- stands inside it.
 *
 * Fixed, not derived, on purpose: like the map grid, a reservation is only
 * useful if it means the same patch of ground tomorrow as it does today.
 *
 * World metres, +x east, +z south (north is -z).
 */

export type LighthouseStatus = 'planned' | 'building' | 'built'

export type LighthousePlot = {
  readonly id: 'lighthouse'
  /** Centre of the tower, world metres. */
  readonly x: number
  readonly z: number
  /** Radius of the tower's base (its footing), metres. */
  readonly baseRadius: number
  /** Radius of the whole reserved plot: base plus apron, metres. */
  readonly radius: number
  readonly status: LighthouseStatus
  /** Map cell it stands in (see `map/grid.ts`). */
  readonly cell: string
  readonly note: string
}

export const LIGHTHOUSE_PLOT: LighthousePlot = {
  id: 'lighthouse',
  x: 46,
  z: -250,
  // An 8 m footing...
  baseRadius: 4,
  // ...in a 14 m plot: 3 m of apron all round for a door, steps and a path.
  radius: 7,
  status: 'planned',
  cell: 'K3',
  note:
    'Reserved for a future lighthouse on the east shore of Party Side, by the ' +
    'water (map cell K3). Nothing is built yet; keep this ground clear.',
}

/** Shown on the map while the tower is not built. */
export const LIGHTHOUSE_LABEL =
  LIGHTHOUSE_PLOT.status === 'built' ? 'Lighthouse' : 'Lighthouse (in progress)'

/** Axis-aligned box round the whole plot, world metres. */
export const LIGHTHOUSE_PLOT_BOUNDS = {
  minX: LIGHTHOUSE_PLOT.x - LIGHTHOUSE_PLOT.radius,
  maxX: LIGHTHOUSE_PLOT.x + LIGHTHOUSE_PLOT.radius,
  minZ: LIGHTHOUSE_PLOT.z - LIGHTHOUSE_PLOT.radius,
  maxZ: LIGHTHOUSE_PLOT.z + LIGHTHOUSE_PLOT.radius,
} as const

/** Is this point inside the reserved plot (grown by `pad` metres)? */
export function inLighthousePlot(x: number, z: number, pad = 0): boolean {
  return Math.hypot(x - LIGHTHOUSE_PLOT.x, z - LIGHTHOUSE_PLOT.z) <= LIGHTHOUSE_PLOT.radius + pad
}
