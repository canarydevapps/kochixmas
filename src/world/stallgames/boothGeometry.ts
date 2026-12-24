/**
 * The two game booths as THREE merged meshes and one instanced mesh:
 *
 *   body     every pole, panel, counter, step, bottle, ring and teddy, both
 *            booths, one geometry with vertex colours        -> 1 draw call
 *   bulbs    the festoon bulbs along both eaves              -> 1 draw call
 *   signs    the two painted name boards, one texture atlas  -> 1 draw call
 *   balloons the balloon board, instanced spheres            -> 1 draw call
 *
 * Built once, in world coordinates, so nothing moves and nothing is computed
 * per frame. Local booth frame: origin on the ground at the booth centre, +z
 * out of the counter towards the player, rotated by the booth's yaw exactly as
 * the stall kit does it (`stallLayout.stallBasis`).
 */
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  Euler,
  Matrix4,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { BALLOON_COLOURS, GOLD_COLOUR, makeBoard } from './balloonShoot'
import { BOOTH_DEPTH, BOOTH_WIDTH, type BoothSite } from './config'
import { PEGS } from './ringToss'

const HALF_W = BOOTH_WIDTH / 2
const HALF_D = BOOTH_DEPTH / 2
const POLE_H = 2.55
const COUNTER_H = 1.0

/** The ring-toss table, in the booth's frame. */
export const TABLE = { x0: -0.85, x1: 1.15, front: 0.45, stepDepth: 0.4, stepTop: [0.95, 1.1, 1.25] } as const
/** The balloon board, in the booth's frame. */
export const BOARD = { x0: -1.2, x1: 1.2, top: 2.3, bottom: 1.1, z: -HALF_D + 0.08 } as const
/** Where each booth's vendor stands, in the booth's frame (beside the game). */
export const VENDOR_SPOT: Record<BoothSite['id'], { x: number; z: number }> = {
  ringtoss: { x: -1.15, z: 0.22 },
  balloons: { x: -1.05, z: 0.2 },
}

type Piece = BufferGeometry

const tmpColor = new Color()

function paint(geometry: BufferGeometry, colour: string, shade = 1): BufferGeometry {
  // Every piece is merged, so every piece must carry the same attributes.
  const g = geometry.index ? geometry.toNonIndexed() : geometry
  if (g !== geometry) geometry.dispose()
  const count = g.getAttribute('position').count
  const colours = new Float32Array(count * 3)
  tmpColor.set(colour).multiplyScalar(shade)
  for (let i = 0; i < count; i++) {
    colours[i * 3] = tmpColor.r
    colours[i * 3 + 1] = tmpColor.g
    colours[i * 3 + 2] = tmpColor.b
  }
  g.setAttribute('color', new BufferAttribute(colours, 3))
  return g
}

const m4 = new Matrix4()
const q = new Quaternion()
const e = new Euler()
const v = new Vector3()
const one = new Vector3(1, 1, 1)

function place(g: BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): BufferGeometry {
  q.setFromEuler(e.set(rx, ry, rz))
  m4.compose(v.set(x, y, z), q, one.set(sx, sy, sz))
  g.applyMatrix4(m4)
  return g
}

function box(out: Piece[], w: number, h: number, d: number, x: number, y: number, z: number, colour: string, rx = 0): void {
  out.push(paint(place(new BoxGeometry(w, h, d), x, y, z, rx), colour))
}

function ball(out: Piece[], r: number, x: number, y: number, z: number, colour: string, sy = 1): void {
  out.push(paint(place(new SphereGeometry(r, 8, 6), x, y, z, 0, 0, 0, 1, sy, 1), colour))
}

