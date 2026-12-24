/**
 * The leaf-cluster atlas for the Veli rain tree.
 *
 * Samanea saman carries bipinnate leaves: a rachis, a handful of pinnae off
 * each side of it, and a double row of small oval leaflets along every pinna.
 * The crown therefore reads as a very finely divided mass — thousands of
 * little blades, not sheets. That texture is the whole point here, so the
 * atlas is drawn leaflet by leaflet rather than being a blurred green smudge.
 *
 * Four tiles are packed 2x2 into one 512px atlas: two ragged round tufts for
 * the outside of the crown, where the edge of a card is the silhouette of the
 * tree, and two dense masses for the inside of it, where what matters is that
 * no sky shows through. Still exactly one texture and one draw call.
 *
 * Everything here is pure arithmetic over a Uint8 buffer: no canvas, no DOM.
 * That keeps it byte-for-byte deterministic for a given seed, testable from
 * plain Node, and safe to run during a `useMemo`.
 */

import { DataTexture, LinearMipmapLinearFilter, LinearFilter, RGBAFormat, SRGBColorSpace } from 'three'

export const ATLAS_SIZE = 512
export const ATLAS_TILES = 2
const TILE = ATLAS_SIZE / ATLAS_TILES

/**
 * Cards are alpha-tested, so a texel only exists once its alpha clears this.
 * Shared with the material and with the mip builder below, which keeps the
 * same fraction of texels above it at every level.
 */
export const LEAF_ALPHA_TEST = 0.42

type Mip = { data: Uint8Array; width: number; height: number }

/**
 * The rectangle a tile may draw in. Leaflets are clipped to it, a few texels
 * inside the tile's own edge, so nothing bleeds into a neighbouring tile — at
 * level 0 or in any mip below it. The old tufts were simply kept small enough
 * never to reach the edge; a tile that is meant to be nearly full cannot be.
 */
type Clip = { x0: number; y0: number; x1: number; y1: number }

/** Soft-edged ellipse, rotated. Writes max-coverage into the buffer. */
function stampLeaflet(
  data: Uint8Array,
  size: number,
  clip: Clip,
  cx: number,
  cy: number,
  along: number,
  across: number,
  angle: number,
  r: number,
  g: number,
  b: number,
) {
  const ca = Math.cos(angle)
  const sa = Math.sin(angle)
  // Bounding box of the rotated ellipse, padded by one texel.
  const ext = Math.ceil(Math.max(along, across)) + 1
  const x0 = Math.max(clip.x0, Math.floor(cx - ext))
  const x1 = Math.min(clip.x1, Math.ceil(cx + ext))
  const y0 = Math.max(clip.y0, Math.floor(cy - ext))
  const y1 = Math.min(clip.y1, Math.ceil(cy + ext))

  for (let y = y0; y <= y1; y++) {
    const dy = y + 0.5 - cy
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx
      // Into the leaflet's own frame: p runs tip-to-tip, q across the blade.
      const p = (dx * ca + dy * sa) / along
      const q = (-dx * sa + dy * ca) / across
      const rad = Math.sqrt(p * p + q * q)
      if (rad >= 1.08) continue

      // Hard core with a one-texel feather, so mips have something to chew on
      // but the alpha test still produces a crisp blade edge.
      const cover = rad <= 0.74 ? 1 : Math.max(0, (1.08 - rad) / 0.34)
      const alpha = Math.round(cover * 255)
      const i = (y * size + x) * 4
      // First leaflet down wins: what is drawn first sits on top. The tiles
      // below lean on that, drawing the sunlit front of a cluster before the
      // shaded leaves behind it.
      if (alpha <= data[i + 3]) continue

      // Leaflets catch more light towards the tip and the outer margin, which
      // is what gives real foliage its speckle at a distance.
      const sheen = 0.82 + 0.3 * Math.max(0, p) + 0.12 * Math.abs(q)
      data[i] = Math.min(255, Math.round(r * sheen))
      data[i + 1] = Math.min(255, Math.round(g * sheen))
      data[i + 2] = Math.min(255, Math.round(b * sheen))
      data[i + 3] = alpha
    }
  }
}

/**
 * How a spray of fronds is drawn.
 *
 * `leaf` scales the leaflets; `tone` scales their colour. A tile is built from
 * two or three sprays at different tones, front to back, so a single card
 * already has leaves in front of darker leaves — the depth a flat one-tone
 * tuft could never have, and it costs nothing at draw time.
 */
type Spray = { leaf: number; tone: number }

/** Scratch for `bladeColor`, shared rather than allocated per leaflet. */
const blade = [0, 0, 0]

/**
 * Most blades are plain green; a few are the pale yellow-green of new growth
 * and a few are deep shade leaves. The mix is what stops a card reading as one
 * flat colour.
 */
