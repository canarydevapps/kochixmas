/**
 * THE PARADE'S GEOMETRY: every marcher, every float, the carried banner and
 * the schedule sign, merged into ONE BufferGeometry and drawn in ONE call.
 *
 * Each vertex carries:
 *
 *   color     its paint (linear RGB)
 *   uv        into the text atlas (atlas.ts); untextured paint points at the
 *             atlas's white block
 *   aUnit     which unit of the column it belongs to: an index into the
 *             material's per-unit uniforms (where the unit is, which way it
 *             faces, how it is animated, whether it is out at all)
 *   aPart     what moves it: 0 nothing; 1/2 the left/right arm (about the
 *             shoulder); 3/4 the left/right leg (about the hip); 5 a nodding
 *             head or swinging trunk; 6 a spinning parasol or star; 7 a wheel;
 *             8 an elephant's ear; 9 a festoon bulb (it twinkles)
 *   aPivot    the point that part turns about, in the unit's own frame
 *   aGlow     how much it lights itself (bulbs, torches, the text), 0..1
 *
 * so the vertex shader (material.ts) can walk, drum, wave and dance them with
 * nothing but a few uniforms written per frame: no skinning, no matrices, no
 * per-frame buffer upload.
 *
 * LOCAL FRAME of every unit: feet / wheels on y = 0, facing +z, +x to the
 * unit's left. Stylised low-poly on purpose: a Kathakali dancer reads from
 * its green face, white skirt and gold crown, a Theyyam from its huge red
 * headdress, at any distance the parade is seen from.
 *
 * No React, no textures, no canvas: this runs in node for the tests.
 */

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Euler,
  Matrix4,
  OctahedronGeometry,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import {
  BANNER_HALF_SPAN,
  FIGURE_UNITS,
  FIGURE_VARIANT,
  FLOAT_UNITS,
  FLOAT_VARIANT,
  figureLook,
  floatVariant,
} from './config'
import { ATLAS_REGION, WHITE_UV, type AtlasRegion } from './atlas'

export const PART = {
  none: 0,
  armL: 1,
  armR: 2,
  legL: 3,
  legR: 4,
  nod: 5,
  spin: 6,
  wheel: 7,
  ear: 8,
  bulb: 9,
} as const

type Paint = {
  color: string
  glow?: number
  part?: number
  pivot?: readonly [number, number, number]
  /** Text: map the piece's own 0..1 uv into this atlas region. */
  text?: AtlasRegion
}

const tmpColor = new Color()
const tmpM = new Matrix4()
const tmpQ = new Quaternion()
const tmpE = new Euler()
const tmpP = new Vector3()
const tmpS = new Vector3()

/** One unit's pieces, collected and then merged. */
class Kit {
  readonly pieces: BufferGeometry[] = []

  add(
    geometry: BufferGeometry,
    paint: Paint,
    x = 0,
    y = 0,
    z = 0,
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = 1,
    sz = 1,
  ): void {
    const g = geometry.index ? geometry.toNonIndexed() : geometry
    geometry.dispose()
    tmpM.compose(tmpP.set(x, y, z), tmpQ.setFromEuler(tmpE.set(rx, ry, rz)), tmpS.set(sx, sy, sz))
    g.applyMatrix4(tmpM)
    const n = g.getAttribute('position').count
    const color = new Float32Array(n * 3)
    const glow = new Float32Array(n)
    const part = new Float32Array(n)
    const pivot = new Float32Array(n * 3)
    tmpColor.set(paint.color)
    const pv = paint.pivot ?? [0, 0, 0]
    for (let i = 0; i < n; i++) {
      color[i * 3] = tmpColor.r
      color[i * 3 + 1] = tmpColor.g
      color[i * 3 + 2] = tmpColor.b
      glow[i] = paint.glow ?? 0
      part[i] = paint.part ?? 0
      pivot[i * 3] = pv[0]
      pivot[i * 3 + 1] = pv[1]
      pivot[i * 3 + 2] = pv[2]
    }
    const uv = g.getAttribute('uv') as BufferAttribute
    const uvs = new Float32Array(n * 2)
    for (let i = 0; i < n; i++) {
      if (paint.text) {
        const r = paint.text
        uvs[i * 2] = r.u0 + (r.u1 - r.u0) * uv.getX(i)
        uvs[i * 2 + 1] = r.v0 + (r.v1 - r.v0) * uv.getY(i)
      } else {
        uvs[i * 2] = WHITE_UV[0]
        uvs[i * 2 + 1] = WHITE_UV[1]
      }
    }
    g.setAttribute('uv', new BufferAttribute(uvs, 2))
    g.setAttribute('color', new BufferAttribute(color, 3))
    g.setAttribute('aGlow', new BufferAttribute(glow, 1))
    g.setAttribute('aPart', new BufferAttribute(part, 1))
    g.setAttribute('aPivot', new BufferAttribute(pivot, 3))
    this.pieces.push(g)
  }

  box(w: number, h: number, d: number, paint: Paint, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): void {
    this.add(new BoxGeometry(w, h, d), paint, x, y, z, rx, ry, rz)
  }

  cyl(rTop: number, rBottom: number, h: number, paint: Paint, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, seg = 8): void {
    this.add(new CylinderGeometry(rTop, rBottom, h, seg, 1), paint, x, y, z, rx, ry, rz)
  }