/** Poles, counter, back and side cloth, the striped awning and the sign board. */
function frame(out: Piece[], cloth: string, trim: string): void {
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      box(out, 0.07, POLE_H, 0.07, sx * (HALF_W - 0.04), POLE_H / 2, sz * (HALF_D - 0.04), '#6b4a2e')
    }
  }
  // Counter: a plank top over a striped skirt.
  box(out, BOOTH_WIDTH, 0.06, 0.34, 0, COUNTER_H, HALF_D - 0.17, '#8a5a32')
  const stripes = 8
  for (let i = 0; i < stripes; i++) {
    const w = BOOTH_WIDTH / stripes
    box(out, w, COUNTER_H - 0.03, 0.03, -HALF_W + w * (i + 0.5), (COUNTER_H - 0.03) / 2, HALF_D - 0.02, i % 2 ? '#f4efe6' : trim)
  }
  // Back cloth and the two side cloths, full height.
  box(out, BOOTH_WIDTH - 0.08, POLE_H - 0.1, 0.03, 0, (POLE_H - 0.1) / 2 + 0.05, -HALF_D + 0.03, cloth)
  for (const sx of [-1, 1]) {
    box(out, 0.03, 1.45, BOOTH_DEPTH - 0.1, sx * (HALF_W - 0.03), COUNTER_H + 0.75, 0, cloth, 0)
    box(out, 0.03, COUNTER_H, BOOTH_DEPTH - 0.1, sx * (HALF_W - 0.03), COUNTER_H / 2, 0, '#5a3a24')
  }
  // The awning: alternate stripes, sloping down to the front so rain runs off.
  const slope = Math.atan2(0.3, BOOTH_DEPTH + 0.3)
  const bands = 7
  for (let i = 0; i < bands; i++) {
    const w = (BOOTH_WIDTH + 0.3) / bands
    box(out, w, 0.04, BOOTH_DEPTH + 0.35, -(BOOTH_WIDTH + 0.3) / 2 + w * (i + 0.5), POLE_H + 0.12, 0.08, i % 2 ? '#f4efe6' : trim, slope)
  }
  // Valance along the front edge.
  box(out, BOOTH_WIDTH + 0.3, 0.2, 0.03, 0, POLE_H - 0.02, HALF_D + 0.24, trim)
  // The sign board's backing and posts.
  box(out, 2.5, 0.52, 0.06, 0, POLE_H + 0.55, HALF_D + 0.18, '#2b2a33')
}

function teddy(out: Piece[], x: number, y: number, z: number, fur: string): void {
  ball(out, 0.1, x, y, z, fur, 1.1)
  ball(out, 0.075, x, y + 0.15, z + 0.01, fur)
  ball(out, 0.03, x - 0.055, y + 0.21, z, fur)
  ball(out, 0.03, x + 0.055, y + 0.21, z, fur)
  ball(out, 0.025, x, y + 0.14, z + 0.075, '#f1dcc0')
}

function ringTossProps(out: Piece[]): void {
  const { x0, x1, front, stepDepth, stepTop } = TABLE
  const width = x1 - x0
  const cx = (x0 + x1) / 2
  for (let s = 0; s < 3; s++) {
    const zc = front - stepDepth * (s + 0.5)
    // Each step is a solid block from the ground up, cloth-covered.
    box(out, width, stepTop[s], stepDepth, cx, stepTop[s] / 2, zc, s % 2 ? '#2e7d32' : '#1b5e20')
  }
  // Bottles on the steps, exactly where the mini-game's pegs are.
  for (const peg of PEGS) {
    const x = cx + peg.u * (width / 2) * 0.9
    const zc = front - stepDepth * (peg.step + 0.5)
    const top = TABLE.stepTop[peg.step]
    out.push(paint(place(new CylinderGeometry(0.035, 0.045, 0.2, 8), x, top + 0.1, zc), '#2f8f4e', 0.8))
    out.push(paint(place(new CylinderGeometry(0.015, 0.02, 0.08, 6), x, top + 0.24, zc), '#2f8f4e', 0.8))
  }
  // A stack of rings on a hook by the counter.
  for (let i = 0; i < 4; i++) {
    out.push(paint(place(new TorusGeometry(0.075, 0.012, 5, 14), 1.25, 1.15 - i * 0.02, HALF_D - 0.2, Math.PI / 2), i % 2 ? '#ff7043' : '#ffca28'))
  }
  // The prize shelf: teddies along the back cloth.
  box(out, 2.6, 0.04, 0.25, 0, 1.6, -HALF_D + 0.15, '#8a5a32')
  const furs = ['#8d5a32', '#f48fb1', '#efe6d6', '#a1887f', '#8d5a32']
  for (let i = 0; i < 5; i++) teddy(out, -1.0 + i * 0.5, 1.72, -HALF_D + 0.16, furs[i])
}

function balloonProps(out: Piece[]): void {
  // Cork board the balloons are tied to.
  box(out, BOARD.x1 - BOARD.x0 + 0.1, BOARD.top - BOARD.bottom + 0.2, 0.05, 0, (BOARD.top + BOARD.bottom) / 2, BOARD.z, '#b7865a')
  // Two toy guns lying on the counter.
  for (const x of [0.4, 0.95]) {
    box(out, 0.42, 0.05, 0.07, x, COUNTER_H + 0.06, HALF_D - 0.17, '#4e342e')
    box(out, 0.3, 0.03, 0.03, x + 0.3, COUNTER_H + 0.07, HALF_D - 0.17, '#212121')
  }
  // Prizes hung down the side cloths.
  teddy(out, -HALF_W + 0.18, 1.55, 0.25, '#8d5a32')
  teddy(out, HALF_W - 0.18, 1.55, 0.25, '#f48fb1')
}

