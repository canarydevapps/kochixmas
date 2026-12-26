/**
 * Draw many real-looking people in a handful of draw calls.
 *
 * One InstancedMesh per avatar TYPE (the man in the blue shirt, the woman in
 * the kameez …). Every person standing in the world as that type is one
 * instance: a matrix, a tint, and four numbers saying which baked animation
 * rows to read. The vertex shader skins the figure from the avatar's baked
 * texture (bake.ts), so the CPU never touches a bone.
 *
 * It is driven imperatively, once per frame, by whoever knows where people
 * are:
 *
 *     crowd.begin()
 *     crowd.add(avatar, x, y, z, yaw, scale, rowA, rowB, blend)
 *     …
 *     crowd.end()
 *
 * Model space: Rocketbox figures stand on y = 0, face +z and are measured in
 * centimetres. `add` takes metres and a yaw about +y; at yaw 0 the figure
 * faces +z.
 */

import {
  CircleGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Vector4,
  type Texture,
} from 'three'
import { CM, type Avatar, type People } from './assets'

const VERTEX_HEAD = /* glsl */ `
  uniform sampler2D uPeopleAnim;
  attribute vec4 aSkinIndex;
  attribute vec4 aSkinWeight;
  // x: row of pose A, y: row of pose B, z: blend from A to B (0..1).
  attribute vec4 aPose;

  vec3 peopleRotate(vec4 q, vec3 v) {
    return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
  }

  void peopleSkin(int row, out vec3 outPosition, out vec3 outNormal) {
    outPosition = vec3(0.0);
    outNormal = vec3(0.0);
    for (int i = 0; i < 4; i++) {
      float weight = aSkinWeight[i];
      if (weight <= 0.0) continue;
      int texel = int(aSkinIndex[i]) * 2;
      vec4 q = texelFetch(uPeopleAnim, ivec2(texel, row), 0);
      vec3 t = texelFetch(uPeopleAnim, ivec2(texel + 1, row), 0).xyz;
      outPosition += weight * (peopleRotate(q, position) + t);
      outNormal += weight * peopleRotate(q, normal);
    }
  }
`

const VERTEX_SKIN = /* glsl */ `
  vec3 peoplePosition;
  vec3 peopleNormal;
  peopleSkin(int(aPose.x + 0.5), peoplePosition, peopleNormal);
  if (aPose.z > 0.001) {
    vec3 positionB;
    vec3 normalB;
    peopleSkin(int(aPose.y + 0.5), positionB, normalB);
    peoplePosition = mix(peoplePosition, positionB, aPose.z);
    peopleNormal = mix(peopleNormal, normalB, aPose.z);
  }
  vec3 objectNormal = normalize(peopleNormal);
`

/**
 * UNDER THE WATER. The beach's sea is a flat translucent sheet over the sand
 * (beach/geometry.ts), so a swimmer's legs and arms under it showed through it
 * as a pale cut-out at every depth alike: the owner's "ghost legs". Below the
 * sheet, inside its box, a body is faded into the water's own colour with
 * depth -- the arms just under the surface still read, the legs a metre down
 * melt into the sea -- keeping its brightness, so night stays night.
 *
 * Uniforms only, shared by every people material: the beach sets them when it
 * mounts (`setPeopleWater`) and nothing is recompiled. Until then the surface
 * is a kilometre down and the test never passes.
 */
export const PEOPLE_WATER = {
  /** x: the surface, world y; y: depth (m) at which the fade is full; z: how far towards the water at full depth. */
  uPeopleWater: { value: new Vector4(-1e6, 1.2, 0.72, 0) },
  /** The water's box, world metres: minX, maxX, minZ, maxZ. */
  uPeopleWaterBox: { value: new Vector4(0, 0, 0, 0) },
  /** The water's colour (linear), what a body fades towards. */
  uPeopleWaterColor: { value: new Color(0.16, 0.62, 0.66) },
}

/** Fade bodies below `surface` (world y) inside the box into the water; null switches it off. */
export function setPeopleWater(
  water: { surface: number; minX: number; maxX: number; minZ: number; maxZ: number } | null,
): void {
  const u = PEOPLE_WATER
  if (water === null) {
    u.uPeopleWater.value.x = -1e6
    return
  }
  u.uPeopleWater.value.x = water.surface
  u.uPeopleWaterBox.value.set(water.minX, water.maxX, water.minZ, water.maxZ)
}

const VERTEX_WATER = /* glsl */ `
  varying vec3 vPeopleWorld;
`

const FRAGMENT_WATER_HEAD = /* glsl */ `
  uniform vec4 uPeopleWater;
  uniform vec4 uPeopleWaterBox;
  uniform vec3 uPeopleWaterColor;
  varying vec3 vPeopleWorld;
`

