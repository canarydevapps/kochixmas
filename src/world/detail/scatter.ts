/**
 * Near-field scatter: grass tufts and litter.
 *
 * These are the things that exist only to be seen from two metres away, and
 * the rule for them is that they must cost NOTHING at any other distance.
 *
 * HOW THE TUFTS ARE CULLED, AND WHY IT IS FREE. The usual way to keep a grass
 * field around a moving camera is to re-upload instance matrices as it walks.
 * That is a per-frame CPU cost that grows with the field. Instead the instance
 * buffer here is fixed, laid out as a jittered grid over ONE 52 m cell, and
 * the vertex shader wraps each blade into the cell centred on the camera:
 *
 *     rel = pos - camera;  rel -= span * floor(rel / span + 0.5)
 *
 * so the player always stands in the middle of a full field and the buffer is
 * never touched. Blades fade to zero scale between 18 m and 24 m, and the cell
 * half-span is 26 m, so a blade is always already at zero scale before it
 * wraps -- nothing ever pops. A zero-scale instance collapses to a point and
 * the rasteriser throws its triangles away, so an instance outside the park or
 * on the paving costs one vertex shader invocation and no fragments.
 *
 * Plantability comes from the baked field (groundField.ts) read in the VERTEX
 * shader, which is why no grass grows through the promenade, the park paths,
 * the safety matting, the dance floor or the water.
 *
 * BUDGET, counted in Node rather than guessed at
 *   tufts   4,096 instances x 12 triangles = 49,152 triangles, 1 draw call.
 *           Each tuft is three two-segment blades. About 2,830 instances are
 *           inside the 15 m fade at any moment, so ~33,900 triangles are
 *           actually rasterised; the rest are zero-scale and collapse to a
 *           point, costing 24 vertex shader invocations each and no fragments.
 *           0 bytes/frame of CPU work -- the buffer is never touched.
 *   litter    240 instances x 2 triangles =    480 triangles, 1 draw call.
 * Both are opaque. No alpha test, no blending, so neither costs the early-Z
 * rejection that a cut-out grass texture would on a tile-based mobile GPU.
 *
 * NO NEW LIGHTS, and no shadow casting: the blades' positions are computed in
 * the vertex shader, and the depth material used for the shadow pass has no
 * such patch, so a shadow-casting tuft would be cast from the origin.
 */

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  MeshStandardMaterial,
  Sphere,
  Vector3,
  type IUniform,
} from 'three'
import { FIELD_CENTRE, FIELD_HALF, groundField, sampleField, type Vec2 } from './groundField'
import { RAIN_TREE as TREE, WALKWAY } from '../marine/composition'

/**
 * Side of the wrap cell, metres. Must be more than twice FADE[1].
 *
 * A fixed instance budget buys either a wide thin field or a tight dense one,
 * and rendered at eye height the wide one loses: 52 m of cell put 1.2 tufts in
 * a square metre and the lawn read as bare dirt with weeds on it. 32 m puts
 * 4.0 in a square metre -- twelve blades -- which reads as grass.
 * Everything past the fade is carried by the ground shader's own mottling.
 */
export const TUFT_SPAN = 32
/**
 * Blades fade out between these two distances from the camera, metres. The
 * camera is the third-person one, three or four metres behind the player, so
 * this is about 11 m of grass ahead of where they are standing.
 */
export const TUFT_FADE: readonly [number, number] = [11, 15]
/** Tufts on a side of the jittered grid. 64 x 64 = 4,096. */
export const TUFT_GRID = 64