function bulbs(out: Piece[]): void {
  const colours = ['#ffe082', '#ff5252', '#69f0ae', '#40c4ff', '#ffe082']
  const n = 9
  for (let i = 0; i < n; i++) {
    const x = -HALF_W - 0.1 + ((BOOTH_WIDTH + 0.2) * i) / (n - 1)
    ball(out, 0.04, x, POLE_H - 0.16, HALF_D + 0.27, colours[i % colours.length])
  }
}

/** One booth's board placement for the textured sign. */
function signPlane(index: number): BufferGeometry {
  const plane = new PlaneGeometry(2.36, 0.44)
  // The atlas holds one sign per half, top half first.
  const uv = plane.getAttribute('uv') as BufferAttribute
  for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * 0.5 + (index === 0 ? 0.5 : 0))
  place(plane, 0, POLE_H + 0.55, HALF_D + 0.215)
  return plane
}

function toWorld(g: BufferGeometry, site: BoothSite): BufferGeometry {
  q.setFromEuler(e.set(0, site.yaw, 0))
  m4.compose(v.set(site.x, 0, site.z), q, one.set(1, 1, 1))
  g.applyMatrix4(m4)
  return g
}

export type BoothMeshes = {
  body: BufferGeometry
  bulbs: BufferGeometry
  signs: BufferGeometry
  /** Balloon instance transforms and colours, world frame. */
  balloons: { matrices: Float32Array; colours: Float32Array; count: number }
}

function mergeOrThrow(pieces: BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries(pieces, false)
  for (const p of pieces) p.dispose()
  if (!merged) throw new Error('stallgames: booth pieces did not merge')
  return merged
}

/** A deterministic rng so the board looks the same for everyone. */
function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

export function buildBoothMeshes(sites: readonly BoothSite[]): BoothMeshes {
  const body: BufferGeometry[] = []
  const lights: BufferGeometry[] = []
  const signs: BufferGeometry[] = []
  const balloonMatrices: number[] = []
  const balloonColours: number[] = []

  sites.forEach((site, index) => {
    const local: Piece[] = []
    if (site.id === 'ringtoss') {
      frame(local, '#7b1f2b', '#c62828')
      ringTossProps(local)
    } else {
      frame(local, '#1a2f6b', '#1565c0')
      balloonProps(local)
      const board = makeBoard(seeded(31))
      const bw = BOARD.x1 - BOARD.x0
      const bh = BOARD.top - BOARD.bottom
      const boothMatrix = new Matrix4().compose(
        new Vector3(site.x, 0, site.z),
        new Quaternion().setFromEuler(new Euler(0, site.yaw, 0)),
        new Vector3(1, 1, 1),
      )
      const local4 = new Matrix4()
      for (const b of board) {
        const r = b.radius * bw * 0.85
        local4.compose(
          v.set(BOARD.x0 + b.x * bw, BOARD.top - b.y * bh, BOARD.z + 0.05 + r),
          q.identity(),
          one.set(r, r * 1.2, r),
        )
        local4.premultiply(boothMatrix)
        balloonMatrices.push(...local4.elements)
        tmpColor.set(b.colour < 0 ? GOLD_COLOUR : BALLOON_COLOURS[b.colour])
        balloonColours.push(tmpColor.r, tmpColor.g, tmpColor.b)
      }
    }
    for (const g of local) body.push(toWorld(g, site))
    const bulbPieces: Piece[] = []
    bulbs(bulbPieces)
    for (const g of bulbPieces) lights.push(toWorld(g, site))
    signs.push(toWorld(signPlane(index), site))
  })

  return {
    body: mergeOrThrow(body),
    bulbs: mergeOrThrow(lights),
    signs: mergeOrThrow(signs),
    balloons: {
      matrices: new Float32Array(balloonMatrices),
      colours: new Float32Array(balloonColours),
      count: balloonColours.length / 3,
    },
  }
}

/** The painted name boards, one per half of a 512 x 256 canvas. */
export function paintSigns(titles: readonly string[]): CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const fills = ['#c62828', '#1565c0']
  titles.forEach((title, i) => {
    const y = i * 128
    ctx.fillStyle = '#fff3c4'
    ctx.fillRect(0, y, 512, 128)
    ctx.fillStyle = fills[i % fills.length]
    ctx.fillRect(8, y + 8, 496, 112)
    ctx.fillStyle = '#fff8e1'
    ctx.font = 'bold 64px system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(title.toUpperCase(), 256, y + 66, 470)
  })
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return texture
}
