/**
 * THE SKYLINE FACADE ATLAS: eight 32 x 32 px tiles, one window bay by one
 * storey each, in a 128 x 64 RGBA texture (32 KB). Generated in code at first
 * use (about a millisecond), so there is no file to fetch and no decode.
 *
 * Every building in the skyline (`backdropTownGeometry.ts`) maps its walls in
 * BAY x STOREY cells; the shader picks a tile per wall and repeats it. A tile
 * is not a picture, it is four masks the shader reads:
 *
 *   R  shade      wall relief: recesses and frames darker, cornices lighter
 *   G  glass      where the glass is (dark by day, a lit room by night)
 *   B  accent     shutters, fins' shadow side: tinted dark
 *   A  white      slab edges, railings, sunshades, fins: painted white
 *
 * Which ROOM is lit is decided per cell in the shader from a hash of the cell
 * and the building's seed, not from the atlas, so no two towers share a pattern.
 *
 * Pure: no three, no DOM. `skylineAtlasTexture()` wraps it for the renderer.
 */
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, RepeatWrapping, UnsignedByteType } from 'three'

export const ATLAS_TILE_PX = 32
export const ATLAS_COLS = 4
export const ATLAS_ROWS = 2
export const ATLAS_W = ATLAS_TILE_PX * ATLAS_COLS
export const ATLAS_H = ATLAS_TILE_PX * ATLAS_ROWS

/** Which tile a wall wears. Indices into the atlas, row-major from the bottom left. */
export const TILE = {
  /** Glass curtain wall: two panes a bay, a dark spandrel at each slab. */
  GLASS: 0,
  /** Residential balcony band: white slab and rail, recessed glass behind. */
  BALCONY: 1,
  /** Punched window in a rendered wall, with a sill. */
  PUNCHED: 2,
  /** Heritage: tall arched window between shutters. */
  HERITAGE: 3,
  /** Office ribbon glazing over a white spandrel panel. */
  RIBBON: 4,
  /** Glass behind a white vertical fin. */
  FINS: 5,
  /** Kerala flats: a pair of small windows under a sunshade (chajja). */
  PAIRED: 6,
  /** Blank rendered wall with a cornice line: podium tops, crowns, lift heads. */
  BLANK: 7,
} as const

export type TileCode = (typeof TILE)[keyof typeof TILE]

type Px = [number, number, number, number]

/** x, y in 0..31 with y = 0 at the BOTTOM of the storey (the floor slab). */
type TileFn = (x: number, y: number) => Px

const inside = (v: number, a: number, b: number) => v >= a && v < b

