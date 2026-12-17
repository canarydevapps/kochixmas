/**
 * Bakes boxes and cylinders into ONE vertex-coloured mesh.
 *
 * WHY BAKE RATHER THAN INSTANCE, which is the opposite of what this module used
 * to do. The stalls were three instanced meshes — a merged pole frame, a unit
 * box for every flat panel, a disc for every wheel — which is the right trade
 * when there are thousands of copies of a few shapes and memory is the scarce
 * thing. Here there are about two dozen stalls and the whole static set is
 * roughly 16,000 triangles: 0.9 MB of vertex data, once, at build time. Paying
 * three draw calls a frame, for ever, to save 0.9 MB is a bad trade on a phone,
 * and instancing also forced every part to share one material and one box
 * aspect, which is why the stalls had no round pans, no gas rings and no pipes.
 *
 * So: one geometry, one material, one draw call, real bounds for the frustum
 * cull, and per-part colour carried in the vertices. The park agent made the
 * same call for the same reason.
 *
 * Nothing here touches the DOM, so the whole bake runs in Node and the numbers
 * it produces are what the checks assert.
 */

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Matrix3,
  Matrix4,
  Quaternion,
  Sphere,
  Vector3,
} from 'three'

type UnitPart = { position: Float32Array; normal: Float32Array; vertices: number }

function toUnit(geometry: BufferGeometry): UnitPart {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry
  const position = flat.getAttribute('position').array as Float32Array
  const normal = flat.getAttribute('normal').array as Float32Array
  const unit: UnitPart = {
    position: Float32Array.from(position),
    normal: Float32Array.from(normal),
    vertices: position.length / 3,
  }
  if (flat !== geometry) flat.dispose()
  geometry.dispose()
  return unit
}

/** Shapes the stalls are made of, built once and reused by every baker. */
let unitBox: UnitPart | null = null
const unitCylinders = new Map<number, UnitPart>()

function unitBoxPart(): UnitPart {
  if (!unitBox) unitBox = toUnit(new BoxGeometry(1, 1, 1))
  return unitBox
}

/** A capped cylinder of unit radius and unit height, centred on the origin. */
function unitCylinderPart(segments: number): UnitPart {
  const existing = unitCylinders.get(segments)
  if (existing) return existing
  const made = toUnit(new CylinderGeometry(1, 1, 1, segments, 1, false))
  unitCylinders.set(segments, made)
  return made
}

export type Baker = {
  /** An oriented box: centre, yaw then pitch, size. */
  box: (
    at: readonly [number, number, number],
    yaw: number,
    pitch: number,
    size: readonly [number, number, number],
    color: Color,
  ) => void
  /** A cylinder running from one point to another — a pole, a pipe, a rim. */
  tube: (
    from: Vector3,
    to: Vector3,
    radius: number,
    color: Color,
    segments?: number,
    /** Squash across the axis: 1 is round, 0.4 is a flat strap. */
    flatten?: number,
  ) => void
  /** A flat disc lying in the XZ plane: a pan base, a wheel, a lid. */
  disc: (
    at: readonly [number, number, number],
    radius: number,
    thickness: number,
    color: Color,
    segments?: number,
  ) => void
  readonly triangles: number
  readonly vertices: number
  /** Hand back the finished geometry. The baker is spent afterwards. */
  finish: () => BufferGeometry
}

const scratchMatrix = new Matrix4()
const scratchNormal = new Matrix3()
const scratchQuaternion = new Quaternion()
const scratchPosition = new Vector3()
const scratchScale = new Vector3()
const scratchDirection = new Vector3()
const scratchMid = new Vector3()
const scratchTilt = new Quaternion()
const UP = new Vector3(0, 1, 0)
const RIGHT = new Vector3(1, 0, 0)