  ball(r: number, paint: Paint, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, seg = 8, rx = 0): void {
    this.add(new SphereGeometry(r, seg, Math.max(4, Math.round(seg * 0.7))), paint, x, y, z, rx, 0, 0, sx, sy, sz)
  }

  cone(r: number, h: number, paint: Paint, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, seg = 8): void {
    this.add(new ConeGeometry(r, h, seg, 1), paint, x, y, z, rx, ry, rz)
  }

  /** A small glowing festoon bulb. */
  bulb(x: number, y: number, z: number, color: string, part: number = PART.bulb, pivot?: readonly [number, number, number]): void {
    this.add(new OctahedronGeometry(0.075, 0), { color, glow: 1, part, pivot: pivot ?? [x, y, z] }, x, y, z)
  }

  /** A two-sided text panel in the unit's x/y plane, facing ±z (or ±x when `sideways`). */
  text(w: number, h: number, region: AtlasRegion, x: number, y: number, z: number, sideways: boolean, glow = 0.4, gap = 0.012): void {
    const paint: Paint = { color: '#ffffff', glow, text: region }
    if (sideways) {
      this.add(new PlaneGeometry(w, h), paint, x + gap, y, z, 0, Math.PI / 2, 0)
      this.add(new PlaneGeometry(w, h), paint, x - gap, y, z, 0, -Math.PI / 2, 0)
    } else {
      this.add(new PlaneGeometry(w, h), paint, x, y, z + gap, 0, 0, 0)
      this.add(new PlaneGeometry(w, h), paint, x, y, z - gap, 0, Math.PI, 0)
    }
  }

  merge(): BufferGeometry {
    const g = mergeGeometries(this.pieces, false)
    if (!g) throw new Error('parade geometry: pieces did not merge')
    for (const p of this.pieces) p.dispose()
    return g
  }
}

const BULB_COLOURS = ['#ffe6a0', '#ffd23f', '#ff5a5a', '#7dff8a', '#6ec6ff', '#ff9ef0'] as const

/* ------------------------------------------------------------- figures --- */

const SKIN = '#8d5a3b'

/** The body every marcher shares: legs, torso, arms, head. Returns nothing; adds to `k`. */
function body(
  k: Kit,
  o: { torso: string; arms: string; legs: string; head?: string; hands?: string; hair?: string | null },
): void {
  const leg = (side: number, part: number) => {
    const pivot: [number, number, number] = [0.1 * side, 0.88, 0]
    k.box(0.15, 0.86, 0.17, { color: o.legs, part, pivot }, 0.1 * side, 0.45, 0)
    k.box(0.14, 0.07, 0.27, { color: '#3b2a1f', part, pivot }, 0.1 * side, 0.035, 0.05)
  }
  leg(1, PART.legL)
  leg(-1, PART.legR)
  k.box(0.42, 0.58, 0.24, { color: o.torso }, 0, 1.17, 0)
  const arm = (side: number, part: number) => {
    const pivot: [number, number, number] = [0.27 * side, 1.42, 0]
    k.box(0.1, 0.6, 0.11, { color: o.arms, part, pivot }, 0.27 * side, 1.13, 0)
    k.ball(0.055, { color: o.hands ?? SKIN, part, pivot }, 0.27 * side, 0.8, 0, 1, 1, 1, 6)
  }
  arm(1, PART.armL)
  arm(-1, PART.armR)
  k.cyl(0.05, 0.05, 0.1, { color: o.head ?? SKIN }, 0, 1.49, 0, 0, 0, 0, 6)
  k.ball(0.13, { color: o.head ?? SKIN }, 0, 1.62, 0, 1, 1.1, 1, 10)
  if (o.hair !== null) k.ball(0.135, { color: o.hair ?? '#1b1410' }, 0, 1.67, -0.015, 1, 0.75, 1, 10)
}

/** A white mundu with a gold border: the Kerala wrap a procession walks in. */
function mundu(k: Kit, border = '#d4a017'): void {
  k.cyl(0.2, 0.25, 0.72, { color: '#f4efe2' }, 0, 0.56, 0, 0, 0, 0, 10)
  k.cyl(0.255, 0.255, 0.05, { color: border }, 0, 0.22, 0, 0, 0, 0, 10)
}

function walker(k: Kit): void {
  body(k, { torso: '#f2b134', arms: '#f2b134', legs: SKIN })
  mundu(k)
  // A red scarf over the shoulder.
  k.box(0.08, 0.62, 0.26, { color: '#c62828' }, 0.12, 1.18, 0.01, 0, 0, 0.5)
}

