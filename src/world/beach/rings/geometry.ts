/**
 * THE SWIM RINGS' MESH: one striped torus, drawn instanced -- every ring on
 * the beach (afloat, in the pile on the sand, and one under each remote
 * player lying in one) in ONE draw call.
 *
 * The torus carries a per-vertex STRIPE mask in `color.r` (1 the ring's own
 * colour, 0 its white stripe) and each instance its colour in
 * `instanceColor`; the material mixes the two (`createRingMaterial`), so a
 * ring is two-tone with no texture and no second mesh. Compiled once, at
 * load; nothing about it changes per frame but the instance matrices.
 *
 * Plain three.js; the component mounts it and the unit test counts it.
 */

import { BufferGeometry, Float32BufferAttribute, MeshLambertMaterial, TorusGeometry } from 'three'

import { BEACH_COUNTS, RING } from '../plan'

/** Instances: the floating rings, the pile on the sand, and room for this many remote riders. */
export const REMOTE_RING_SLOTS = 8
export const RING_INSTANCES = BEACH_COUNTS.rings + BEACH_COUNTS.stackedRings + REMOTE_RING_SLOTS

/** Tube and round segments. 7 x 18 = 252 triangles a ring. */
const TUBE_SEGMENTS = 7
const ROUND_SEGMENTS = 18
/** Stripes round the ring: every third segment is white. */
const STRIPE_EVERY = 3

/** One ring, lying flat (its hole along +y), centred on the origin, flat-coloured faces. */
export function buildRingGeometry(): BufferGeometry {
  const torus = new TorusGeometry(RING.radius, RING.tube, TUBE_SEGMENTS, ROUND_SEGMENTS)
  // TorusGeometry lies in the xy plane; lay it flat.
  torus.rotateX(-Math.PI / 2)
  const flat = torus.toNonIndexed()
  torus.dispose()
  const pos = flat.getAttribute('position')
  const colours: number[] = []
  for (let f = 0; f < pos.count / 3; f += 1) {
    let cx = 0
    let cz = 0
    for (let k = 0; k < 3; k += 1) {
      cx += pos.getX(f * 3 + k)
      cz += pos.getZ(f * 3 + k)
    }
    const a = Math.atan2(cz, cx) + Math.PI
    const segment = Math.floor((a / (Math.PI * 2)) * ROUND_SEGMENTS) % ROUND_SEGMENTS
    const mask = segment % STRIPE_EVERY === 0 ? 0 : 1
    for (let k = 0; k < 3; k += 1) colours.push(mask, mask, mask)
  }
  flat.setAttribute('color', new Float32BufferAttribute(colours, 3))
  flat.computeVertexNormals()
  flat.computeBoundingSphere()
  return flat
}

/** Lit, glossy-ish vinyl: the instance colour where the mask is 1, white where it is 0. */
export function createRingMaterial(): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ vertexColors: true })
  material.name = 'beach-swim-rings'
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <color_vertex>',
      `#include <color_vertex>
      #if defined( USE_INSTANCING_COLOR ) && defined( USE_COLOR )
        vColor.xyz = mix( vec3( 1.0 ), instanceColor.rgb, color.r );
      #endif`,
    )
  }
  material.customProgramCacheKey = () => 'beach-swim-rings-v2'
  return material
}
