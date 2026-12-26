/**
 * Push-back of each fill: `[slope factor, depth-buffer units]`. Ground
 * furthest, reclaimed nearest.
 *
 * The FACTOR has to differ too, not only the units. The ground is a handful of
 * triangles hundreds of metres long, the grass on it is cut differently, and
 * the two interpolate to depths that differ by more than two units: seen at a
 * slant (from a height, or far off) the ground came through the grass in thin
 * level stripes. That error grows with the slope, as the factor does, so half
 * a pixel's worth of slope between neighbours clears it at any angle.
 */
export const TERRAIN_OFFSETS = {
  /** marine/water's horizon sea, 3 m down: it must lose to the land fill at grazing angles. */
  horizon: [3, 16],
  ground: [2.5, 12],
  area: [2, 8],
  water: [1.5, 4],
  reclaimed: [1, 2],
} as const