function drummer(k: Kit): void {
  // Bare-chested, a red sash, a red cloth round the head: a melam player.
  body(k, { torso: SKIN, arms: SKIN, legs: SKIN })
  mundu(k, '#b71c1c')
  k.box(0.07, 0.7, 0.26, { color: '#c62828' }, 0, 1.17, 0.005, 0, 0, 0.62)
  k.cyl(0.14, 0.14, 0.06, { color: '#d32f2f' }, 0, 1.68, 0, 0, 0, 0, 10)
  // The chenda: a tall drum slung on the hip, played on its top skin.
  k.cyl(0.19, 0.19, 0.7, { color: '#7a2a16' }, 0, 1.0, 0.3, 0, 0, 0, 12)
  k.cyl(0.205, 0.205, 0.04, { color: '#d4a017' }, 0, 0.7, 0.3, 0, 0, 0, 12)
  k.cyl(0.205, 0.205, 0.04, { color: '#d4a017' }, 0, 1.3, 0.3, 0, 0, 0, 12)
  k.cyl(0.2, 0.2, 0.025, { color: '#efe3c4' }, 0, 1.36, 0.3, 0, 0, 0, 12)
  k.box(0.04, 0.5, 0.03, { color: '#5d4037' }, 0.12, 1.3, 0.12, 0.3, 0, -0.5)
  // A stick in each hand, along the forearm.
  for (const [side, part] of [[1, PART.armL], [-1, PART.armR]] as const) {
    k.box(0.025, 0.025, 0.4, { color: '#d7b98a', part, pivot: [0.27 * side, 1.42, 0] }, 0.27 * side, 0.8, 0.17)
  }
}

function kathakali(k: Kit): void {
  body(k, { torso: '#c62828', arms: '#c62828', legs: '#f4efe2', head: '#2e9b3c', hair: null })
  // White cuffs and a silver necklace.
  for (const side of [1, -1]) k.cyl(0.07, 0.07, 0.06, { color: '#ffffff', part: side > 0 ? PART.armL : PART.armR, pivot: [0.27 * side, 1.42, 0] }, 0.27 * side, 0.9, 0, 0, 0, 0, 6)
  k.cyl(0.2, 0.22, 0.05, { color: '#cfd8dc', glow: 0.1 }, 0, 1.43, 0.02, 0, 0, 0, 10)
  // The huge white skirt, banded red and gold.
  k.cyl(0.24, 0.7, 0.82, { color: '#fbf8f0' }, 0, 0.62, 0, 0, 0, 0, 16)
  k.cyl(0.705, 0.705, 0.08, { color: '#c62828' }, 0, 0.27, 0, 0, 0, 0, 16)
  k.cyl(0.47, 0.47, 0.06, { color: '#d4a017' }, 0, 0.62, 0, 0, 0, 0, 16)
  // Chutti: the white frame round the green face.
  k.cyl(0.2, 0.2, 0.04, { color: '#ffffff' }, 0, 1.6, -0.03, Math.PI / 2, 0, 0, 14)
  k.ball(0.035, { color: '#b71c1c' }, 0, 1.56, 0.125, 1.6, 0.6, 1, 6)
  k.ball(0.025, { color: '#111111' }, 0.05, 1.65, 0.115, 1.4, 0.8, 1, 6)
  k.ball(0.025, { color: '#111111' }, -0.05, 1.65, 0.115, 1.4, 0.8, 1, 6)
  // The kireedam: a big gold halo of a crown, red at its heart, a spire on top.
  k.cyl(0.36, 0.36, 0.05, { color: '#d4a017', glow: 0.25 }, 0, 1.86, -0.1, Math.PI / 2, 0, 0, 16)
  k.cyl(0.25, 0.25, 0.05, { color: '#c62828' }, 0, 1.86, -0.07, Math.PI / 2, 0, 0, 14)
  k.cyl(0.15, 0.17, 0.16, { color: '#d4a017', glow: 0.2 }, 0, 1.79, 0, 0, 0, 0, 10)
  k.cone(0.09, 0.3, { color: '#d4a017', glow: 0.25 }, 0, 2.02, 0)
  // Long dark hair down the back.
  k.box(0.32, 0.62, 0.05, { color: '#1b1410' }, 0, 1.3, -0.16)
}

function theyyam(k: Kit): void {
  body(k, { torso: '#b71c1c', arms: '#c62828', legs: '#c62828', head: '#e0482b', hair: null })
  // Silver breastplate and bangles.
  k.box(0.32, 0.22, 0.04, { color: '#cfd8dc', glow: 0.15 }, 0, 1.28, 0.13)
  for (const side of [1, -1]) k.cyl(0.07, 0.07, 0.1, { color: '#cfd8dc', part: side > 0 ? PART.armL : PART.armR, pivot: [0.27 * side, 1.42, 0] }, 0.27 * side, 0.92, 0, 0, 0, 0, 6)
  // Skirt of tender coconut leaves, belted red.
  k.cyl(0.26, 0.72, 0.72, { color: '#d8d27a' }, 0, 0.58, 0, 0, 0, 0, 16)
  k.cyl(0.3, 0.3, 0.1, { color: '#c62828' }, 0, 0.92, 0, 0, 0, 0, 12)
  // Black eye-lines on the red face.
  k.ball(0.03, { color: '#111111' }, 0.05, 1.65, 0.115, 1.6, 0.6, 1, 6)
  k.ball(0.03, { color: '#111111' }, -0.05, 1.65, 0.115, 1.6, 0.6, 1, 6)
  // THE MUDI: a two-metre disc of a headdress, red with a white rim, gold at
  // its centre, and lamps all round its edge.
  const cy = 2.45
  k.cyl(1.06, 1.06, 0.05, { color: '#f5f5f5' }, 0, cy, -0.17, Math.PI / 2, 0, 0, 24)
  // Its back is red cloth too: half the crowd sees it from behind.
  k.cyl(0.98, 0.98, 0.05, { color: '#a3141a' }, 0, cy, -0.18, Math.PI / 2, 0, 0, 24)
  k.cyl(0.98, 0.98, 0.06, { color: '#c8161d' }, 0, cy, -0.13, Math.PI / 2, 0, 0, 24)
  k.cyl(0.62, 0.62, 0.06, { color: '#7a0c10' }, 0, cy, -0.1, Math.PI / 2, 0, 0, 20)
  k.cyl(0.3, 0.3, 0.07, { color: '#d4a017', glow: 0.35 }, 0, cy, -0.07, Math.PI / 2, 0, 0, 14)
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2
    k.bulb(Math.cos(a) * 1.02, cy + Math.sin(a) * 1.02, -0.1, i % 2 ? '#ffd23f' : '#fff3c4', PART.none)
  }
  // A short neck-post holding the disc behind the head.
  k.box(0.08, 0.7, 0.06, { color: '#7a0c10' }, 0, 1.95, -0.14)
  // A torch in the right hand.
  const r: [number, number, number] = [-0.27, 1.42, 0]
  k.cyl(0.025, 0.025, 0.55, { color: '#5d4037', part: PART.armR, pivot: r }, -0.27, 0.95, 0.05, 0, 0, 0, 5)
  k.cone(0.08, 0.26, { color: '#ff8a00', glow: 1, part: PART.armR, pivot: r }, -0.27, 1.32, 0.05, 0, 0, 0, 6)
  k.ball(0.07, { color: '#ffd54f', glow: 1, part: PART.armR, pivot: r }, -0.27, 1.22, 0.05, 1, 1, 1, 6)
}

