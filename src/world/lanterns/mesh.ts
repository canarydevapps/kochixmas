/**
 * The lantern mesh and the stand, as plain three objects.
 *
 * ONE DRAW CALL FOR EVERY LANTERN. Player lanterns, the crowd's at midnight and
 * the three hanging at the stand are all instances of one InstancedMesh with an
 * unlit additive shader. No lights: the paper glows by itself (bright at the
 * bottom where the burner is, cooler towards the crown), and a soft
 * camera-facing halo around each one is part of the same geometry, so a
 * lantern 150 m up still reads as a warm point rather than vanishing. The night
 * grade's bloom picks the bright core up on its own.
 *
 * The stand is a second draw call: one merged, vertex-coloured mesh.
 */

import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
} from 'three'

import { strobesAllowed } from '../flashSafety'
import { FLICKER_DEPTH, FLICKER_HZ_A, FLICKER_HZ_B, type LanternPose } from './flight'

/* ------------------------------------------------------------ geometry --- */

const SIDES = 8
/** Body profile, bottom to crown: [y, radius]. Metres, at scale 1. */
const PROFILE: readonly (readonly [number, number])[] = [
  [0, 0.24],
  [0.62, 0.34],
  [0.8, 0.3],
]
const CROWN_Y = 0.86
const BODY_HEIGHT = CROWN_Y

/** Part codes in `aShape.y`. */
const BODY = 0
const HALO = 1
const BURNER = 2

/**
 * One lantern: a tapered eight-sided paper body open at the bottom, a small
 * burner disc inside, and a halo quad the vertex shader turns to the camera.
 */
export function buildLanternGeometry(): BufferGeometry {
  const positions: number[] = []
  const shape: number[] = []
  const corner: number[] = []
  const index: number[] = []

  const vertex = (x: number, y: number, z: number, v: number, kind: number, cx = 0, cy = 0) => {
    positions.push(x, y, z)
    shape.push(v, kind)
    corner.push(cx, cy)
    return positions.length / 3 - 1
  }

  // Body rings.
  const rings: number[] = []
  for (const [y, r] of PROFILE) {
    rings.push(positions.length / 3)
    for (let s = 0; s < SIDES; s++) {
      const a = (s / SIDES) * Math.PI * 2
      vertex(Math.cos(a) * r, y, Math.sin(a) * r, y / BODY_HEIGHT, BODY)
    }
  }
  for (let ring = 0; ring + 1 < rings.length; ring++) {
    const a0 = rings[ring]
    const b0 = rings[ring + 1]
    for (let s = 0; s < SIDES; s++) {
      const s1 = (s + 1) % SIDES
      index.push(a0 + s, b0 + s, a0 + s1, a0 + s1, b0 + s, b0 + s1)
    }
  }
  // Crown.
  const apex = vertex(0, CROWN_Y, 0, 1, BODY)
  const top = rings[rings.length - 1]
  for (let s = 0; s < SIDES; s++) index.push(top + s, apex, top + ((s + 1) % SIDES))

  // Burner: a small bright disc near the open bottom.
  const centre = vertex(0, 0.1, 0, 0, BURNER)
  const rim = positions.length / 3
  for (let s = 0; s < 6; s++) {
    const a = (s / 6) * Math.PI * 2
    vertex(Math.cos(a) * 0.07, 0.1, Math.sin(a) * 0.07, 0, BURNER)
  }
  for (let s = 0; s < 6; s++) index.push(centre, rim + s, rim + ((s + 1) % 6))

  // Halo quad. Its position is ignored by the shader; the corner is what counts.
  const h0 = vertex(0, 0.38, 0, 0, HALO, -1, -1)
  vertex(0, 0.38, 0, 0, HALO, 1, -1)
  vertex(0, 0.38, 0, 0, HALO, 1, 1)
  vertex(0, 0.38, 0, 0, HALO, -1, 1)
  index.push(h0, h0 + 1, h0 + 2, h0, h0 + 2, h0 + 3)

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('aShape', new Float32BufferAttribute(shape, 2))
  geometry.setAttribute('aCorner', new Float32BufferAttribute(corner, 2))
  geometry.setIndex(index)
  geometry.computeBoundingSphere()
  return geometry
}

/* ------------------------------------------------------------- shader --- */

const TAU = '6.2831853'

const VERTEX = /* glsl */ `
attribute vec2 aShape;
attribute vec2 aCorner;
attribute vec2 aGlow;
uniform float uTime;
uniform float uFlickerDepth;
varying vec2 vShape;
varying vec2 vCorner;
varying float vLight;
varying float vDepth;

void main() {
  float seed = aGlow.y;
  // Mirrors lanternFlicker() in flight.ts: two slow sines, under 1.5 Hz.
  float flicker = 1.0 + uFlickerDepth * (
    0.6 * sin(${TAU} * ${FLICKER_HZ_A.toFixed(3)} * uTime + seed * 37.0) +
    0.4 * sin(${TAU} * ${FLICKER_HZ_B.toFixed(3)} * uTime + seed * 91.0));
  vLight = aGlow.x * flicker;
  vShape = aShape;
  vCorner = aCorner;

  vec4 mv;
  if (aShape.y > 0.5 && aShape.y < 1.5) {
    // Halo: a quad around the lantern's middle, always facing the camera.
    vec4 centre = modelViewMatrix * instanceMatrix * vec4(0.0, 0.4, 0.0, 1.0);
    float size = length(instanceMatrix[0].xyz) * 1.2;
    mv = centre + vec4(aCorner * size, 0.0, 0.0);
  } else {
    mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`