function bladeColor(rng: () => number, scale: number) {
  const roll = rng()
  const tone = (0.58 + rng() * 0.52) * scale
  if (roll > 0.88) {
    blade[0] = 255 * tone
    blade[1] = 250 * tone
    blade[2] = 150 * tone
  } else if (roll < 0.17) {
    blade[0] = 150 * tone
    blade[1] = 196 * tone
    blade[2] = 178 * tone
  } else {
    blade[0] = 232 * tone
    blade[1] = 255 * tone
    blade[2] = 206 * tone
  }
}

/**
 * Loose leaflets scattered over a lobed disc, with no frond under them.
 *
 * Only ever used for the darkest layer of a mass tile, where nothing of the
 * structure survives being looked at through two layers of leaves in front.
 * Drawing that layer frond by frond cost three times the rest of the atlas
 * put together, at world load, for detail nobody can see.
 */
function scatterLeaflets(
  data: Uint8Array,
  size: number,
  clip: Clip,
  cx: number,
  cy: number,
  count: number,
  reach: (angle: number) => number,
  spray: Spray,
  rng: () => number,
) {
  for (let i = 0; i < count; i++) {
    const angle = rng() * Math.PI * 2
    const distance = Math.sqrt(rng()) * reach(angle)
    const along = size * 0.0152 * (0.78 + rng() * 0.44) * spray.leaf
    const across = along * (0.46 + rng() * 0.18)
    bladeColor(rng, spray.tone)
    stampLeaflet(
      data,
      size,
      clip,
      cx + Math.cos(angle) * distance,
      cy + Math.sin(angle) * distance,
      along,
      across,
      rng() * Math.PI * 2,
      blade[0],
      blade[1],
      blade[2],
    )
  }
}

/** One bipinnate frond: a rachis with pinnae, each carrying a row of leaflets. */
function drawFrond(
  data: Uint8Array,
  size: number,
  clip: Clip,
  originX: number,
  originY: number,
  heading: number,
  length: number,
  spray: Spray,
  rng: () => number,
) {
  const nodes = 5 + Math.floor(rng() * 4)
  const curve = (rng() - 0.5) * 0.5

  for (let n = 0; n < nodes; n++) {
    const t = (n + 1) / (nodes + 1)
    const dir = heading + curve * t * t
    const nodeX = originX + Math.cos(dir) * length * t
    const nodeY = originY + Math.sin(dir) * length * t

    for (const side of [-1, 1]) {
      // Pinnae lie back along the rachis, more so towards the tip.
      const spread = (0.55 + 0.35 * (1 - t)) * side
      const pinnaDir = dir + spread
      const pinnaLen = length * (0.30 + 0.20 * Math.sin(Math.PI * t)) * (0.8 + rng() * 0.4)
      // Smaller leaflets need more of them to carry the same pinna.
      const leaflets = Math.round((4 + Math.floor(rng() * 4)) / Math.sqrt(spray.leaf))

      for (let l = 0; l < leaflets; l++) {
        const lt = (l + 0.6) / leaflets
        const baseX = nodeX + Math.cos(pinnaDir) * pinnaLen * lt
        const baseY = nodeY + Math.sin(pinnaDir) * pinnaLen * lt
        // Leaflets grow in opposed pairs off the pinna.
        for (const leafSide of [-1, 1]) {
          const bladeDir = pinnaDir + leafSide * (0.75 + rng() * 0.45)
          // Oblong blade: longest in the middle of the pinna, as on the real leaf.
          const along =
            size * (0.0112 + 0.0082 * Math.sin(Math.PI * lt)) * (0.78 + rng() * 0.44) * spray.leaf
          const across = along * (0.46 + rng() * 0.18)
          const cx = baseX + Math.cos(bladeDir) * along * 0.85
          const cy = baseY + Math.sin(bladeDir) * along * 0.85

          bladeColor(rng, spray.tone)
          stampLeaflet(data, size, clip, cx, cy, along, across, bladeDir, blade[0], blade[1], blade[2])
        }
      }
    }
  }
}

/** A radial ring of fronds about a point. */
function drawRosette(
  data: Uint8Array,
  size: number,
  clip: Clip,
  cx: number,
  cy: number,
  fronds: number,
  reachLo: number,
  reachHi: number,
  phase: number,
  spray: Spray,
  rng: () => number,
) {
  for (let f = 0; f < fronds; f++) {
    const heading = phase + (f / fronds) * Math.PI * 2 + (rng() - 0.5) * 0.45
    const length = TILE * (reachLo + rng() * (reachHi - reachLo))
    const offset = TILE * 0.05 * rng()
    drawFrond(
      data,
      size,
      clip,
      cx + Math.cos(heading + 1.4) * offset,
      cy + Math.sin(heading + 1.4) * offset,
      heading,
      length,
      spray,
      rng,
    )
  }
}