function maskWaver(k: Kit): void {
  body(k, { torso: '#c0392b', arms: '#c0392b', legs: '#212121', head: '#f5d0b0', hands: '#ffffff', hair: null })
  k.box(0.44, 0.07, 0.26, { color: '#ffffff' }, 0, 0.9, 0)
  k.box(0.06, 0.58, 0.25, { color: '#ffffff' }, 0, 1.17, 0.005)
  // The Pappanji mask: an oversized jolly old face, beard, red cap.
  k.ball(0.27, { color: '#f5d0b0' }, 0, 1.72, 0.02, 1, 1.05, 1, 10)
  k.ball(0.06, { color: '#e57373' }, 0, 1.7, 0.29, 1, 1, 1, 6)
  k.ball(0.035, { color: '#111111' }, 0.09, 1.8, 0.25, 1, 1, 1, 6)
  k.ball(0.035, { color: '#111111' }, -0.09, 1.8, 0.25, 1, 1, 1, 6)
  k.cone(0.25, 0.42, { color: '#ffffff' }, 0, 1.47, 0.1, Math.PI, 0, 0, 10)
  k.cyl(0.3, 0.3, 0.08, { color: '#ffffff' }, 0, 1.92, 0.02, 0, 0, 0, 12)
  k.cone(0.27, 0.5, { color: '#d32f2f' }, 0, 2.2, 0, 0, 0, 0.2, 10)
  k.ball(0.07, { color: '#ffffff', glow: 0.3 }, -0.1, 2.44, 0, 1, 1, 1, 6)
}

/* -------------------------------------------------------------- floats --- */

const DECK_Y = 1.1

/** The trailer every float rides on: deck, frilled skirt, wheels, a ring of bulbs, marigolds. */
function chassis(k: Kit, length: number, skirt: string, trim = '#d4a017'): void {
  const L = length
  k.box(3.0, 0.22, L, { color: '#6b3b1f' }, 0, DECK_Y - 0.11, 0)
  k.box(2.9, 0.62, L - 0.12, { color: skirt }, 0, 0.62, 0)
  k.box(2.94, 0.07, L - 0.08, { color: trim, glow: 0.15 }, 0, 0.86, 0)
  k.box(2.94, 0.05, L - 0.08, { color: trim, glow: 0.1 }, 0, 0.42, 0)
  const axles = L > 8 ? [L / 2 - 1, 0, -(L / 2 - 1)] : [L / 2 - 0.9, -(L / 2 - 0.9)]
  for (const z of axles) {
    for (const side of [1, -1]) {
      const pivot: [number, number, number] = [1.3 * side, 0.36, z]
      k.cyl(0.36, 0.36, 0.2, { color: '#262626', part: PART.wheel, pivot }, 1.3 * side, 0.36, z, 0, 0, Math.PI / 2, 10)
      k.box(0.24, 0.12, 0.12, { color: trim, part: PART.wheel, pivot }, 1.32 * side, 0.36, z)
    }
  }
  // Bulbs all round the deck edge, and a marigold garland just under them.
  const ring = (y: number, fn: (x: number, z: number, i: number) => void, step: number) => {
    let i = 0
    for (let z = -L / 2 + 0.2; z <= L / 2 - 0.2; z += step) {
      fn(1.52, z, i++)
      fn(-1.52, z, i++)
    }
    for (let x = -1.3; x <= 1.3; x += step) {
      fn(x, L / 2 + 0.02, i++)
      fn(x, -L / 2 - 0.02, i++)
    }
    void y
  }
  ring(DECK_Y + 0.06, (x, z, i) => k.bulb(x, DECK_Y + 0.06, z, BULB_COLOURS[i % BULB_COLOURS.length]), 0.5)
  ring(0.95, (x, z, i) =>
    k.add(new OctahedronGeometry(0.08, 0), { color: i % 2 ? '#ff8f00' : '#ffca28' }, x * 1.01, 0.95, z), 0.32)
}