/** Deterministic hash in [0, 1). Nothing in this module uses Math.random. */
function hash(a: number, b: number): number {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/* ------------------------------------------------------------------ *
 * Base geometry
 * ------------------------------------------------------------------ */

/**
 * One tuft: three tapered blades, two triangles each, built in a unit frame
 * so the instance scale is the blade height in metres.
 *
 * The root is pushed to y = -0.25 (a quarter of the instance height) so that
 * every blade is buried whatever it is standing on -- the terrain fills at
 * y = 0 and the park's own lawn at y = 0.015 -- and no tuft ever floats.
 */
export function buildTuftGeometry(): BufferGeometry {
  const positions: number[] = []
  const normals: number[] = []
  const indices: number[] = []

  // Width is HALF the blade at its root, in units of its height: 0.09 on a
  // 0.2 m blade is 3.6 cm across, which is a blade of grass. It was 0.16, and
  // at that width they rendered as little green cones.
  const blades = [
    { yaw: 0.0, lean: 0.26, width: 0.09, height: 1.0 },
    { yaw: 2.1, lean: 0.34, width: 0.08, height: 0.78 },
    { yaw: 4.3, lean: 0.2, width: 0.075, height: 0.9 },
  ]

  for (const blade of blades) {
    const c = Math.cos(blade.yaw)
    const s = Math.sin(blade.yaw)
    const rot = (x: number, z: number): [number, number] => [c * x - s * z, s * x + c * z]
    const w = blade.width
    const h = blade.height
    const lean = blade.lean

    const corners: [number, number, number][] = [
      [-w, -0.25, 0],
      [w, -0.25, 0],
      [w * 0.22 + lean * 0.6, h * 0.62, lean * 0.2],
      [-w * 0.22 + lean * 0.6, h * 0.62, lean * 0.2],
      [w * 0.05 + lean, h, lean * 0.35],
      [-w * 0.05 + lean, h, lean * 0.35],
    ]

    const base = positions.length / 3
    for (const [x, y, z] of corners) {
      const [rx, rz] = rot(x, z)
      positions.push(rx, y, rz)
      // Up, not the blade's own facing normal. A blade lit like the ground it
      // grows out of reads as grass; a blade lit like a card reads as a card.
      normals.push(0, 1, 0)
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
    indices.push(base + 3, base + 2, base + 4, base + 3, base + 4, base + 5)
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3))
  geometry.setIndex(new BufferAttribute(new Uint16Array(indices), 1))
  return geometry
}

/** One piece of litter: a unit square lying flat, two triangles. */
export function buildLitterGeometry(): BufferGeometry {
  const positions = new Float32Array([
    -0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5,
  ])
  const normals = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0])
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new BufferAttribute(normals, 3))
  // Wound to agree with the +y vertex normals. The old [0,1,2, 0,2,3] gave a
  // geometric normal of (0,-1,0) against vertex normals of (0,1,0) -- both
  // triangles backwards. It only looked right because the material is
  // DoubleSide; the moment anyone makes that FrontSide to save a draw call,
  // every piece of litter disappears when viewed from above.
  geometry.setIndex(new BufferAttribute(new Uint16Array([0, 2, 1, 0, 3, 2]), 1))
  return geometry
}

/* ------------------------------------------------------------------ *
 * Instance buffers
 * ------------------------------------------------------------------ */

/**
 * A jittered grid over one wrap cell. Jittered rather than random: pure
 * uniform sampling clumps, and a clump of grass with a bald patch beside it is
 * exactly what a lawn does not look like.
 */
export function buildTuftInstances(
  grid = TUFT_GRID,
  span = TUFT_SPAN,
  seed = 31337,
): Float32Array {
  const data = new Float32Array(grid * grid * 4)
  const cell = span / grid
  let o = 0
  for (let j = 0; j < grid; j++) {
    for (let i = 0; i < grid; i++) {
      const h1 = hash(i * 7919 + j, seed)
      const h2 = hash(i, j * 7919 + seed)
      const h3 = hash(i + j * 131, seed + 17)
      data[o] = (i + 0.5 + (h1 - 0.5) * 0.9) * cell - span / 2
      data[o + 1] = (j + 0.5 + (h2 - 0.5) * 0.9) * cell - span / 2
      data[o + 2] = h3 * Math.PI * 2
      // Blade height in metres. A lawn that has not been cut since the
      // monsoon, trodden short in places.
      data[o + 3] = 0.12 + h1 * 0.12
      o += 4
    }
  }
  return data
}

/**
 * Where people drop things: round the stalls, at the back of the dance floor,
 * and along the strip of dirt beside the promenade. Rejection-sampled against
 * the baked field so nothing ends up floating on the water.
 */
