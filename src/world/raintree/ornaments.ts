/**
 * The things hung on the Veli rain tree, built as objects rather than as
 * symbols: 150 clay bells, 170 stars, and the pool of dappled light the crown
 * throws on the ground underneath it. This file is their shapes; where each
 * one hangs, and from what, is `hangers.ts`.
 *
 * All three existed before as the cheapest possible stand-in — an open cone,
 * a flat pentagram, and nothing at all — which is defensible from the air and
 * falls apart the moment a player walks under the canopy, which is exactly
 * what they are about to do.
 */

import {
  CylinderGeometry,
  DataTexture,
  LatheGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBAFormat,
  RepeatWrapping,
  Vector2,
} from 'three'
import { BufferAttribute, BufferGeometry } from 'three'

/* -------------------------------------------------------------------------
 * Clay bells
 * ---------------------------------------------------------------------- */

/**
 * A terracotta temple bell, in section.
 *
 * Measured off the ones strung under the real tree: a small turned loop, a
 * narrow waist, then a skirt that flares hard to an everted lip. The profile
 * runs downward from the cord attachment at y = 0, so an instance's matrix can
 * pivot the whole thing about the point it hangs from.
 */
const BELL_PROFILE: Array<[number, number]> = [
  [0.014, 0.0],
  [0.046, -0.035],
  [0.042, -0.095],
  [0.098, -0.155],
  [0.168, -0.255],
  [0.215, -0.325],
]

/** Radial segments. Eight is enough at the size these are actually seen at. */
const BELL_SEGMENTS = 8

export function buildBellGeometry() {
  const points = BELL_PROFILE.map(([r, y]) => new Vector2(r, y))
  // Open at the lip, so you can see up inside a bell that is swinging towards
  // you — which is most of what tells you it is a bell and not a cone.
  return new LatheGeometry(points, BELL_SEGMENTS, 0, Math.PI * 2)
}

/**
 * The cord a bell hangs on: a unit-length run from the anchor at y = 0 down to
 * y = -1, so the instance's Y scale is the drop in metres.
 */
export function buildCordGeometry() {
  const cord = new CylinderGeometry(0.0115, 0.0115, 1, 4, 1, true)
  cord.translate(0, -0.5, 0)
  return cord
}

/* -------------------------------------------------------------------------
 * Stars
 * ---------------------------------------------------------------------- */

/**
 * A five-pointed paper star with a raised centre: a shallow double pyramid, so
 * each of its ten arms is a pair of facets meeting on a ridge. One point up,
 * the way a nakshatram hangs.
 *
 * The flat `ShapeGeometry` this replaces was invisible edge-on and had no
 * shading at any angle, which at ten metres is a white pentagram sticker.
 *
 * The facets carry real normals AND a baked tone. By day the stars are lit
 * like the paper they are, so the normals do the work and a white star is a
 * white star with a shaded side. At night they glow from inside, the lighting
 * no longer says anything about their shape, and the alternating tone is what
 * keeps the ridges. Both faces carry the same tones: a hanging star turns, and
 * one that showed a bright face and a grey back read as two different stars.
 *
 * `hang` puts the origin at the tip of the top point instead of the centre, so
 * an instance matrix can swing the star about the end of its string.
 */