/** A string of pennants between two points (unit frame). */
function bunting(k: Kit, a: readonly [number, number, number], b: readonly [number, number, number], n: number): void {
  const colours = ['#e53935', '#fdd835', '#43a047', '#1e88e5', '#fb8c00', '#8e24aa']
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const sag = Math.sin(t * Math.PI) * 0.25
    const x = a[0] + (b[0] - a[0]) * t
    const y = a[1] + (b[1] - a[1]) * t - sag
    const z = a[2] + (b[2] - a[2]) * t
    k.cone(0.11, 0.24, { color: colours[i % colours.length] }, x, y - 0.12, z, Math.PI, 0, 0, 3)
  }
}

function pappanjiFloat(k: Kit): void {
  chassis(k, 6.6, '#b71c1c')
  const nod = { part: PART.nod, pivot: [0, 1.6, 0] as [number, number, number] }
  // His red coat, rising out of the deck.
  k.cyl(0.95, 1.35, 1.3, { color: '#c62828', ...nod }, 0, DECK_Y + 0.65, 0, 0, 0, 0, 14)
  k.cyl(0.98, 0.98, 0.12, { color: '#ffffff', ...nod }, 0, DECK_Y + 1.25, 0, 0, 0, 0, 14)
  // The giant face.
  const fy = 3.25
  k.ball(1.05, { color: '#f1c9a5', ...nod }, 0, fy, 0.05, 1, 1.08, 0.95, 16)
  k.ball(0.26, { color: '#f08080', ...nod }, 0.56, fy - 0.15, 0.82, 1, 0.8, 0.6, 8)
  k.ball(0.26, { color: '#f08080', ...nod }, -0.56, fy - 0.15, 0.82, 1, 0.8, 0.6, 8)
  for (const side of [1, -1]) {
    k.ball(0.19, { color: '#ffffff', ...nod }, 0.37 * side, fy + 0.25, 0.86, 1, 1, 0.6, 8)
    k.ball(0.1, { color: '#111111', ...nod }, 0.37 * side, fy + 0.25, 0.97, 1, 1, 0.6, 8)
    k.box(0.46, 0.11, 0.14, { color: '#ffffff', ...nod }, 0.38 * side, fy + 0.52, 0.85, 0, 0, -0.18 * side)
    k.ball(0.34, { color: '#ffffff', ...nod }, 0.36 * side, fy - 0.38, 0.92, 1.45, 0.45, 0.6, 8)
  }
  k.ball(0.22, { color: '#d9534f', ...nod }, 0, fy - 0.08, 1.06, 1, 1, 1, 8)
  // White beard down his chest.
  k.cone(0.95, 1.5, { color: '#fafafa', ...nod }, 0, fy - 1.05, 0.45, Math.PI, 0, 0, 12)
  // The hat: white brim with bulbs, a tall red cone, a white bobble.
  const hy = fy + 0.82
  k.cyl(1.12, 1.12, 0.28, { color: '#ffffff', ...nod }, 0, hy, 0, 0, 0, 0, 16)
  k.cone(1.02, 1.85, { color: '#d32f2f', ...nod }, -0.1, hy + 1.04, 0, 0, 0, 0.14, 14)
  k.ball(0.26, { color: '#ffffff', glow: 0.4, ...nod }, -0.36, hy + 1.98, 0, 1, 1, 1, 8)
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2
    k.bulb(Math.cos(a) * 1.15, hy, Math.sin(a) * 1.15, BULB_COLOURS[i % BULB_COLOURS.length], PART.nod, [0, 1.6, 0])
  }
  // Two corner poles at the back with bunting to the front.
  for (const side of [1, -1]) {
    k.cyl(0.04, 0.04, 2.6, { color: '#d4a017' }, 1.35 * side, DECK_Y + 1.3, -3.0, 0, 0, 0, 6)
    k.cyl(0.04, 0.04, 2.6, { color: '#d4a017' }, 1.35 * side, DECK_Y + 1.3, 3.0, 0, 0, 0, 6)
    bunting(k, [1.35 * side, DECK_Y + 2.55, -3.0], [1.35 * side, DECK_Y + 2.55, 3.0], 12)
    k.bulb(1.35 * side, DECK_Y + 2.65, -3.0, '#fff3c4')
    k.bulb(1.35 * side, DECK_Y + 2.65, 3.0, '#fff3c4')
  }
}