export function buildLitterInstances(count = 240, seed = 8123): Float32Array {
  const { field } = groundField()
  const out: number[] = []
  const tree: Vec2 = [TREE[0], TREE[1]]

  let tries = 0
  while (out.length / 4 < count && tries < count * 40) {
    const i = tries
    tries += 1
    const pick = hash(i, seed)
    const a = hash(i, seed + 1) * Math.PI * 2
    const r = hash(i, seed + 2)
    let x: number
    let z: number
    if (pick < 0.45) {
      // The stall ring, 14 to 27 m out from the trunk.
      const radius = 14 + r * 13
      x = tree[0] + Math.cos(a) * radius
      z = tree[1] + Math.sin(a) * radius
    } else if (pick < 0.68) {
      // The dance floor and the ground behind it.
      x = -62 + hash(i, seed + 3) * 26
      z = -104 + hash(i, seed + 4) * 36
    } else {
      // Beside the promenade: 7 to 12 m west of the centreline.
      const t = hash(i, seed + 5) * (WALKWAY.length - 1)
      const k = Math.min(WALKWAY.length - 2, Math.floor(t))
      const f = t - k
      const px = WALKWAY[k][0] + (WALKWAY[k + 1][0] - WALKWAY[k][0]) * f
      const pz = WALKWAY[k][1] + (WALKWAY[k + 1][1] - WALKWAY[k][1]) * f
      x = px - (7 + r * 5)
      z = pz
    }

    const sample = sampleField(field, x, z)
    // Not on the water, and not out past the baked field where we cannot tell.
    if (sample.shore > 0.6) continue
    if (Math.abs(x - FIELD_CENTRE[0]) > FIELD_HALF - 4) continue
    if (Math.abs(z - FIELD_CENTRE[1]) > FIELD_HALF - 4) continue

    out.push(x, z, hash(i, seed + 6) * Math.PI * 2, 0.1 + hash(i, seed + 7) * 0.13)
  }

  return new Float32Array(out)
}

/* ------------------------------------------------------------------ *
 * The instanced geometry and its material
 * ------------------------------------------------------------------ */

/** Wraps a base geometry and an instance buffer into one draw call. */
export function toInstanced(
  base: BufferGeometry,
  instances: Float32Array,
): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry()
  geometry.index = base.index
  geometry.setAttribute('position', base.getAttribute('position'))
  geometry.setAttribute('normal', base.getAttribute('normal'))
  geometry.setAttribute('aScatter', new InstancedBufferAttribute(instances, 4))
  geometry.instanceCount = instances.length / 4
  // Positions are computed in the vertex shader, so three's own bounds are
  // meaningless. The mesh is mounted with frustumCulled = false; this only
  // keeps anything that asks for a bounding volume from getting null.
  geometry.boundingSphere = new Sphere(new Vector3(0, 0, 0), 1e6)
  return geometry
}

const VERTEX_PARS = /* glsl */ `
attribute vec4 aScatter;
uniform vec2 uCam;
uniform vec2 uWrap;
uniform vec2 uRange;
uniform vec2 uPlant;
uniform sampler2D uField;
uniform vec2 uFieldOrigin;
uniform float uFieldInv;
uniform float uTintMode;
varying vec3 vScatterTint;

float sHash(vec2 p) {
  vec3 p3 = fract(vec3(p.x, p.y, p.x) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
`

