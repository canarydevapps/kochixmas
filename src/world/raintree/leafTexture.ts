/**
 * The leaf-cluster atlas for the Veli rain tree.
 *
 * Samanea saman carries bipinnate leaves: a rachis, a handful of pinnae off
 * each side of it, and a double row of small oval leaflets along every pinna.
 * The crown therefore reads as a very finely divided mass — thousands of
 * little blades, not sheets. That texture is the whole point here, so the
 * atlas is drawn leaflet by leaflet rather than being a blurred green smudge.
 *
 * Four tufts are packed 2x2 into one 512px atlas, so a canopy of a few
 * thousand cards never shows the same silhouette twice in a row while still
 * costing exactly one texture and one draw call.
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

/** Soft-edged ellipse, rotated. Writes max-coverage into the buffer. */
function stampLeaflet(
  data: Uint8Array,
  size: number,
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
  const x0 = Math.max(0, Math.floor(cx - ext))
  const x1 = Math.min(size - 1, Math.ceil(cx + ext))
  const y0 = Math.max(0, Math.floor(cy - ext))
  const y1 = Math.min(size - 1, Math.ceil(cy + ext))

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

/** One bipinnate frond: a rachis with pinnae, each carrying a row of leaflets. */
function drawFrond(
  data: Uint8Array,
  size: number,
  originX: number,
  originY: number,
  heading: number,
  length: number,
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
      const leaflets = 4 + Math.floor(rng() * 4)

      for (let l = 0; l < leaflets; l++) {
        const lt = (l + 0.6) / leaflets
        const baseX = nodeX + Math.cos(pinnaDir) * pinnaLen * lt
        const baseY = nodeY + Math.sin(pinnaDir) * pinnaLen * lt
        // Leaflets grow in opposed pairs off the pinna.
        for (const leafSide of [-1, 1]) {
          const bladeDir = pinnaDir + leafSide * (0.75 + rng() * 0.45)
          // Oblong blade: longest in the middle of the pinna, as on the real leaf.
          const along = size * (0.0112 + 0.0082 * Math.sin(Math.PI * lt)) * (0.78 + rng() * 0.44)
          const across = along * (0.46 + rng() * 0.18)
          const cx = baseX + Math.cos(bladeDir) * along * 0.85
          const cy = baseY + Math.sin(bladeDir) * along * 0.85

          // Most blades are plain green; a few are the pale yellow-green of new
          // growth and a few are deep shade leaves. The mix is what stops a
          // card reading as one flat colour.
          const roll = rng()
          const tone = 0.58 + rng() * 0.52
          let r = 232 * tone
          let g = 255 * tone
          let b = 206 * tone
          if (roll > 0.88) {
            r = 255 * tone
            g = 250 * tone
            b = 150 * tone
          } else if (roll < 0.17) {
            r = 150 * tone
            g = 196 * tone
            b = 178 * tone
          }
          stampLeaflet(data, size, cx, cy, along, across, bladeDir, r, g, b)
        }
      }
    }
  }
}

/** A radial tuft of fronds, so the card reads as foliage at any roll angle. */
function drawTuft(data: Uint8Array, size: number, tileX: number, tileY: number, rng: () => number) {
  const cx = tileX + TILE * 0.5
  const cy = tileY + TILE * 0.5
  const fronds = 7 + Math.floor(rng() * 3)
  const phase = rng() * Math.PI * 2

  for (let f = 0; f < fronds; f++) {
    const heading = phase + (f / fronds) * Math.PI * 2 + (rng() - 0.5) * 0.45
    // Stops a hair short of the tile edge so mip levels never bleed between
    // neighbouring tiles in the atlas.
    const length = TILE * (0.30 + rng() * 0.12)
    const offset = TILE * 0.05 * rng()
    drawFrond(
      data,
      size,
      cx + Math.cos(heading + 1.4) * offset,
      cy + Math.sin(heading + 1.4) * offset,
      heading,
      length,
      rng,
    )
  }

  // A short inner ring, so the middle of the tuft is denser than the fringe —
  // which is how a real leaf cluster sits against the sky.
  const inner = 4 + Math.floor(rng() * 3)
  for (let f = 0; f < inner; f++) {
    const heading = phase + 0.5 + (f / inner) * Math.PI * 2
    drawFrond(data, size, cx, cy, heading, TILE * (0.16 + rng() * 0.08), rng)
  }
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
  const data = new Uint8Array(ATLAS_SIZE * ATLAS_SIZE * 4)
  for (let ty = 0; ty < ATLAS_TILES; ty++) {
    for (let tx = 0; tx < ATLAS_TILES; tx++) {
      drawTuft(data, ATLAS_SIZE, tx * TILE, ty * TILE, rng)
    }
  }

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
  const data = new Uint8Array(ATLAS_SIZE * ATLAS_SIZE * 4)
  for (let ty = 0; ty < ATLAS_TILES; ty++) {
    for (let tx = 0; tx < ATLAS_TILES; tx++) {
      drawTuft(data, ATLAS_SIZE, tx * TILE, ty * TILE, rng)
    }
  }
  return { data, coverage: coverageAt(data, 1), mips: buildMips(data, ATLAS_SIZE) }
}
