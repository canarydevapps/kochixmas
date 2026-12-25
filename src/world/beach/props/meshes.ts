/**
 * The beach toys' meshes: one InstancedMesh per kind, built once.
 *
 *   balls     vertex-coloured six-panel sphere            1 draw call
 *   ducks     body, head, tail, beak, eyes, merged        1 draw call
 *   balloons  a sphere and its knot, tinted per instance  1 draw call
 *   kites     the sail's two colours, tinted per instance 2 draw calls
 *   strings   balloon strings, kite lines and stakes      1 draw call
 *
 * Two plain Lambert materials (one vertex-coloured, one tinted), no lights,
 * no textures, no shader patches: the programs are the ordinary instanced
 * Lambert ones and compile once, with everything else.
 */

import {
  BoxGeometry,
  BufferGeometry,
  Color,
  ConeGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

import type { Catalog } from './catalog'

const BALL_PANELS = ['#e8322f', '#ffffff', '#2a72e0', '#ffd400', '#2bb35a', '#ffffff'].map((c) => new Color(c))
const WHITE = new Color('#ffffff')
const DUCK_YELLOW = new Color('#ffd21a')
const DUCK_BEAK = new Color('#ff7a00')
const DUCK_EYE = new Color('#1c1c1c')

/** Non-indexed copy of `g`, transformed, every vertex coloured by its face. */
function painted(g: BufferGeometry, m: Matrix4 | null, colourOf: (centroid: Vector3) => Color): BufferGeometry {
  const flat = g.index ? g.toNonIndexed() : g.clone()
  g.dispose()
  if (m) flat.applyMatrix4(m)
  flat.deleteAttribute('uv')
  const pos = flat.getAttribute('position')
  const colours = new Float32Array(pos.count * 3)
  const c = new Vector3()
  const v = new Vector3()
  for (let f = 0; f < pos.count / 3; f++) {
    c.set(0, 0, 0)
    for (let k = 0; k < 3; k++) c.add(v.fromBufferAttribute(pos, f * 3 + k))
    c.multiplyScalar(1 / 3)
    const colour = colourOf(c)
    for (let k = 0; k < 3; k++) colour.toArray(colours, (f * 3 + k) * 3)
  }
  flat.setAttribute('color', new Float32BufferAttribute(colours, 3))
  return flat
}

const at = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) =>
  new Matrix4().compose(
    new Vector3(x, y, z),
    new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), ry).multiply(
      new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), rx).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), rz)),
    ),
    new Vector3(sx, sy, sz),
  )

/** A unit beach ball (radius 1): six coloured gores, white caps. */
export function buildBallGeometry(): BufferGeometry {
  return painted(new SphereGeometry(1, 14, 10), null, (c) => {
    const n = c.clone().normalize()
    if (Math.abs(n.y) > 0.88) return WHITE
    const a = Math.atan2(n.z, n.x)
    return BALL_PANELS[Math.floor(((a + Math.PI) / (Math.PI * 2)) * 6) % 6]
  })
}

/**
 * A unit rubber duck (scale 1), beak along +x, its ORIGIN AT THE BODY'S
 * CENTRE (the physics sphere's centre), 0.1 above the old float pivot.
 */
export function buildDuckGeometry(): BufferGeometry {
  const o = -0.1
  const parts = [
    painted(new SphereGeometry(1, 10, 7), at(0, 0.1 + o, 0, 0, 0, 0, 0.42, 0.26, 0.3), () => DUCK_YELLOW),
    painted(new ConeGeometry(0.12, 0.22, 5), at(-0.38, 0.24 + o, 0, 0, 0, 0.9), () => DUCK_YELLOW),
    painted(new SphereGeometry(1, 8, 6), at(0.22, 0.42 + o, 0, 0, 0, 0, 0.19, 0.19, 0.19), () => DUCK_YELLOW),
    painted(new ConeGeometry(0.08, 0.18, 5), at(0.45, 0.39 + o, 0, 0, 0, -Math.PI / 2, 1, 1, 0.6), () => DUCK_BEAK),
    painted(new SphereGeometry(0.03, 4, 3), at(0.36, 0.48 + o, -0.11), () => DUCK_EYE),
    painted(new SphereGeometry(0.03, 4, 3), at(0.36, 0.48 + o, 0.11), () => DUCK_EYE),
  ]
  const merged = mergeGeometries(parts, false)
  for (const p of parts) p.dispose()
  if (merged === null) throw new Error('beach toys: duck parts did not merge')
  return merged
}

/** A unit balloon (radius 1, 1.18 tall) with its knot under it. White: tinted per instance. */
export function buildBalloonGeometry(): BufferGeometry {
  const body = new SphereGeometry(1, 10, 8)
  body.scale(1, 1.18, 1)
  const knot = new ConeGeometry(0.16, 0.22, 5)
  knot.translate(0, -1.24, 0)
  const merged = mergeGeometries([body.toNonIndexed(), knot.toNonIndexed()], false)
  body.dispose()
  knot.dispose()
  if (merged === null) throw new Error('beach toys: balloon did not merge')
  merged.deleteAttribute('uv')
  return merged
}

/**
 * A unit kite (size 1) in its own frame: sail in the xy plane facing +z (its
 * flyer), top at +y, the tail of bows trailing down and away (-y, -z).
 * `half` 0 is the first colour's panels and the even bows, 1 the second's.
 */