export function buildStarGeometry(outer: number, inner: number, depth: number, hang = false) {
  const rim = 10
  const positions: number[] = []
  const colors: number[] = []
  const normals: number[] = []
  const lift = hang ? -outer : 0

  const rx: number[] = []
  const ry: number[] = []
  for (let i = 0; i < rim; i++) {
    const radius = i % 2 === 0 ? outer : inner
    const angle = (i / rim) * Math.PI * 2 + Math.PI / 2
    rx.push(Math.cos(angle) * radius)
    ry.push(Math.sin(angle) * radius + lift)
  }

  const face = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    tone: number,
  ) => {
    // Flat normal, so the facet shades as one plane.
    const ux = bx - ax, uy = by - ay, uz = bz - az
    const vx = cx - ax, vy = cy - ay, vz = cz - az
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz) || 1
    nx /= len; ny /= len; nz /= len
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz)
    for (let k = 0; k < 3; k++) {
      colors.push(tone, tone, tone)
      normals.push(nx, ny, nz)
    }
  }

  for (let i = 0; i < rim; i++) {
    const j = (i + 1) % rim
    // Adjacent facets alternate brightness, which is what makes the ridges
    // read once the star is its own light.
    const tone = i % 2 === 0 ? 1.0 : 0.8
    face(0, lift, depth, rx[i], ry[i], 0, rx[j], ry[j], 0, tone)
    face(0, lift, -depth, rx[j], ry[j], 0, rx[i], ry[i], 0, tone)
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3))
  geometry.setAttribute('normal', new BufferAttribute(Float32Array.from(normals), 3))
  geometry.setAttribute('color', new BufferAttribute(Float32Array.from(colors), 3))
  geometry.computeBoundingSphere()
  return geometry
}

/* -------------------------------------------------------------------------
 * Dappled light
 * ---------------------------------------------------------------------- */

export const DAPPLE_SIZE = 128

/**
 * The shadow a finely divided crown casts.
 *
 * A rain tree's leaflets are small and the crown lets a great deal of sky
 * through, so what lands under it is not a disc of shade: it is a boiling mess
 * of bright coins and dark blotches. That pattern on the ground — and the way
 * it slides when the wind moves — is the single cheapest thing that tells a
 * player they are standing *under* something, and it is what the ground under
 * this tree has never had.
 *
 * Seamless by construction: every term is a sine of an integer multiple of
 * 2*pi*u, so the field has period 1 in both axes and the texture can be tiled
 * and scrolled without a visible join. Pure arithmetic over a Uint8 buffer, so
 * it is byte-for-byte identical in Node and in the browser.
 */
export function buildDappleTexture() {
  const size = DAPPLE_SIZE
  const data = new Uint8Array(size * size * 4)

  // Frequency, amplitude, phase in x, phase in y. Low frequencies are the
  // blotches of deep shade; the high ones are the individual leaflets.
  const octaves: Array<[number, number, number, number, number]> = [
    [2, 3, 0.52, 0.7, 1.9],
    [3, 5, 0.34, 2.4, 0.3],
    [5, 4, 0.26, 4.1, 3.3],
    [7, 11, 0.19, 1.2, 5.0],
    [13, 9, 0.12, 3.7, 2.2],
    [19, 23, 0.08, 0.4, 4.6],
  ]

  let lo = Infinity
  let hi = -Infinity
  const field = new Float32Array(size * size)

  for (let y = 0; y < size; y++) {
    const v = (y / size) * Math.PI * 2
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2
      let sum = 0
      for (const [kx, ky, amp, px, py] of octaves) {
        sum += amp * Math.sin(kx * u + px) * Math.sin(ky * v + py)
        sum += amp * 0.7 * Math.sin((kx + ky) * (u * 0.5 + v * 0.5) + px + py)
      }
      field[y * size + x] = sum
      if (sum < lo) lo = sum
      if (sum > hi) hi = sum
    }
  }

  const span = Math.max(1e-6, hi - lo)
  for (let i = 0; i < field.length; i++) {
    const n = (field[i] - lo) / span
    // Pushed towards the ends: dapple is high-contrast, not a soft gradient.
    const shaped = n * n * (3 - 2 * n)
    const byte = Math.max(0, Math.min(255, Math.round(shaped * 255)))
    data[i * 4] = byte
    data[i * 4 + 1] = byte
    data[i * 4 + 2] = byte
    data[i * 4 + 3] = 255
  }

  const texture = new DataTexture(data, size, size, RGBAFormat)
  texture.wrapS = RepeatWrapping
  texture.wrapT = RepeatWrapping
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}

/** Mean of the dapple field, 0-1. Reported by the verifier. */
export function dappleMean(texture: DataTexture) {
  const data = texture.image.data as Uint8Array
  let sum = 0
  for (let i = 0; i < data.length; i += 4) sum += data[i]
  return sum / (data.length / 4) / 255
}