/** Sunlit leaves on the face of a cluster, and the shaded ones behind them. */
const FRONT: Spray = { leaf: 0.84, tone: 1.0 }
const BEHIND: Spray = { leaf: 0.84, tone: 0.66 }
/** The same, at the finer grain a card twice the size needs. */
const MASS_FRONT: Spray = { leaf: 0.6, tone: 1.0 }
const MASS_MID: Spray = { leaf: 0.6, tone: 0.8 }
const MASS_BEHIND: Spray = { leaf: 0.64, tone: 0.58 }

function clipFor(tileX: number, tileY: number): Clip {
  const margin = 3
  return {
    x0: tileX + margin,
    y0: tileY + margin,
    x1: tileX + TILE - 1 - margin,
    y1: tileY + TILE - 1 - margin,
  }
}

/**
 * A radial tuft of fronds, so the card reads as foliage at any roll angle.
 *
 * This is the tile the outside of the crown is made of: its ragged round edge
 * is the silhouette of the tree. It is fuller than it was — the old tuft
 * covered about half its tile, which is why a canopy four cards deep still
 * showed sky — and it now has a second, darker rosette behind the first.
 */
function drawTuft(data: Uint8Array, size: number, tileX: number, tileY: number, rng: () => number) {
  const clip = clipFor(tileX, tileY)
  const cx = tileX + TILE * 0.5
  const cy = tileY + TILE * 0.5
  const phase = rng() * Math.PI * 2

  drawRosette(data, size, clip, cx, cy, 8 + Math.floor(rng() * 3), 0.33, 0.45, phase, FRONT, rng)
  // A short inner ring, so the middle of the tuft is denser than the fringe —
  // which is how a real leaf cluster sits against the sky.
  drawRosette(data, size, clip, cx, cy, 4 + Math.floor(rng() * 3), 0.16, 0.24, phase + 0.5, FRONT, rng)
  // And the leaves behind, seen through the gaps of the ones in front.
  drawRosette(data, size, clip, cx, cy, 8, 0.3, 0.43, phase + 0.37, BEHIND, rng)
}

/**
 * A mass of foliage that fills its tile.
 *
 * The inside of the crown — the fill between the billows, and the underside a
 * visitor walks beneath — does not need a pretty edge; it needs to be THERE.
 * A tuft on a card twice the size would be the same sparse disc with leaflets
 * the size of dinner plates. This tile is a cluster of clusters at a finer
 * grain, lobed at the edge so the card still does not read as a square, and
 * about four fifths covered: two of these overlapped leave no sky at all,
 * where four tufts used to leave a tenth of it.
 */
function drawMass(data: Uint8Array, size: number, tileX: number, tileY: number, rng: () => number) {
  const clip = clipFor(tileX, tileY)
  const cx = tileX + TILE * 0.5
  const cy = tileY + TILE * 0.5
  const phase = rng() * Math.PI * 2
  const lobes = 6

  const ring = (spray: Spray, twist: number, radius: number, fronds: number, lo: number, hi: number) => {
    for (let k = 0; k < lobes; k++) {
      const a = phase + twist + (k / lobes) * Math.PI * 2 + (rng() - 0.5) * 0.3
      const d = TILE * radius * (0.85 + rng() * 0.3)
      drawRosette(
        data,
        size,
        clip,
        cx + Math.cos(a) * d,
        cy + Math.sin(a) * d,
        fronds,
        lo,
        hi,
        rng() * Math.PI * 2,
        spray,
        rng,
      )
    }
  }

  // Front: a centre and a ring of lobes round it.
  drawRosette(data, size, clip, cx, cy, 6, 0.16, 0.24, phase, MASS_FRONT, rng)
  ring(MASS_FRONT, 0, 0.27, 4, 0.13, 0.2)
  // Middle distance, offset half a lobe so it shows between the front ones.
  ring(MASS_MID, Math.PI / lobes, 0.33, 3, 0.13, 0.19)
  // And the dark behind, which is most of what closes the gaps.
  scatterLeaflets(
    data,
    size,
    clip,
    cx,
    cy,
    2600,
    (angle) => TILE * (0.485 + 0.075 * Math.sin(lobes * (angle - phase) + 1.3)),
    MASS_BEHIND,
    rng,
  )
}

/**
 * Tiles 0 and 1 are tufts, 2 and 3 are masses. `foliage.ts` picks by number,
 * so the split is exported rather than left for it to assume.
 */
export const TUFT_TILES = [0, 1] as const
export const MASS_TILES = [2, 3] as const