function boatFloat(k: Kit): void {
  chassis(k, 9.2, '#1565c0', '#ffffff')
  // The water the boat rides on: a blue sheet with a white wave crest.
  k.box(2.9, 0.1, 9.0, { color: '#1e88e5', glow: 0.08 }, 0, DECK_Y + 0.05, 0)
  for (const side of [1, -1]) k.box(0.08, 0.08, 9.0, { color: '#e3f2fd', glow: 0.15 }, 1.42 * side, DECK_Y + 0.12, 0)
  // The chundan vallam: a long, low black hull, its stern sweeping high.
  k.box(0.9, 0.42, 6.6, { color: '#151515' }, 0, DECK_Y + 0.38, 0.4)
  k.cone(0.45, 1.4, { color: '#151515' }, 0, DECK_Y + 0.38, 4.35, Math.PI / 2, 0, 0, 4)
  for (const side of [1, -1]) k.box(0.05, 0.06, 6.6, { color: '#d4a017', glow: 0.3 }, 0.46 * side, DECK_Y + 0.6, 0.4)
  for (let i = 0; i < 8; i++) {
    const t = i / 7
    const z = -2.9 - 1.45 * Math.sin((t * Math.PI) / 2)
    const y = DECK_Y + 0.4 + 3.1 * t * t
    const w = 0.85 - 0.5 * t
    k.box(w, 0.5, 0.55, { color: '#151515' }, 0, y, z, -0.25 - 0.9 * t, 0, 0)
    k.box(w + 0.06, 0.06, 0.5, { color: '#d4a017', glow: 0.3 }, 0, y + 0.27, z, -0.25 - 0.9 * t, 0, 0)
  }
  k.ball(0.2, { color: '#ffd23f', glow: 0.8 }, 0, DECK_Y + 3.75, -4.4, 1, 1, 1, 8)
  // The oarsmen, in white, with red caps, oars down to the water.
  for (let i = 0; i < 10; i++) {
    const z = -2.2 + i * 0.55
    const side = i % 2 ? 1 : -1
    k.box(0.3, 0.42, 0.22, { color: '#fafafa' }, 0, DECK_Y + 0.8, z)
    k.ball(0.11, { color: SKIN }, 0, DECK_Y + 1.12, z, 1, 1, 1, 6)
    k.cyl(0.1, 0.11, 0.08, { color: '#d32f2f' }, 0, DECK_Y + 1.22, z, 0, 0, 0, 6)
    k.box(0.04, 0.04, 1.35, { color: '#a1887f' }, 0.55 * side, DECK_Y + 0.55, z, 0, Math.PI / 2, 0.5 * side)
  }
  // A muthukuda (festival parasol) amidships, turning.
  const spin = { part: PART.spin, pivot: [0, 0, 0.6] as [number, number, number] }
  k.cyl(0.03, 0.03, 1.7, { color: '#d4a017' }, 0, DECK_Y + 1.45, 0.6, 0, 0, 0, 5)
  k.cone(0.62, 0.42, { color: '#c62828', ...spin }, 0, DECK_Y + 2.42, 0.6, 0, 0, 0, 12)
  k.cyl(0.63, 0.63, 0.14, { color: '#d4a017', glow: 0.3, ...spin }, 0, DECK_Y + 2.16, 0.6, 0, 0, 0, 12)
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2
    k.bulb(Math.cos(a) * 0.64, DECK_Y + 2.08, 0.6 + Math.sin(a) * 0.64, BULB_COLOURS[i % BULB_COLOURS.length], PART.spin, [0, 0, 0.6])
  }
  // Pennants from the stern to the prow.
  bunting(k, [0, DECK_Y + 3.6, -4.3], [0, DECK_Y + 1.5, 4.6], 16)
}

function elephantFloat(k: Kit): void {
  chassis(k, 6.6, '#2e7d32')
  const grey = '#77706b'
  const y0 = DECK_Y
  for (const [x, z] of [[0.55, 1.1], [-0.55, 1.1], [0.55, -1.2], [-0.55, -1.2]] as const) {
    k.cyl(0.3, 0.34, 1.35, { color: grey }, x, y0 + 0.67, z, 0, 0, 0, 10)
    k.cyl(0.35, 0.35, 0.08, { color: '#d4a017' }, x, y0 + 0.1, z, 0, 0, 0, 10)
  }
  k.ball(1, { color: grey }, 0, y0 + 2.05, -0.1, 1.15, 1.0, 1.8, 14)
  const nod = { part: PART.nod, pivot: [0, y0 + 2.4, 1.4] as [number, number, number] }
  k.ball(0.85, { color: grey, ...nod }, 0, y0 + 2.55, 1.85, 1, 1.05, 0.95, 14)
  // The trunk, in tapering segments curling forward at the tip.
  const segs: [number, number, number, number][] = [
    [0, y0 + 2.05, 2.55, 0.3],
    [0, y0 + 1.6, 2.68, 0.26],
    [0, y0 + 1.15, 2.72, 0.22],
    [0, y0 + 0.75, 2.78, 0.18],
    [0, y0 + 0.5, 2.95, 0.15],
  ]
  for (const [x, y, z, r] of segs) k.cyl(r * 0.9, r, 0.5, { color: grey, ...nod }, x, y, z, 0.15, 0, 0, 10)
  for (const side of [1, -1]) {
    // Tusks.
    k.cone(0.08, 0.8, { color: '#fffde7', ...nod }, 0.3 * side, y0 + 1.95, 2.75, 1.9, 0, 0, 8)
    // Eyes.
    k.ball(0.07, { color: '#111111', ...nod }, 0.48 * side, y0 + 2.8, 2.45, 1, 1, 1, 6)
    // Ears, flapping.
    k.ball(0.8, { color: '#6d6661', part: PART.ear, pivot: [0.72 * side, y0 + 2.6, 2.0] }, 0.85 * side, y0 + 2.55, 1.55, 0.16, 1.0, 0.9, 12)
  }
  // THE NETTIPATTAM: the golden caparison over the forehead and down the trunk.
  k.ball(0.6, { color: '#d4a017', glow: 0.35, ...nod }, 0, y0 + 2.3, 2.67, 0.8, 1.65, 0.12, 12, 0.3)
  for (let i = 0; i < 7; i++) {
    const y = y0 + 3.05 - i * 0.22
    k.add(new OctahedronGeometry(0.06, 0), { color: i % 2 ? '#e53935' : '#fff59d', glow: 0.9, ...nod }, 0, y, 2.82 - i * 0.03)
  }
  for (let i = -3; i <= 3; i++) k.ball(0.05, { color: '#ffd54f', glow: 0.6, ...nod }, i * 0.1, y0 + 1.35, 2.98, 1, 1, 1, 6)
  // A red, gold-bordered blanket on its back.
  k.box(2.05, 0.06, 1.9, { color: '#b71c1c' }, 0, y0 + 3.02, -0.2)
  k.box(2.12, 0.05, 1.97, { color: '#d4a017', glow: 0.2 }, 0, y0 + 2.99, -0.2)
  // A muthukuda over it, turning.
  const spin = { part: PART.spin, pivot: [0, 0, -0.2] as [number, number, number] }
  k.cyl(0.03, 0.03, 1.5, { color: '#d4a017' }, 0, y0 + 3.75, -0.2, 0, 0, 0, 5)
  k.cone(0.75, 0.5, { color: '#ad1457', ...spin }, 0, y0 + 4.75, -0.2, 0, 0, 0, 12)
  k.cyl(0.76, 0.76, 0.18, { color: '#d4a017', glow: 0.35, ...spin }, 0, y0 + 4.45, -0.2, 0, 0, 0, 12)
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2
    k.bulb(Math.cos(a) * 0.77, y0 + 4.34, -0.2 + Math.sin(a) * 0.77, BULB_COLOURS[i % BULB_COLOURS.length], PART.spin, [0, 0, -0.2])
  }
  k.cone(0.07, 0.25, { color: '#d4a017', glow: 0.5, ...spin }, 0, y0 + 5.12, -0.2)
  for (const side of [1, -1]) {
    k.cyl(0.04, 0.04, 2.2, { color: '#d4a017' }, 1.35 * side, y0 + 1.1, -3.0, 0, 0, 0, 6)
    bunting(k, [1.35 * side, y0 + 2.15, -3.0], [0.4 * side, y0 + 3.05, -1.1], 6)
  }
}