const TILES: readonly TileFn[] = [
  // GLASS
  (x, y) => {
    if (y < 3) return [0.82, 0.25, 0, 0.15] // spandrel: opaque dark glass
    if (x < 1 || x >= 31 || inside(x, 15, 17)) return [0.72, 0, 0, 0.1] // mullions
    return [1, 1, 0, 0]
  },
  // BALCONY
  (x, y) => {
    if (y < 4) return [1.1, 0, 0, 1] // slab edge, white
    if (y < 10) return inside(x % 8, 0, 1) ? [1, 0, 0, 0.9] : [0.9, 0.35, 0, 0.55] // rail
    if (y >= 29) return [0.42, 0, 0, 0] // soffit of the slab above
    if (inside(x, 4, 28) && y < 28) return [0.55, 1, 0, 0] // recessed glass doors
    return [0.62, 0, 0, 0] // the wall in the balcony's shadow
  },
  // PUNCHED
  (x, y) => {
    if (inside(x, 9, 23) && inside(y, 9, 26)) return [0.8, 1, 0, 0]
    if (inside(x, 8, 24) && inside(y, 8, 27)) return [0.62, 0, 0, 0] // reveal
    if (inside(x, 7, 25) && inside(y, 6, 8)) return [1.05, 0, 0, 0.8] // sill
    return [1, 0, 0, 0]
  },
  // HERITAGE
  (x, y) => {
    const dx = x - 15.5
    const arch = y < 19 || dx * dx + (y - 19) * (y - 19) < 36
    if (inside(x, 10, 22) && y >= 5 && y < 26 && arch) return [0.75, 1, 0, 0]
    if (inside(x, 9, 23) && y >= 4 && y < 27 && (y < 19 || dx * dx + (y - 19) * (y - 19) < 49)) return [0.9, 0, 0, 0.85] // moulding
    if ((inside(x, 5, 9) || inside(x, 23, 27)) && inside(y, 5, 20)) return [0.8, 0, 1, 0] // shutters
    if (y >= 29) return [1.08, 0, 0, 0.6] // string course
    return [1, 0, 0, 0]
  },
  // RIBBON
  (x, y) => {
    if (y < 10) return [1, 0, 0, 0.55] // spandrel panel
    if (y >= 28) return [0.7, 0, 0, 0.2]
    if (x % 8 === 0) return [0.7, 0, 0, 0.3]
    return [1, 1, 0, 0]
  },
  // FINS
  (x, y) => {
    if (x < 5) return [1.15, 0, 0, 1] // the fin's lit face
    if (x < 7) return [0.55, 0, 1, 0.2] // its shadow
    if (y < 3) return [0.8, 0.2, 0, 0.1]
    if (inside(x, 18, 19)) return [0.7, 0, 0, 0.1]
    return [1, 1, 0, 0]
  },
  // PAIRED
  (x, y) => {
    if (inside(y, 26, 28) && (inside(x, 3, 14) || inside(x, 18, 29))) return [1.1, 0, 0, 1] // chajja
    if (inside(y, 24, 26) && (inside(x, 3, 14) || inside(x, 18, 29))) return [0.45, 0, 0, 0] // its shadow
    if (inside(y, 9, 23) && (inside(x, 5, 12) || inside(x, 20, 27))) return [0.8, 1, 0, 0]
    if (inside(y, 8, 24) && (inside(x, 4, 13) || inside(x, 19, 28))) return [0.65, 0, 0, 0]
    return [1, 0, 0, 0]
  },
  // BLANK
  (_x, y) => {
    if (y >= 29) return [1.12, 0, 0, 0.7]
    if (y >= 27) return [0.7, 0, 0, 0]
    return [1, 0, 0, 0]
  },
]

/** The atlas as raw RGBA bytes, row 0 at the bottom (texture convention). */
export function buildSkylineAtlas(): Uint8Array {
  const data = new Uint8Array(ATLAS_W * ATLAS_H * 4)
  for (let t = 0; t < TILES.length; t += 1) {
    const ox = (t % ATLAS_COLS) * ATLAS_TILE_PX
    const oy = Math.floor(t / ATLAS_COLS) * ATLAS_TILE_PX
    const fn = TILES[t]
    for (let y = 0; y < ATLAS_TILE_PX; y += 1) {
      for (let x = 0; x < ATLAS_TILE_PX; x += 1) {
        const [r, g, b, a] = fn(x, y)
        const i = ((oy + y) * ATLAS_W + ox + x) * 4
        // R is stored halved so relief up to 2x fits in a byte.
        data[i] = Math.round(Math.min(1, r / 2) * 255)
        data[i + 1] = Math.round(g * 255)
        data[i + 2] = Math.round(b * 255)
        data[i + 3] = Math.round(a * 255)
      }
    }
  }
  return data
}

/** The atlas as a mipmapped texture. Linear data, not colour: no sRGB decode. */
export function skylineAtlasTexture(): DataTexture {
  const tex = new DataTexture(buildSkylineAtlas(), ATLAS_W, ATLAS_H, RGBAFormat, UnsignedByteType)
  tex.wrapS = RepeatWrapping
  tex.wrapT = RepeatWrapping
  tex.magFilter = LinearFilter
  tex.minFilter = LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.needsUpdate = true
  return tex
}