const FRAGMENT_WATER = /* glsl */ `
  {
    float under = uPeopleWater.x - vPeopleWorld.y;
    vec4 box = uPeopleWaterBox;
    if (under > 0.0 && vPeopleWorld.x > box.x && vPeopleWorld.x < box.y && vPeopleWorld.z > box.z && vPeopleWorld.z < box.w) {
      float k = smoothstep(0.0, uPeopleWater.y, under);
      vec3 luma = vec3(0.299, 0.587, 0.114);
      vec3 water = uPeopleWaterColor * (dot(outgoingLight, luma) / max(dot(uPeopleWaterColor, luma), 1e-3));
      outgoingLight = mix(outgoingLight, water * (1.0 - 0.3 * k), uPeopleWater.z * k);
    }
  }
  #include <opaque_fragment>
`

/** The material one avatar type is drawn with. */
export function createPeopleMaterial(atlas: Texture, anim: Texture): MeshLambertMaterial {
  const material = new MeshLambertMaterial({
    map: atlas,
    // Hair is drawn as cards with a cut-out alpha. Body and head are opaque in
    // the atlas, so the test costs them nothing.
    alphaTest: 0.5,
    side: DoubleSide,
  })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uPeopleAnim = { value: anim }
    shader.uniforms.uPeopleWater = PEOPLE_WATER.uPeopleWater
    shader.uniforms.uPeopleWaterBox = PEOPLE_WATER.uPeopleWaterBox
    shader.uniforms.uPeopleWaterColor = PEOPLE_WATER.uPeopleWaterColor
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_HEAD}\n${VERTEX_WATER}`)
      .replace('#include <beginnormal_vertex>', VERTEX_SKIN)
      .replace(
        '#include <begin_vertex>',
        'vec3 transformed = peoplePosition;\n#ifdef USE_INSTANCING\n  vPeopleWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;\n#else\n  vPeopleWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#endif',
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_WATER_HEAD}`)
      .replace('#include <opaque_fragment>', FRAGMENT_WATER)
  }
  // Each avatar type has its own animation texture bound as a uniform, but the
  // program text is identical, so they can all share one compiled program.
  material.customProgramCacheKey = () => 'people-skin'
  return material
}

interface Slot {
  avatar: Avatar
  mesh: InstancedMesh
  pose: InstancedBufferAttribute
  count: number
}

/** Radius of the soft contact shadow under an adult, metres. */
const SHADOW_RADIUS = 0.34
/** The shadow sits this far above the ground so it never z-fights with it. */
const SHADOW_LIFT = 0.025

export class PeopleCrowd {
  readonly group = new Group()
  readonly capacity: number
  private readonly slots: Slot[]
  /** One flat dark disc per person: what stops a figure looking pasted on. */
  private readonly shadow: InstancedMesh
  private shadowCount = 0