function newYearFloat(k: Kit): void {
  chassis(k, 7.0, '#4a148c')
  // A tall gold frame along the float, with HAPPY NEW YEAR 2027 on both faces,
  // so it reads from either side of the route.
  const cy = DECK_Y + 2.05
  k.box(0.14, 1.62, 5.6, { color: '#d4a017', glow: 0.25 }, 0, cy, 0)
  k.text(5.3, 1.32, ATLAS_REGION.newYear, 0, cy, 0, true, 0.55, 0.075)
  for (const z of [-2.6, 2.6]) k.box(0.16, 1.4, 0.16, { color: '#d4a017' }, 0, DECK_Y + 0.7, z)
  for (let i = 0; i <= 22; i++) {
    const z = -2.75 + (5.5 * i) / 22
    for (const side of [1, -1]) {
      k.bulb(0.1 * side, cy + 0.84, z, BULB_COLOURS[i % BULB_COLOURS.length])
      k.bulb(0.1 * side, cy - 0.84, z, BULB_COLOURS[(i + 3) % BULB_COLOURS.length])
    }
  }
  // A big gold star on top, turning.
  const sp = { part: PART.spin, pivot: [0, 0, 0] as [number, number, number] }
  k.add(new OctahedronGeometry(0.75, 0), { color: '#ffd54f', glow: 0.9, ...sp }, 0, cy + 1.55, 0, 0, 0, 0, 1, 1, 0.3)
  k.add(new OctahedronGeometry(0.75, 0), { color: '#ffd54f', glow: 0.9, ...sp }, 0, cy + 1.55, 0, 0, 0, Math.PI / 4, 0.7, 0.7, 0.3)
  k.cyl(0.04, 0.04, 0.7, { color: '#d4a017' }, 0, cy + 0.95, 0, 0, 0, 0, 5)
  // Balloons at the four corners.
  const balloons = ['#e53935', '#fdd835', '#1e88e5', '#43a047', '#ff7043', '#ab47bc']
  let b = 0
  for (const x of [1.15, -1.15]) {
    for (const z of [3.0, -3.0]) {
      k.cyl(0.01, 0.01, 1.6, { color: '#eeeeee' }, x, DECK_Y + 0.8, z, 0, 0, 0, 3)
      for (let j = 0; j < 3; j++) {
        k.ball(0.22, { color: balloons[b++ % balloons.length], glow: 0.15 }, x + (j - 1) * 0.2, DECK_Y + 1.75 + (j % 2) * 0.25, z, 1, 1.2, 1, 8)
      }
    }
  }
}