const VERTEX_BODY = /* glsl */ `
#include <begin_vertex>
{
  vec2 sBase = aScatter.xy;
  // Wrap into the cell centred on the camera. With uWrap set to a huge number
  // this term is zero and the instance stays exactly where it was placed,
  // which is what the litter wants.
  vec2 sRel = sBase - uCam;
  sRel -= uWrap * floor(sRel / uWrap + 0.5);
  vec2 sWorld = uCam + sRel;

  // textureLod, not texture: a vertex shader has no derivatives, so the level
  // has to be given explicitly.
  vec4 sField = textureLod(uField, clamp((sWorld - uFieldOrigin) * uFieldInv, 0.0, 1.0), 0.0);
  float sLive = (1.0 - smoothstep(uRange.x, uRange.y, length(sRel)))
    * smoothstep(uPlant.x, uPlant.y, sField.a);
  float sScale = aScatter.w * sLive;

  float sC = cos(aScatter.z);
  float sS = sin(aScatter.z);
  transformed.xz = vec2(sC * transformed.x - sS * transformed.z,
                        sS * transformed.x + sC * transformed.z);
  transformed = vec3(sWorld.x + transformed.x * sScale,
                     transformed.y * sScale,
                     sWorld.y + transformed.z * sScale);

  float sRand = sHash(sBase * 0.37);
  if (uTintMode < 0.5) {
    // Grass. Dry and strawy where the field says it is worn, deep green where
    // it says the ground is damp -- the same two fields the ground shader
    // reads, so a tuft always matches the dirt it is standing in.
    float dry = clamp(sField.r * 1.3 + 0.3 - sField.b * 0.5, 0.0, 1.0);
    vScatterTint = mix(vec3(0.74, 1.06, 0.62), vec3(1.2, 1.02, 0.56), dry);
    vScatterTint *= 0.82 + 0.4 * sRand;
  } else {
    vScatterTint = sRand < 0.32 ? vec3(1.0, 0.97, 0.9)
      : sRand < 0.56 ? vec3(0.96, 0.78, 0.26)
      : sRand < 0.8 ? vec3(0.56, 0.76, 0.95)
      : vec3(0.46, 0.6, 0.33);
  }
}
`

const FRAGMENT_PARS = /* glsl */ `
varying vec3 vScatterTint;
uniform float uNight;
uniform float uWash;
uniform vec3 uWashColor;
`

export type ScatterMaterial = {
  material: MeshStandardMaterial
  setNight: (night: number) => void
  setCamera: (x: number, z: number) => void
}

export type ScatterOptions = {
  color: Color
  /** Wrap cell size. Pass a huge value to pin instances where they were put. */
  wrap: number
  /** Fade start and end, metres from the camera. */
  range: readonly [number, number]
  /** Smoothstep edges on the field's plantable channel. */
  plant: readonly [number, number]
  /** 0 = grass tinting, 1 = litter palette. */
  tintMode: number
  /** Emissive lamp wash at full night. */
  wash: number
};

/**
 * One patched MeshStandardMaterial for both scatter meshes.
 *
 * Patched, not hand-written, for the reason given in groundShader.ts: shadows,
 * fog and the ACES chain all come for free and all three are easy to get
 * subtly wrong. DO NOT include <tonemapping_pars_fragment> in here.
 */
export function createScatterMaterial(options: ScatterOptions): ScatterMaterial {
  const { texture } = groundField()
  const uniforms: Record<string, IUniform> = {
    uCam: { value: [0, 0] },
    uWrap: { value: [options.wrap, options.wrap] },
    uRange: { value: [options.range[0], options.range[1]] },
    uPlant: { value: [options.plant[0], options.plant[1]] },
    uField: { value: texture },
    uFieldOrigin: {
      value: [FIELD_CENTRE[0] - FIELD_HALF, FIELD_CENTRE[1] - FIELD_HALF],
    },
    uFieldInv: { value: 1 / (FIELD_HALF * 2) },
    uTintMode: { value: options.tintMode },
    uNight: { value: 0 },
    uWash: { value: options.wash },
    uWashColor: { value: new Color('#ffb070') },
  }

  const material = new MeshStandardMaterial({
    color: options.color,
    roughness: 0.95,
    metalness: 0,
    side: DoubleSide,
  })

  material.onBeforeCompile = (shader) => {
    for (const [name, uniform] of Object.entries(uniforms)) shader.uniforms[name] = uniform
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', VERTEX_BODY)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n  diffuseColor.rgb *= vScatterTint;',
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n  totalEmissiveRadiance += uWashColor * (uNight * uWash);',
      )
  }

  material.customProgramCacheKey = () => 'canary-scatter-1'

  return {
    material,
    setNight: (night: number) => {
      uniforms.uNight.value = night
    },
    setCamera: (x: number, z: number) => {
      const cam = uniforms.uCam.value as number[]
      cam[0] = x
      cam[1] = z
    },
  }
}