const FRAGMENT = /* glsl */ `
uniform float fogNear;
uniform float fogFar;
varying vec2 vShape;
varying vec2 vCorner;
varying float vLight;
varying float vDepth;

void main() {
  vec3 colour;
  if (vShape.y > 0.5 && vShape.y < 1.5) {
    float r2 = dot(vCorner, vCorner);
    if (r2 > 1.0) discard;
    float h = exp(-r2 * 5.0) - 0.0067;
    colour = vec3(1.0, 0.46, 0.14) * h * 0.6;
  } else if (vShape.y > 1.5) {
    colour = vec3(2.6, 1.7, 0.7);
  } else {
    // Hot and pale at the burner end, deeper orange towards the crown.
    colour = mix(vec3(2.1, 1.62, 0.86), vec3(0.95, 0.36, 0.09), vShape.x);
  }
  // Fog for an additive surface means fading towards black, not towards the
  // fog colour (which would paint grey patches on the sky). Held at 70% so a
  // lantern far out over the water is dimmer but never erased.
  #ifdef USE_FOG
    colour *= 1.0 - 0.7 * smoothstep(fogNear, fogFar, vDepth);
  #endif
  gl_FragColor = vec4(colour * vLight, 1.0);
}
`

export function buildLanternMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: UniformsUtils.merge([
      UniformsLib.fog,
      {
        uTime: { value: 0 },
        // Honour prefers-reduced-motion: a steady flame rather than a flicker.
        uFlickerDepth: { value: strobesAllowed() ? FLICKER_DEPTH : 0 },
      },
    ]),
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    fog: true,
  })
}

export type LanternMesh = {
  mesh: InstancedMesh
  glow: InstancedBufferAttribute
  material: ShaderMaterial
  dispose: () => void
}

export function createLanternMesh(capacity: number): LanternMesh {
  const geometry = buildLanternGeometry()
  const glow = new InstancedBufferAttribute(new Float32Array(capacity * 2), 2)
  glow.setUsage(DynamicDrawUsage)
  geometry.setAttribute('aGlow', glow)
  const material = buildLanternMaterial()
  const mesh = new InstancedMesh(geometry, material, capacity)
  mesh.instanceMatrix.setUsage(DynamicDrawUsage)
  mesh.count = 0
  // Lanterns spread over hundreds of metres of sky; the mesh's own bounds
  // would be wrong the moment one drifted, and culling one draw call saves nothing.
  mesh.frustumCulled = false
  // After the opaque world and the water, so the additive glow lands on top.
  mesh.renderOrder = 7
  mesh.name = 'sky-lanterns'
  return {
    mesh,
    glow,
    material,
    dispose: () => {
      geometry.dispose()
      material.dispose()
    },
  }
}

/**
 * Writes instance `i`: translation, uniform scale and a small tilt (about x,
 * then z), straight into the instance buffers. No Object3D, no allocation.
 */
export function writeLantern(target: LanternMesh, i: number, pose: LanternPose): void {
  const e = target.mesh.instanceMatrix.array as Float32Array
  const o = i * 16
  const s = pose.scale
  const ca = Math.cos(pose.tiltX)
  const sa = Math.sin(pose.tiltX)
  const cc = Math.cos(pose.tiltZ)
  const sc = Math.sin(pose.tiltZ)
  // R = Rz(tiltZ) * Rx(tiltX), column-major.
  e[o] = cc * s
  e[o + 1] = sc * s
  e[o + 2] = 0
  e[o + 3] = 0
  e[o + 4] = -sc * ca * s
  e[o + 5] = cc * ca * s
  e[o + 6] = sa * s
  e[o + 7] = 0
  e[o + 8] = sc * sa * s
  e[o + 9] = -cc * sa * s
  e[o + 10] = ca * s
  e[o + 11] = 0
  e[o + 12] = pose.x
  e[o + 13] = pose.y
  e[o + 14] = pose.z
  e[o + 15] = 1
  const g = target.glow.array as Float32Array
  g[i * 2] = pose.alpha
  g[i * 2 + 1] = pose.seed01
}

/**
 * A frame's worth of writes into the lantern mesh: `begin`, then `add` each
 * lantern in the air, then `commit`. `add` is a stable function, so it can be
 * handed to `LanternSky.forEachPose` without a fresh closure every frame.
 */
export type LanternWriter = {
  begin: (timeS: number) => void
  add: (pose: LanternPose) => void
  commit: () => number
}

