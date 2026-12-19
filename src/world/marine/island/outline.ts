/**
 * outline.ts — the SHAPE of the soil island, as a unit figure with no units.
 *
 * ## Why this is a separate, import-free module
 *
 * The island's size across the canal and the boat lane's corridor width are the
 * same arithmetic read from two ends: the lane runs between the island's edge
 * and the bank, so the corridor cannot be chosen without knowing how far the
 * island reaches, and the island cannot be sized without knowing what the
 * corridor needs. `composition.ts` owns the lane; `islandSite.ts` owns the
 * island. If either imported the other the graph would be a cycle, and the
 * usual escape — copying one number into the other file with a comment asking
 * the next person to remember — is exactly the failure this project has
 * shipped twice (a hand-copied deck height that walked the player 2.4 m above
 * the handrails; a market LOD comparing survey metres against world metres).
 *
 * So the SHAPE lives here, normalised and dimensionless, importing nothing.
 * `composition.ts` scales it to metres and derives the lane from it;
 * `islandSite.ts` scales the same shape to the same metres and derives the
 * geometry. Both read one source and neither can drift from the other.
 *
 * ## The shape itself
 *
 * A mud bank, not a disc. The outline is a polar radius function — a mean
 * radius plus a short sum of harmonics — so it is:
 *
 *   * star-shaped about the centre (the amplitudes sum to 0.416 < 1, so the
 *     radius is positive everywhere and every bearing has exactly one shore
 *     point). That is what lets `islandHeightAt` answer "how far in from the
 *     water am I?" with one `atan2` instead of a polygon walk per sample.
 *   * NOT CONVEX. 13 of the 72 vertices are reflex: the dips between the
 *     lobes are real bays you can see from the bridge.
 *   * LOPSIDED. The first harmonic's crest is due west, so the bank is
 *     markedly broader at its west end — measured, the area centroid sits
 *     1.38 unit-radii west of the nominal centre. "Wider on one side" is a
 *     number here, not an adjective.
 *
 * The lopsidedness is deliberately put ALONG the canal and not across it. The
 * canal is 510 m long and 26 m wide: a metre of extra bulge east or west costs
 * nothing, and a metre north or south comes straight out of the boat lane. A
 * bank deposited by a current is longer along the flow anyway, so the shape
 * that is cheap is also the shape that is right.
 *
 * ## Normalisation
 *
 * `unitRadiusAt` is scaled so the SAMPLED 72-gon — the polygon that is
 * actually drawn and actually tested, not the continuous curve behind it —
 * spans exactly 1 across the z axis. Scale it by the island's across-canal
 * extent in metres and the drawn outline has that extent to the last decimal.
 * Normalising the continuous curve instead left the drawn polygon 1.6 cm
 * narrower than the figure every other module was told to trust, which is the
 * same species of error as the rest, only smaller.
 */

/** How many bearings the outline is sampled at. The drawn polygon has this many sides. */
export const OUTLINE_BEARINGS = 72

/**
 * The harmonics, as `[k, amplitude, crestBearing]`.
 *
 * `k` is cycles per turn, `amplitude` is a fraction of the mean radius, and
 * `crestBearing` is the bearing in radians at which that harmonic is at its
 * maximum — stated as a bearing rather than a phase so it can be read off the
 * map. Bearing 0 is +x (east, down the canal toward the bridge); bearing
 * pi is west; +z is south, so bearing pi/2 points at Tree Side.
 *
 * What each one does, and why it is the size it is:
 *
 *   k=1  THE LOPSIDEDNESS. Crest due west, so the bank is broad at the end
 *        away from the bridge and tapers toward it. 0.20 is as far as this can
 *        go before the taper reads as a teardrop rather than a mud bank.
 *   k=2  Elongation along the canal, crests east and west. With k=1 this is
 *        what makes the west end the fat one.
 *   k=3  The large-scale unevenness: one broad shoulder, one broad bay.
 *   k=5  Bumps and bays at the scale of a few metres — what you see from the
 *        bridge railing.
 *   k=7  The last of the crenellation, at about the scale of the 60 cm soil
 *        grid the mesh is built on. Anything finer than this would be drawn
 *        away by the tessellation and cost nothing but the sine.
 *
 * The amplitudes sum to 0.416. The sum MUST stay below 1: at 1 the radius
 * touches zero and the shape pinches to a point, and past it the "polygon"
 * folds through its own centre and every containment test in this module
 * starts answering nonsense. `UNIT_AMPLITUDE_SUM` is exported so the test
 * suite can hold that line rather than trusting this paragraph.
 */
