/**
 * The small geometry kit the pier is built from: boxes, tubes, and one merge
 * into a single vertex-coloured mesh.
 *
 * WHY THIS IS NOT `boats/boatModel`. That module publishes the same three
 * helpers and the pier used them — until the fleet was rewritten underneath it
 * and `box`, `merge` and the figure builder all changed shape in the same
 * afternoon, taking the jetty's build with them. Thirty lines of duplicated
 * BoxGeometry is a cheaper price than a structural module that cannot be
 * rendered because the boats are mid-refactor. The pier and the fleet share a
 * berth contract, which is the coupling that earns its keep; they do not need
 * to share a mesh builder.
 *
 * `new Color('#rrggbb')` converts sRGB into three's linear working space, which
 * is what a vertex-colour attribute wants — so the hex strings in the palette
 * can be read straight off a photograph.
 */

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Euler,
  Matrix4,
} from 'three'

export type Part = { geometry: BufferGeometry; color: Color }

function place(
  geometry: BufferGeometry,
  colour: string,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): Part {
  const matrix = new Matrix4().makeRotationFromEuler(new Euler(rx, ry, rz))
  matrix.setPosition(x, y, z)
  geometry.applyMatrix4(matrix)
  return { geometry, color: new Color(colour) }
}

export function box(
  w: number,
  h: number,
  d: number,
  colour: string,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): Part {
  return place(new BoxGeometry(w, h, d), colour, x, y, z, rx, ry, rz)
}

export function tube(
  radius: number,
  length: number,
  colour: string,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  segments = 6,
): Part {
  return place(
    new CylinderGeometry(radius, radius, length, segments, 1),
    colour,
    x,
    y,
    z,
    rx,
    ry,
    rz,
  )
}

/**
 * Every part into one geometry, with each part's colour baked into a vertex
 * attribute, so the whole pier is one draw call.
 */
export function merge(parts: readonly Part[]): BufferGeometry {
  const flattened = parts.map((part) => ({
    geometry: part.geometry.index ? part.geometry.toNonIndexed() : part.geometry,
    colour: part.color,
  }))
  let total = 0
  for (const entry of flattened) total += entry.geometry.getAttribute('position').count

  const position = new Float32Array(total * 3)
  const normal = new Float32Array(total * 3)
  const colour = new Float32Array(total * 3)

  let written = 0
  for (const entry of flattened) {
    const sourcePosition = entry.geometry.getAttribute('position')
    const sourceNormal = entry.geometry.getAttribute('normal')
    const count = sourcePosition.count
    for (let i = 0; i < count; i += 1) {
      const to = (written + i) * 3
      position[to] = sourcePosition.getX(i)
      position[to + 1] = sourcePosition.getY(i)
      position[to + 2] = sourcePosition.getZ(i)
      if (sourceNormal) {
        normal[to] = sourceNormal.getX(i)
        normal[to + 1] = sourceNormal.getY(i)
        normal[to + 2] = sourceNormal.getZ(i)
      }
      colour[to] = entry.colour.r
      colour[to + 1] = entry.colour.g
      colour[to + 2] = entry.colour.b
    }
    written += count
    entry.geometry.dispose()
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(position, 3))
  geometry.setAttribute('normal', new BufferAttribute(normal, 3))
  geometry.setAttribute('color', new BufferAttribute(colour, 3))
  geometry.computeBoundingSphere()
  return geometry
}

/** Triangles in a merged geometry, for the budget line in the report. */
export function triangleCount(geometry: BufferGeometry): number {
  return geometry.getAttribute('position').count / 3
}
