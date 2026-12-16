/** Shared world dimensions so ground, roads, buildings and props stay aligned. */
export const BLOCK_PITCH = 16
export const GRID_RADIUS = 3
export const ROAD_WIDTH = 6
export const CITY_EXTENT = (GRID_RADIUS * 2 + 1) * BLOCK_PITCH
export const WORLD_EXTENT = 400

/** Deterministic PRNG (mulberry32) so the city looks the same on every reload. */
export function createRng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Every block coordinate in the city grid, centre plaza excluded. */
export function cityBlocks() {
  const blocks: { gx: number; gz: number }[] = []
  for (let gx = -GRID_RADIUS; gx <= GRID_RADIUS; gx++) {
    for (let gz = -GRID_RADIUS; gz <= GRID_RADIUS; gz++) {
      if (gx === 0 && gz === 0) continue
      blocks.push({ gx, gz })
    }
  }
  return blocks
}