export function createBaker(expectedVertices = 4096): Baker {
  let positions = new Float32Array(expectedVertices * 3)
  let normals = new Float32Array(expectedVertices * 3)
  let colors = new Float32Array(expectedVertices * 3)
  let cursor = 0

  const grow = (needed: number) => {
    if ((cursor + needed) * 3 <= positions.length) return
    let size = positions.length / 3
    while (size < cursor + needed) size *= 2
    const nextPositions = new Float32Array(size * 3)
    nextPositions.set(positions)
    positions = nextPositions
    const nextNormals = new Float32Array(size * 3)
    nextNormals.set(normals)
    normals = nextNormals
    const nextColors = new Float32Array(size * 3)
    nextColors.set(colors)
    colors = nextColors
  }

  const emit = (unit: UnitPart, matrix: Matrix4, color: Color) => {
    grow(unit.vertices)
    scratchNormal.getNormalMatrix(matrix)
    const m = matrix.elements
    const n = scratchNormal.elements
    for (let i = 0; i < unit.vertices; i++) {
      const px = unit.position[i * 3]
      const py = unit.position[i * 3 + 1]
      const pz = unit.position[i * 3 + 2]
      const o = (cursor + i) * 3
      positions[o] = m[0] * px + m[4] * py + m[8] * pz + m[12]
      positions[o + 1] = m[1] * px + m[5] * py + m[9] * pz + m[13]
      positions[o + 2] = m[2] * px + m[6] * py + m[10] * pz + m[14]

      const nx = unit.normal[i * 3]
      const ny = unit.normal[i * 3 + 1]
      const nz = unit.normal[i * 3 + 2]
      let tx = n[0] * nx + n[3] * ny + n[6] * nz
      let ty = n[1] * nx + n[4] * ny + n[7] * nz
      let tz = n[2] * nx + n[5] * ny + n[8] * nz
      const length = Math.hypot(tx, ty, tz)
      if (length > 1e-8) {
        tx /= length
        ty /= length
        tz /= length
      } else {
        tx = 0
        ty = 1
        tz = 0
      }
      normals[o] = tx
      normals[o + 1] = ty
      normals[o + 2] = tz

      colors[o] = color.r
      colors[o + 1] = color.g
      colors[o + 2] = color.b
    }
    cursor += unit.vertices
  }

  return {
    box(at, yaw, pitch, size, color) {
      // Yaw first then pitch, which is how a sloped tarpaulin reads.
      scratchQuaternion.setFromAxisAngle(UP, yaw)
      if (pitch !== 0) {
        scratchTilt.setFromAxisAngle(RIGHT, pitch)
        scratchQuaternion.multiply(scratchTilt)
      }
      scratchMatrix.compose(
        scratchPosition.set(at[0], at[1], at[2]),
        scratchQuaternion,
        scratchScale.set(size[0], size[1], size[2]),
      )
      emit(unitBoxPart(), scratchMatrix, color)
    },

    tube(from, to, radius, color, segments = 6, flatten = 1) {
      scratchDirection.subVectors(to, from)
      const length = scratchDirection.length()
      if (length < 1e-5) return
      scratchDirection.divideScalar(length)
      scratchQuaternion.setFromUnitVectors(UP, scratchDirection)
      scratchMid.addVectors(from, to).multiplyScalar(0.5)
      scratchMatrix.compose(
        scratchMid,
        scratchQuaternion,
        scratchScale.set(radius, length, radius * flatten),
      )
      emit(unitCylinderPart(segments), scratchMatrix, color)
    },

    disc(at, radius, thickness, color, segments = 10) {
      scratchQuaternion.identity()
      scratchMatrix.compose(
        scratchPosition.set(at[0], at[1], at[2]),
        scratchQuaternion,
        scratchScale.set(radius, thickness, radius),
      )
      emit(unitCylinderPart(segments), scratchMatrix, color)
    },

    get triangles() {
      return cursor / 3
    },
    get vertices() {
      return cursor
    },

    finish() {
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new BufferAttribute(positions.subarray(0, cursor * 3), 3))
      geometry.setAttribute('normal', new BufferAttribute(normals.subarray(0, cursor * 3), 3))
      geometry.setAttribute('color', new BufferAttribute(colors.subarray(0, cursor * 3), 3))
      geometry.computeBoundingBox()
      geometry.computeBoundingSphere()
      if (!geometry.boundingSphere) geometry.boundingSphere = new Sphere(new Vector3(), 1)
      return geometry
    },
  }
}