export function buildKiteGeometry(half: 0 | 1): BufferGeometry {
  const top = [0, 0.62, 0]
  const bottom = [0, -0.62, 0]
  const left = [-0.42, 0.18, 0]
  const right = [0.42, 0.18, 0]
  const mid = [0, 0.18, 0.04]
  const tris: number[][][] =
    half === 0
      ? [
          [top, left, mid],
          [mid, bottom, right],
        ]
      : [
          [top, mid, right],
          [left, bottom, mid],
        ]
  const bows = 6
  for (let i = 1; i <= bows; i++) {
    if (i % 2 !== half) continue
    const p = [bottom[0], bottom[1] - 0.42 * i, bottom[2] - 0.22 * i]
    tris.push([
      [p[0] - 0.14, p[1] + 0.06, p[2]],
      [p[0] - 0.14, p[1] - 0.06, p[2]],
      p,
    ])
    tris.push([
      p,
      [p[0] + 0.14, p[1] - 0.06, p[2]],
      [p[0] + 0.14, p[1] + 0.06, p[2]],
    ])
  }
  const positions: number[] = []
  const normals: number[] = []
  for (const t of tris) {
    for (const v of t) {
      positions.push(v[0], v[1], v[2])
      normals.push(0, 0, 1)
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(positions, 3))
  g.setAttribute('normal', new Float32BufferAttribute(normals, 3))
  g.computeBoundingSphere()
  return g
}

/** A unit string: a thin square rod from y = 0 to y = 1. */
export function buildStringGeometry(): BufferGeometry {
  const g = new BoxGeometry(1, 1, 1)
  g.translate(0, 0.5, 0)
  g.deleteAttribute('uv')
  return g
}

export type ToyMeshes = {
  balls: InstancedMesh
  ducks: InstancedMesh
  balloons: InstancedMesh
  kitesA: InstancedMesh
  kitesB: InstancedMesh
  strings: InstancedMesh
  materials: { painted: MeshLambertMaterial; tinted: MeshLambertMaterial }
  all: InstancedMesh[]
}

/** Strings allowed at once: balloons' + kites' lines + stakes, with room. */
export const KITE_LINE_SEGMENTS = 6

function instanced(name: string, g: BufferGeometry, m: MeshLambertMaterial, count: number): InstancedMesh {
  const mesh = new InstancedMesh(g, m, Math.max(1, count))
  mesh.name = name
  mesh.instanceMatrix.setUsage(DynamicDrawUsage)
  // Spread along 50 m of beach and up to the kites: one sphere would be huge
  // anyway, and the beach is small.
  mesh.frustumCulled = false
  mesh.matrixAutoUpdate = false
  // No shadows: the old merged props cast none either.
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.count = Math.max(1, count)
  return mesh
}

export function buildToyMeshes(catalog: Catalog): ToyMeshes {
  const paintedMat = new MeshLambertMaterial({ vertexColors: true })
  paintedMat.name = 'beach-toys-painted'
  const tinted = new MeshLambertMaterial({ side: DoubleSide })
  tinted.name = 'beach-toys-tinted'

  const balls = instanced('beach-balls', buildBallGeometry(), paintedMat, catalog.balls.length)
  const ducks = instanced('beach-ducks', buildDuckGeometry(), paintedMat, catalog.ducks.length)
  const balloons = instanced('beach-balloons', buildBalloonGeometry(), tinted, catalog.balloons.length)
  const kitesA = instanced('beach-kites-a', buildKiteGeometry(0), tinted, catalog.kites.length)
  const kitesB = instanced('beach-kites-b', buildKiteGeometry(1), tinted, catalog.kites.length)
  const stringCount = catalog.balloons.length + catalog.kites.length * (KITE_LINE_SEGMENTS + 1) + 4
  const strings = instanced('beach-strings', buildStringGeometry(), tinted, stringCount)

  // Colours are set BEFORE the first draw so the instanced-colour program is
  // the one compiled, once.
  const c = new Color()
  for (const b of catalog.balloons) balloons.setColorAt(b.slot, c.set(b.colour))
  for (const k of catalog.kites) {
    kitesA.setColorAt(k.slot, c.set(k.colours[0]))
    kitesB.setColorAt(k.slot, c.set(k.colours[1]))
  }
  for (let i = 0; i < stringCount; i++) strings.setColorAt(i, c.set('#f6f6f0'))
  // The first slots are the kites' wooden stakes.
  for (let i = 0; i < catalog.kites.length; i++) strings.setColorAt(i, c.set('#8a6440'))
  const hidden = new Matrix4().makeScale(0, 0, 0)
  for (const mesh of [balls, ducks, balloons, kitesA, kitesB, strings]) {
    for (let i = 0; i < mesh.count; i++) mesh.setMatrixAt(i, hidden)
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }
  const all = [balls, ducks, balloons, kitesA, kitesB, strings]
  return { balls, ducks, balloons, kitesA, kitesB, strings, materials: { painted: paintedMat, tinted }, all }
}

export function disposeToyMeshes(m: ToyMeshes): void {
  for (const mesh of m.all) {
    mesh.geometry.dispose()
    mesh.dispose()
  }
  m.materials.painted.dispose()
  m.materials.tinted.dispose()
}