function drawTile(data: Uint8Array, size: number, tile: number, rng: () => number) {
  const tileX = (tile % ATLAS_TILES) * TILE
  const tileY = Math.floor(tile / ATLAS_TILES) * TILE
  if (tile === MASS_TILES[0] || tile === MASS_TILES[1]) drawMass(data, size, tileX, tileY, rng)
  else drawTuft(data, size, tileX, tileY, rng)
}

function drawAtlas(rng: () => number) {
  const data = new Uint8Array(ATLAS_SIZE * ATLAS_SIZE * 4)
  for (let tile = 0; tile < ATLAS_TILES * ATLAS_TILES; tile++) {
    drawTile(data, ATLAS_SIZE, tile, rng)
  }
  return data
}

/**
 * Share of one tile's texels that clear the alpha test, 0-1.
 *
 * This is the number the whole density budget hangs off: a card hides this
 * fraction of whatever is behind it, so it converts "how many layers of card"
 * into "how much sky".
 */
export function tileCoverage(data: Uint8Array, tile: number) {
  const tileX = (tile % ATLAS_TILES) * TILE
  const tileY = Math.floor(tile / ATLAS_TILES) * TILE
  const cut = LEAF_ALPHA_TEST * 255
  let hit = 0
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      if (data[((tileY + y) * ATLAS_SIZE + tileX + x) * 4 + 3] > cut) hit++
    }
  }
  return hit / (TILE * TILE)
}

/** Fraction of texels that would survive the alpha test at a given scale. */
function coverageAt(data: Uint8Array, scale: number) {
  const cut = LEAF_ALPHA_TEST * 255
  let hit = 0
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] * scale > cut) hit++
  }
  return hit / (data.length / 4)
}

/**
 * Box-filter one level down, then rescale alpha so the same share of texels
 * still clears the alpha test.
 *
 * Without this the canopy thins out with distance and then vanishes: averaging
 * alpha pulls every edge texel below the cut-off, so each mip erodes the
 * leaves a little more. That failure is exactly the "where are the leaves"
 * complaint, just at 200 m instead of 20 m, so it is worth the few lines.
 */
function buildMips(base: Uint8Array, size: number): Mip[] {
  const target = coverageAt(base, 1)
  const mips: Mip[] = []
  let src = base
  let w = size

  while (w > 1) {
    const hw = w >> 1
    const dst = new Uint8Array(hw * hw * 4)
    for (let y = 0; y < hw; y++) {
      for (let x = 0; x < hw; x++) {
        const o = (y * hw + x) * 4
        const a = ((y * 2) * w + x * 2) * 4
        const b = a + 4
        const c = a + w * 4
        const d = c + 4
        // Alpha-weighted colour average: transparent texels must not drag the
        // leaf colour towards whatever happens to sit in the empty gaps.
        const wa = src[a + 3]
        const wb = src[b + 3]
        const wc = src[c + 3]
        const wd = src[d + 3]
        const sum = wa + wb + wc + wd
        for (let ch = 0; ch < 3; ch++) {
          dst[o + ch] =
            sum > 0
              ? Math.round(
                  (src[a + ch] * wa + src[b + ch] * wb + src[c + ch] * wc + src[d + ch] * wd) / sum,
                )
              : 0
        }
        dst[o + 3] = Math.round(sum / 4)
      }
    }

    // Binary search the alpha scale that restores level 0's coverage.
    let lo = 1
    let hi = 6
    for (let step = 0; step < 12; step++) {
      const mid = (lo + hi) * 0.5
      if (coverageAt(dst, mid) < target) lo = mid
      else hi = mid
    }
    const scale = (lo + hi) * 0.5
    for (let i = 3; i < dst.length; i += 4) {
      dst[i] = Math.min(255, Math.round(dst[i] * scale))
    }

    mips.push({ data: dst, width: hw, height: hw })
    src = dst
    w = hw
  }

  return mips
}

export type LeafAtlas = {
  texture: DataTexture
  /** Level 0 coverage above the alpha test — reported by the verifier. */
  coverage: number
}

export function buildLeafAtlas(rng: () => number): LeafAtlas {
  const data = drawAtlas(rng)

  const coverage = coverageAt(data, 1)

  const texture = new DataTexture(data, ATLAS_SIZE, ATLAS_SIZE, RGBAFormat)
  texture.colorSpace = SRGBColorSpace
  texture.generateMipmaps = false
  texture.mipmaps = [{ data, width: ATLAS_SIZE, height: ATLAS_SIZE }, ...buildMips(data, ATLAS_SIZE)]
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  texture.anisotropy = 4
  texture.needsUpdate = true

  return { texture, coverage }
}

/** The raw level-0 buffer, for tests that must not touch WebGL. */
export function buildLeafAtlasData(rng: () => number) {
  const data = drawAtlas(rng)
  return { data, coverage: coverageAt(data, 1), mips: buildMips(data, ATLAS_SIZE) }
}
