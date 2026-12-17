import { BufferAttribute, BufferGeometry, Color, Euler, Matrix4, Quaternion, Vector3 } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/**
 * Shared geometry kit for the Veli Ground DJ corner.
 *
 * WHY it exists: the rig and the DJ figure are both built out of several hundred
 * small primitives in a dozen different colours. Rendering those as separate
 * meshes would cost several hundred draw calls; giving each colour its own
 * material would still cost a dozen. Instead every primitive is baked into a
 * `color` vertex attribute and merged into ONE geometry per rigid piece, drawn
 * with ONE vertex-coloured material. That is what keeps the whole corner — rig,
 * truss, speakers, props and an articulated DJ — inside fifteen draw calls.
 */

export type XYZ = readonly [number, number, number]

export type Painter = {
  /** Place a primitive, in this painter's space, and bake its colour in. */
  add(geometry: BufferGeometry, hex: string, position?: XYZ, rotation?: XYZ, scale?: XYZ): void
  /** Merge everything added so far into one geometry and reset the painter. */
  build(): BufferGeometry
}

/**
 * Collects primitives and welds them into a single vertex-coloured geometry.
 *
 * `add` takes ownership of the geometry it is handed: it transforms it in place
 * and keeps it, so always pass a freshly constructed primitive.
 */
export function createPainter(): Painter {
  const parts: BufferGeometry[] = []
  const matrix = new Matrix4()
  const quaternion = new Quaternion()
  const euler = new Euler()
  const translation = new Vector3()
  const scaling = new Vector3()
  const color = new Color()

  return {
    add(geometry, hex, position, rotation, scale) {
      translation.set(position?.[0] ?? 0, position?.[1] ?? 0, position?.[2] ?? 0)
      euler.set(rotation?.[0] ?? 0, rotation?.[1] ?? 0, rotation?.[2] ?? 0)
      quaternion.setFromEuler(euler)
      scaling.set(scale?.[0] ?? 1, scale?.[1] ?? 1, scale?.[2] ?? 1)
      matrix.compose(translation, quaternion, scaling)
      geometry.applyMatrix4(matrix)

      // `Color` converts the hex from sRGB to linear, which is what a vertex
      // colour attribute is expected to be — so these read the same as a hex
      // passed straight to a material.
      color.set(hex)
      const count = geometry.attributes.position.count
      const colors = new Float32Array(count * 3)
      for (let i = 0; i < count; i++) {
        colors[i * 3] = color.r
        colors[i * 3 + 1] = color.g
        colors[i * 3 + 2] = color.b
      }
      geometry.setAttribute('color', new BufferAttribute(colors, 3))

      // Groups come from the multi-material primitives (box, cylinder) and would
      // split the merged geometry back into several draw calls.
      geometry.clearGroups()
      parts.push(geometry)
    },

    build() {
      const merged = mergeGeometries(parts, false)
      for (const part of parts) part.dispose()
      parts.length = 0
      if (!merged) throw new Error('createPainter: nothing to merge')
      merged.computeBoundingSphere()
      return merged
    },
  }
}