export const OUTLINE_LOBES: readonly (readonly [number, number, number])[] = [
  [1, 0.2, Math.PI],
  [2, 0.11, 0],
  [3, 0.05, 0],
  [5, 0.034, 2.6],
  [7, 0.022, 0.9],
]

/** Sum of the harmonic amplitudes. Must be < 1; see `OUTLINE_LOBES`. */
export const UNIT_AMPLITUDE_SUM = OUTLINE_LOBES.reduce((total, lobe) => total + lobe[1], 0)

/** The un-normalised radius at a bearing: 1 plus the harmonics. */
function rawRadiusAt(bearing: number): number {
  let r = 1
  for (let i = 0; i < OUTLINE_LOBES.length; i += 1) {
    const [k, amplitude, crest] = OUTLINE_LOBES[i]
    r += amplitude * Math.cos(k * bearing - k * crest)
  }
  return r
}

/** The bearing of sample `i`, radians. Exported so the mesh and the tests agree. */
export function outlineBearing(i: number): number {
  return ((i % OUTLINE_BEARINGS) / OUTLINE_BEARINGS) * Math.PI * 2
}

/**
 * The scale that makes the SAMPLED polygon exactly 1 across the z axis.
 *
 * Computed from the samples, not from the continuous curve, for the reason in
 * the header: what is drawn is the 72-gon.
 */
const UNIT_SCALE = (() => {
  let minZ = Infinity
  let maxZ = -Infinity
  for (let i = 0; i < OUTLINE_BEARINGS; i += 1) {
    const bearing = outlineBearing(i)
    const z = rawRadiusAt(bearing) * Math.sin(bearing)
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  return 1 / (maxZ - minZ)
})()

/**
 * Radius at a bearing, in units of the island's across-canal extent.
 *
 * Continuous in the bearing, so it can be asked about any direction; the drawn
 * polygon is this function sampled at `OUTLINE_BEARINGS` bearings. Anything
 * that needs to agree with the DRAWN silhouette — the height field, the
 * containment test — must interpolate between the samples instead of calling
 * this, which is what `islandSite.ts` does.
 */
export function unitRadiusAt(bearing: number): number {
  return rawRadiusAt(bearing) * UNIT_SCALE
}

/** The sampled outline, as offsets from the centre in across-canal units. */
export const UNIT_OUTLINE: readonly (readonly [number, number])[] = (() => {
  const out: (readonly [number, number])[] = []
  for (let i = 0; i < OUTLINE_BEARINGS; i += 1) {
    const bearing = outlineBearing(i)
    const r = unitRadiusAt(bearing)
    out.push([r * Math.cos(bearing), r * Math.sin(bearing)])
  }
  return out
})()

/** The sampled radii, one per bearing, in across-canal units. */
export const UNIT_RADII: readonly number[] = UNIT_OUTLINE.map((p) => Math.hypot(p[0], p[1]))

/** Extents of the sampled polygon, in across-canal units. */
export const UNIT_EXTENT = (() => {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const [x, z] of UNIT_OUTLINE) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  return { minX, maxX, minZ, maxZ, along: maxX - minX, across: maxZ - minZ } as const
})()

/**
 * The furthest the waterline reaches from the centre toward EITHER bank, in
 * across-canal units.
 *
 * This, and not half the across-canal extent, is what the boat lane has to be
 * set against: the shape is lopsided, so one side reaches further than the
 * other, and sizing a corridor off the average is how the near side ends up
 * short. `composition.ts` reads exactly this number.
 */
export const UNIT_REACH_ACROSS = Math.max(-UNIT_EXTENT.minZ, UNIT_EXTENT.maxZ)

/** Smallest and largest sampled radius, in across-canal units. */
export const UNIT_RADIUS_RANGE = {
  min: Math.min(...UNIT_RADII),
  max: Math.max(...UNIT_RADII),
} as const