  constructor(people: People, capacityPerAvatar = 32) {
    this.capacity = capacityPerAvatar
    this.group.name = 'people'
    this.slots = people.avatars.map((avatar) => {
      const geometry = avatar.geometry.clone()
      const pose = new InstancedBufferAttribute(new Float32Array(capacityPerAvatar * 4), 4)
      pose.setUsage(DynamicDrawUsage)
      geometry.setAttribute('aPose', pose)
      const mesh = new InstancedMesh(
        geometry,
        createPeopleMaterial(avatar.atlas, avatar.anim),
        capacityPerAvatar,
      )
      mesh.name = `people:${avatar.id}`
      mesh.instanceMatrix.setUsage(DynamicDrawUsage)
      // Per-person tint, multiplied over the texture. White leaves it alone.
      mesh.instanceColor = new InstancedBufferAttribute(
        new Float32Array(capacityPerAvatar * 3).fill(1),
        3,
      )
      mesh.instanceColor.setUsage(DynamicDrawUsage)
      mesh.count = 0
      // Instances are placed by the shader far from the mesh's own origin.
      mesh.frustumCulled = false
      mesh.matrixAutoUpdate = false
      this.group.add(mesh)
      return { avatar, mesh, pose, count: 0 }
    })

    const disc = new CircleGeometry(SHADOW_RADIUS, 16)
    disc.rotateX(-Math.PI / 2)
    this.shadow = new InstancedMesh(
      disc,
      new MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.3, depthWrite: false }),
      capacityPerAvatar * Math.max(1, people.avatars.length),
    )
    this.shadow.name = 'people:shadow'
    this.shadow.instanceMatrix.setUsage(DynamicDrawUsage)
    this.shadow.count = 0
    this.shadow.frustumCulled = false
    this.shadow.matrixAutoUpdate = false
    this.group.add(this.shadow)
  }

  /**
   * A small constant glow so nobody standing between two pools of light turns
   * into a black cut-out. The same fill the code-built crowd uses.
   */
  setFill(color: Color): void {
    for (const slot of this.slots) {
      const material = slot.mesh.material
      if (!Array.isArray(material)) (material as MeshLambertMaterial).emissive.copy(color)
    }
  }

  get avatarCount(): number {
    return this.slots.length
  }

  avatar(index: number): Avatar {
    return this.slots[index].avatar
  }

  /** Start a frame: forget last frame's people. */
  begin(): void {
    for (const slot of this.slots) slot.count = 0
    this.shadowCount = 0
  }

  /**
   * Place one person. Returns false when that avatar type is full, so the
   * caller can fall back to another type or to a simpler figure.
   *
   * @param yaw   rotation about +y, radians; 0 faces +z
   * @param scale 1 is the avatar's own height
   * @param rowA  baked row to show (see `rowAt`)
   * @param rowB  second row, blended in by `blend` (0 shows only A)
   * @param tint  linear RGB multiplied over the whole figure; 1, 1, 1 is none.
   *              It tints skin as well as cloth, so keep it close to white.
   */
  add(
    avatarIndex: number,
    x: number,
    y: number,
    z: number,
    yaw: number,
    scale: number,
    rowA: number,
    rowB = rowA,
    blend = 0,
    tintR = 1,
    tintG = 1,
    tintB = 1,
    /** Forward lean about the feet, radians (a sprint). 0 stands upright. */
    lean = 0,
  ): boolean {
    const slot = this.slots[avatarIndex]
    if (slot.count >= this.capacity) return false
    const i = slot.count++

    // Compose translate * rotateY * rotateX(lean) * scale by hand: no
    // temporaries per person. The figure faces local +z, so a positive lean
    // about local x tips the head toward the facing direction, pivoting on the
    // feet (the origin).
    const s = scale * CM
    const cy = Math.cos(yaw)
    const sy = Math.sin(yaw)
    const cl = lean === 0 ? 1 : Math.cos(lean)
    const sl = lean === 0 ? 0 : Math.sin(lean)
    const m = slot.mesh.instanceMatrix.array as Float32Array
    const o = i * 16
    m[o] = cy * s
    m[o + 1] = 0
    m[o + 2] = -sy * s
    m[o + 3] = 0
    m[o + 4] = sy * sl * s
    m[o + 5] = cl * s
    m[o + 6] = cy * sl * s
    m[o + 7] = 0
    m[o + 8] = sy * cl * s
    m[o + 9] = -sl * s
    m[o + 10] = cy * cl * s
    m[o + 11] = 0
    m[o + 12] = x
    m[o + 13] = y
    m[o + 14] = z
    m[o + 15] = 1

    const p = slot.pose.array as Float32Array
    p[i * 4] = rowA
    p[i * 4 + 1] = rowB
    p[i * 4 + 2] = blend
    p[i * 4 + 3] = 0

    const c = (slot.mesh.instanceColor as InstancedBufferAttribute).array as Float32Array
    c[i * 3] = tintR
    c[i * 3 + 1] = tintG
    c[i * 3 + 2] = tintB

    const sm = this.shadow.instanceMatrix.array as Float32Array
    const so = this.shadowCount++ * 16
    sm.fill(0, so, so + 16)
    sm[so] = scale
    sm[so + 5] = 1
    sm[so + 10] = scale
    sm[so + 12] = x
    sm[so + 13] = y + SHADOW_LIFT
    sm[so + 14] = z
    sm[so + 15] = 1
    return true
  }

  /** Finish a frame: hand the instance data to the GPU. */
  end(): void {
    for (const slot of this.slots) {
      slot.mesh.count = slot.count
      if (slot.count === 0) continue
      slot.mesh.instanceMatrix.needsUpdate = true
      slot.pose.needsUpdate = true
      if (slot.mesh.instanceColor) slot.mesh.instanceColor.needsUpdate = true
    }
    this.shadow.count = this.shadowCount
    if (this.shadowCount > 0) this.shadow.instanceMatrix.needsUpdate = true
  }

  dispose(): void {
    for (const slot of this.slots) {
      slot.mesh.geometry.dispose()
      const material = slot.mesh.material
      if (!Array.isArray(material)) material.dispose()
    }
    this.shadow.geometry.dispose()
    const shadowMaterial = this.shadow.material
    if (!Array.isArray(shadowMaterial)) shadowMaterial.dispose()
  }
}
