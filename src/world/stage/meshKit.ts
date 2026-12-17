/**
 * Small geometry helpers shared by the stage, the stalls and the shopfronts.
 *
 * Everything here exists for one reason: a festival site is made of hundreds of
 * sticks and panels, and on a phone each one must NOT be its own draw call.
 * These builders take a list of struts or panels and hand back a single merged
 * BufferGeometry, so a whole truss tower, a stall frame or a run of crowd
 * barrier is one mesh.
 */

import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  Euler,
  Matrix4,
  Quaternion,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export type Strut = {
  from: Vector3 | [number, number, number]
  to: Vector3 | [number, number, number]
  radius: number
}

export type Panel = {
  /** Centre of the box. */
  at: [number, number, number]
  size: [number, number, number]
  /** Y rotation, radians. */
  yaw?: number
  /** X rotation applied after yaw, radians — for angled roofs and PA hangs. */
  pitch?: number
}

const scratchFrom = new Vector3()
const scratchTo = new Vector3()
const scratchMid = new Vector3()
const scratchDir = new Vector3()
const scratchQuat = new Quaternion()
const scratchScale = new Vector3()
const scratchMatrix = new Matrix4()
// Yaw first, then pitch, which is how a flown speaker or a sloped roof reads.
const scratchEuler = new Euler(0, 0, 0, 'YXZ')
const UP = new Vector3(0, 1, 0)

function toVector(value: Vector3 | [number, number, number], out: Vector3): Vector3 {
  if (Array.isArray(value)) return out.set(value[0], value[1], value[2])
  return out.copy(value)
}

/**
 * Merge a list of struts into one geometry. Each strut becomes a cylinder of
 * the given radius running from `from` to `to`.
 *
 * @param radialSegments 5–6 is plenty for scaffolding seen from 20 m away.
 */
export function mergeStruts(struts: readonly Strut[], radialSegments = 6): BufferGeometry {
  const unit = new CylinderGeometry(1, 1, 1, radialSegments, 1, true)
  const pieces: BufferGeometry[] = []
  for (const strut of struts) {
    toVector(strut.from, scratchFrom)
    toVector(strut.to, scratchTo)
    scratchDir.subVectors(scratchTo, scratchFrom)
    const length = scratchDir.length()
    if (length < 1e-4) continue
    scratchDir.divideScalar(length)
    scratchQuat.setFromUnitVectors(UP, scratchDir)
    scratchMid.addVectors(scratchFrom, scratchTo).multiplyScalar(0.5)
    scratchScale.set(strut.radius, length, strut.radius)
    scratchMatrix.compose(scratchMid, scratchQuat, scratchScale)
    pieces.push(unit.clone().applyMatrix4(scratchMatrix))
  }
  unit.dispose()
  const merged = pieces.length > 0 ? mergeGeometries(pieces, false) : new BufferGeometry()
  for (const piece of pieces) piece.dispose()
  merged.computeVertexNormals()
  return merged
}

/** Merge a list of boxes into one geometry. */
export function mergePanels(panels: readonly Panel[]): BufferGeometry {
  const unit = new BoxGeometry(1, 1, 1)
  const pieces: BufferGeometry[] = []
  for (const panel of panels) {
    scratchEuler.set(panel.pitch ?? 0, panel.yaw ?? 0, 0, 'YXZ')
    scratchQuat.setFromEuler(scratchEuler)
    scratchMatrix.compose(
      scratchMid.set(panel.at[0], panel.at[1], panel.at[2]),
      scratchQuat,
      scratchScale.set(panel.size[0], panel.size[1], panel.size[2]),
    )
    pieces.push(unit.clone().applyMatrix4(scratchMatrix))
  }
  unit.dispose()
  const merged = pieces.length > 0 ? mergeGeometries(pieces, false) : new BufferGeometry()
  for (const piece of pieces) piece.dispose()
  return merged
}

/**
 * A square lattice tower or horizontal truss, as struts ready for `mergeStruts`.
 * Real event truss is a 300–400 mm square ladder with diagonal bracing; this
 * reproduces that at a cost of 4 chords plus two diagonals per bay.
 */
export function trussStruts(
  from: [number, number, number],
  to: [number, number, number],
  side = 0.34,
  bayLength = 1.1,
  chordRadius = 0.028,
): Strut[] {
  const a = new Vector3(from[0], from[1], from[2])
  const b = new Vector3(to[0], to[1], to[2])
  const axis = new Vector3().subVectors(b, a)
  const length = axis.length()
  if (length < 1e-4) return []
  axis.divideScalar(length)

  // Two axes perpendicular to the run, to place the four chords.
  const side1 = new Vector3()
  if (Math.abs(axis.y) > 0.9) side1.set(1, 0, 0)
  else side1.set(0, 1, 0)
  side1.crossVectors(axis, side1).normalize()
  const side2 = new Vector3().crossVectors(axis, side1).normalize()

  const half = side / 2
  const corners: Vector3[] = [
    new Vector3().addScaledVector(side1, half).addScaledVector(side2, half),
    new Vector3().addScaledVector(side1, half).addScaledVector(side2, -half),
    new Vector3().addScaledVector(side1, -half).addScaledVector(side2, -half),
    new Vector3().addScaledVector(side1, -half).addScaledVector(side2, half),
  ]

  const struts: Strut[] = []
  for (const corner of corners) {
    struts.push({
      from: new Vector3().addVectors(a, corner),
      to: new Vector3().addVectors(b, corner),
      radius: chordRadius,
    })
  }

  const bays = Math.max(1, Math.round(length / bayLength))
  for (let i = 0; i < bays; i++) {
    const t0 = (i / bays) * length
    const t1 = ((i + 1) / bays) * length
    for (let c = 0; c < 4; c++) {
      const next = (c + 1) % 4
      // Alternate the diagonal direction per bay — that is what makes real
      // truss look like truss rather than a ladder.
      const flip = i % 2 === 0
      const p0 = new Vector3()
        .copy(a)
        .addScaledVector(axis, flip ? t0 : t1)
        .add(corners[c])
      const p1 = new Vector3()
        .copy(a)
        .addScaledVector(axis, flip ? t1 : t0)
        .add(corners[next])
      struts.push({ from: p0, to: p1, radius: chordRadius * 0.62 })
      if (c % 2 === 0) {
        struts.push({
          from: new Vector3().copy(a).addScaledVector(axis, t1).add(corners[c]),
          to: new Vector3().copy(a).addScaledVector(axis, t1).add(corners[next]),
          radius: chordRadius * 0.62,
        })
      }
    }
  }
  return struts
}