export function createLanternWriter(target: LanternMesh): LanternWriter {
  const capacity = target.mesh.instanceMatrix.count
  let written = 0
  return {
    begin: (timeS) => {
      target.material.uniforms.uTime.value = timeS
      written = 0
    },
    add: (pose) => {
      if (written >= capacity) return
      writeLantern(target, written++, pose)
    },
    commit: () => {
      target.mesh.count = written
      target.mesh.instanceMatrix.needsUpdate = true
      target.glow.needsUpdate = true
      return written
    },
  }
}

/* -------------------------------------------------------------- stand --- */

/** Display lanterns, in the stand's local frame: x across (west is the walkway side), z along. */
export const DISPLAY_HANG: readonly (readonly [number, number, number])[] = [
  [0.4, 1.95, -0.6],
  [0.4, 1.98, 0],
  [0.4, 1.95, 0.6],
]
export const DISPLAY_SCALE = 0.62

/** Display lantern `index` at the stand centred on (standX, standZ), swaying very slightly. */
export function displayPoseAt(
  index: number,
  timeS: number,
  standX: number,
  standZ: number,
  out: LanternPose,
): LanternPose {
  const [hx, hy, hz] = DISPLAY_HANG[index]
  const phase = index * 2.1
  out.x = standX + hx
  out.y = hy + 0.015 * Math.sin(timeS * 0.9 + phase)
  out.z = standZ + hz
  out.scale = DISPLAY_SCALE
  out.alpha = 0.85
  out.tiltX = 0.04 * Math.sin(timeS * 0.7 + phase)
  out.tiltZ = 0.04 * Math.cos(timeS * 0.55 + phase)
  out.seed01 = 0.17 + index * 0.29
  return out
}

/**
 * The stand: a small wooden table with stacks of folded lanterns, a red
 * front cloth facing the walkway and a pole with an arm the three display
 * lanterns hang from. Built about the stand's centre at ground level.
 */
export function buildStandGeometry(): BufferGeometry {
  const positions: number[] = []
  const normals: number[] = []
  const colors: number[] = []

  const box = (
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
    hex: number,
  ) => {
    const r = ((hex >> 16) & 255) / 255
    const g = ((hex >> 8) & 255) / 255
    const b = (hex & 255) / 255
    const x0 = cx - sx / 2
    const x1 = cx + sx / 2
    const y0 = cy - sy / 2
    const y1 = cy + sy / 2
    const z0 = cz - sz / 2
    const z1 = cz + sz / 2
    // Each face: four corners (counter-clockwise seen from outside) and a normal.
    const faces: [number[], [number, number, number]][] = [
      [[x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1], [1, 0, 0]],
      [[x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0], [-1, 0, 0]],
      [[x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0], [0, 1, 0]],
      [[x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1], [0, -1, 0]],
      [[x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1], [0, 0, 1]],
      [[x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0], [0, 0, -1]],
    ]
    for (const [c, n] of faces) {
      const order = [0, 1, 2, 0, 2, 3]
      for (const k of order) {
        positions.push(c[k * 3], c[k * 3 + 1], c[k * 3 + 2])
        normals.push(n[0], n[1], n[2])
        colors.push(r, g, b)
      }
    }
  }

  const WOOD = 0x6b4426
  const DARK = 0x3f2716
  // Table.
  box(0, 0.9, 0, 0.8, 0.06, 1.4, WOOD)
  for (const lx of [-0.34, 0.34]) for (const lz of [-0.64, 0.64]) box(lx, 0.45, lz, 0.06, 0.9, 0.06, DARK)
  // Front cloth on the walkway side, festive red with a saffron hem.
  box(-0.41, 0.62, 0, 0.02, 0.5, 1.38, 0xa3271c)
  box(-0.42, 0.39, 0, 0.02, 0.06, 1.38, 0xe9a73a)
  // Folded lanterns waiting to be lit: two stacks of paper.
  for (let k = 0; k < 3; k++) box(-0.08, 0.955 + k * 0.05, -0.38, 0.36, 0.045, 0.36, k % 2 ? 0xe9b44c : 0xf3e1b8)
  for (let k = 0; k < 2; k++) box(-0.08, 0.955 + k * 0.05, 0.34, 0.36, 0.045, 0.36, k % 2 ? 0xf3e1b8 : 0xd9613a)
  // Pole and arm for the display lanterns.
  box(0.4, 1.42, -0.78, 0.07, 2.84, 0.07, DARK)
  box(0.4, 2.8, -0.08, 0.05, 0.05, 1.48, DARK)
  // Strings.
  for (const [hx, hy, hz] of DISPLAY_HANG) {
    const top = 2.78
    const bottom = hy + 0.86 * DISPLAY_SCALE
    box(hx, (top + bottom) / 2, hz, 0.01, top - bottom, 0.01, 0xdcd2bd)
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3))
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
  geometry.computeBoundingSphere()
  return geometry
}

export function createStandMesh(x: number, z: number): { mesh: Mesh; dispose: () => void } {
  const geometry = buildStandGeometry()
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 })
  const mesh = new Mesh(geometry, material)
  mesh.position.set(x, 0, z)
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.name = 'lantern-stand'
  return {
    mesh,
    dispose: () => {
      geometry.dispose()
      material.dispose()
    },
  }
}