function banner(k: Kit): void {
  // Two poles, a gold bar across the top, and the cloth: FORT KOCHI CARNIVAL 2027.
  const w = BANNER_HALF_SPAN * 2
  for (const side of [1, -1]) {
    k.cyl(0.035, 0.035, 2.75, { color: '#8d6e63' }, BANNER_HALF_SPAN * side, 1.375, 0.32, 0, 0, 0, 6)
    k.ball(0.07, { color: '#ffd54f', glow: 0.6 }, BANNER_HALF_SPAN * side, 2.78, 0.32, 1, 1, 1, 6)
  }
  k.cyl(0.03, 0.03, w, { color: '#d4a017', glow: 0.2 }, 0, 2.6, 0.32, 0, 0, Math.PI / 2, 6)
  k.box(w - 0.15, 0.92, 0.03, { color: '#b71c1c' }, 0, 2.12, 0.32)
  k.text(w - 0.3, 0.78, ATLAS_REGION.banner, 0, 2.12, 0.32, false, 0.5, 0.02)
  for (let i = 0; i <= 12; i++) k.bulb(-w / 2 + 0.1 + ((w - 0.2) * i) / 12, 2.66, 0.32, BULB_COLOURS[i % BULB_COLOURS.length])
  for (let i = 0; i < 9; i++) k.cone(0.05, 0.16, { color: '#ffd54f' }, -w / 2 + 0.3 + ((w - 0.6) * i) / 8, 1.58, 0.32, Math.PI, 0, 0, 4)
}

function sign(k: Kit): void {
  // Two posts and a board: CARNIVAL PARADE, and when the next one starts.
  for (const side of [1, -1]) k.cyl(0.06, 0.07, 2.9, { color: '#5d4037' }, 1.05 * side, 1.45, 0, 0, 0, 0, 6)
  k.box(2.3, 1.75, 0.08, { color: '#4a148c' }, 0, 2.05, 0)
  k.text(2.12, 1.59, ATLAS_REGION.sign, 0, 2.05, 0, false, 0.5, 0.045)
  for (let i = 0; i <= 10; i++) {
    const x = -1.12 + (2.24 * i) / 10
    k.bulb(x, 2.96, 0, BULB_COLOURS[i % BULB_COLOURS.length])
    k.bulb(x, 1.14, 0, BULB_COLOURS[(i + 2) % BULB_COLOURS.length])
  }
}

/* ------------------------------------------------------------ assembly --- */

const FIGURE_BUILDERS: Record<number, (k: Kit) => void> = {
  [FIGURE_VARIANT.walker]: walker,
  [FIGURE_VARIANT.drummer]: drummer,
  [FIGURE_VARIANT.kathakali]: kathakali,
  [FIGURE_VARIANT.theyyam]: theyyam,
  [FIGURE_VARIANT.mask]: maskWaver,
}

const FLOAT_BUILDERS: Record<number, (k: Kit) => void> = {
  [FLOAT_VARIANT.pappanji]: pappanjiFloat,
  [FLOAT_VARIANT.boat]: boatFloat,
  [FLOAT_VARIANT.elephant]: elephantFloat,
  [FLOAT_VARIANT.newYear]: newYearFloat,
  [FLOAT_VARIANT.banner]: banner,
  [FLOAT_VARIANT.sign]: sign,
}

/** One unit's own geometry (unit frame), for the tests' triangle counts. */
export function buildFigure(variant: number): BufferGeometry {
  const k = new Kit()
  FIGURE_BUILDERS[variant](k)
  return k.merge()
}

export function buildFloat(variant: number): BufferGeometry {
  const k = new Kit()
  FLOAT_BUILDERS[variant](k)
  return k.merge()
}

/**
 * The draw order of the units in the one mesh, and the index each has in the
 * material's per-unit uniforms: the marchers in column order, then the floats
 * and banner in column order, then the sign.
 */
export const UNIT_ORDER: readonly { kind: 'figure' | 'float' | 'sign'; index: number }[] = [
  ...FIGURE_UNITS.map((_u, index) => ({ kind: 'figure' as const, index })),
  ...FLOAT_UNITS.map((_u, index) => ({ kind: 'float' as const, index })),
  { kind: 'sign' as const, index: 0 },
]
export const UNIT_COUNT = UNIT_ORDER.length

/** Everything, merged: one geometry, one draw call. `aUnit` says whose each vertex is. */
export function buildParadeGeometry(): BufferGeometry {
  const cache = new Map<string, BufferGeometry>()
  const parts: BufferGeometry[] = []
  UNIT_ORDER.forEach((slot, unit) => {
    const key =
      slot.kind === 'figure'
        ? `f${figureLook(FIGURE_UNITS[slot.index].kind).variant}`
        : slot.kind === 'float'
          ? `v${floatVariant(FLOAT_UNITS[slot.index].kind)}`
          : 'sign'
    let g = cache.get(key)
    if (!g) {
      g =
        slot.kind === 'figure'
          ? buildFigure(figureLook(FIGURE_UNITS[slot.index].kind).variant)
          : slot.kind === 'float'
            ? buildFloat(floatVariant(FLOAT_UNITS[slot.index].kind))
            : buildFloat(FLOAT_VARIANT.sign)
      cache.set(key, g)
    }
    const copy = g.clone()
    const n = copy.getAttribute('position').count
    copy.setAttribute('aUnit', new BufferAttribute(new Float32Array(n).fill(unit), 1))
    parts.push(copy)
  })
  const merged = mergeGeometries(parts, false)
  for (const p of parts) p.dispose()
  for (const g of cache.values()) g.dispose()
  if (!merged) throw new Error('parade geometry: units did not merge')
  return merged
}

/** Triangles in a non-indexed geometry. */
export function triangleCount(g: BufferGeometry): number {
  return g.index ? g.index.count / 3 : g.getAttribute('position').count / 3
}
