/**
 * The fish pen in the Pappanji's bay: ~480 small reef-bright fish plus a few
 * big slow ones swimming loops in the bay water round his island, just under
 * the surface, and one straight, open fence line (posts, ropes, floats, net)
 * across the bay's mouth to keep them in and the boats out.
 *
 * Four draw calls, all built once on mount:
 *   1. fence  - posts + ropes + floats, one merged vertex-coloured mesh
 *   2. net    - one ribbon, mesh holes cut in the fragment shader
 *   3. small fish - one InstancedMesh
 *   4. big fish   - one InstancedMesh (same material as 3, one program)
 * No lights, no shadows cast, no per-instance JS: the fish swim in the vertex
 * shader from `uTime`, the only number written per frame.
 *
 * The water is opaque, so under-water parts (fish, the net below the
 * surface) are drawn at the depth of the surface they are seen through (see
 * `THROUGH_SURFACE_GLSL`) and tinted towards the water colour by depth.
 *
 * Mount with no transform: everything is in world metres.
 */

import { useEffect, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import {
  Color,
  DoubleSide,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Sphere,
  Vector3,
  type IUniform,
} from 'three'
import {
  addFishInstances,
  buildFenceGeometry,
  buildFishGeometry,
  buildNetGeometry,
  FISH_SWIM_BEGIN_GLSL,
  FISH_SWIM_NORMAL_GLSL,
  FISH_SWIM_PARS_GLSL,
  THROUGH_SURFACE_GLSL,
  THROUGH_SURFACE_PARS_GLSL,
} from './fishPenGeometry'
import { NET_DEPTH, PEN_BOUNDS, PEN_WATER_Y, planFish, type Fish } from './fishPenPlan'

/** Water tint the fish fade towards with depth: the bay's own colour. */
const TINT_DAY = new Color('#3a5759')
const TINT_NIGHT = new Color('#14252b')
/** Stand-in surface height above still water, metres: clear of the bay's swell. */
const LIFT_Y = 0.45

export type FishPenProps = {
  /** 0 day, 1 night. */
  night?: number
}

type Uniforms = Record<string, IUniform>

function makeFishMaterial(u: Uniforms): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: '#ffffff', roughness: 0.42, metalness: 0.08 })
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${THROUGH_SURFACE_PARS_GLSL}\n${FISH_SWIM_PARS_GLSL}`)
      .replace('#include <beginnormal_vertex>', FISH_SWIM_NORMAL_GLSL)
      .replace('#include <begin_vertex>', FISH_SWIM_BEGIN_GLSL)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${THROUGH_SURFACE_GLSL}`)
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uTint;
uniform float uGlow;
varying vec3 vFishLocal;
varying vec3 vFishC2;
varying float vFishPattern;
varying float vFishSeed;
varying float vFishDepth;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  vec3 fl = vFishLocal;
  float m = 0.0;
  if (vFishPattern > 3.5) {
    float n = sin(fl.x * 23.0 + vFishSeed * 40.0) * sin(fl.y * 31.0 + fl.z * 17.0 + vFishSeed * 13.0);
    m = step(0.2, n);
  } else if (vFishPattern > 2.5) {
    m = smoothstep(-0.12, -0.2, fl.x);
  } else if (vFishPattern > 1.5) {
    m = 1.0 - smoothstep(0.018, 0.035, abs(fl.y));
  } else if (vFishPattern > 0.5) {
    m = step(0.62, fract(fl.x * 6.0 + 0.3)) * step(fl.x, 0.38) * step(-0.3, fl.x);
  }
  diffuseColor.rgb = mix(diffuseColor.rgb, vFishC2, m);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), smoothstep(-0.02, -0.12, fl.y) * 0.3);
  diffuseColor.rgb = mix(diffuseColor.rgb, uTint, clamp(vFishDepth * 0.26, 0.0, 0.4));
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * uGlow;',
      )
  }
  m.customProgramCacheKey = () => 'fishpen-fish-v1'
  return m
}

function makeNetMaterial(u: Uniforms): MeshBasicMaterial {
  const m = new MeshBasicMaterial({
    color: '#2a3f33',
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    side: DoubleSide,
  })
  m.forceSinglePass = true
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\n${THROUGH_SURFACE_PARS_GLSL}\nattribute vec2 aNetUv;\nvarying vec2 vNetUv;\nvarying float vNetDepth;`,
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nfloat surfaceDepth = uWaterY - transformed.y;\nvNetUv = aNetUv;\nvNetDepth = surfaceDepth;',
      )
      .replace('#include <project_vertex>', `#include <project_vertex>\n${THROUGH_SURFACE_GLSL}`)
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform vec3 uTint;\nuniform float uNetLight;\nvarying vec2 vNetUv;\nvarying float vNetDepth;',
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  // Diamond mesh, 14 cm cells. Fades to an even haze where cells go sub-pixel.
  vec2 g = vec2(vNetUv.x + vNetUv.y, vNetUv.x - vNetUv.y) / 0.14;
  vec2 f = abs(fract(g) - 0.5);
  vec2 w = fwidth(g);
  vec2 l = smoothstep(vec2(0.5 - 0.08) - w, vec2(0.5 - 0.08), f);
  float line = max(l.x, l.y);
  float far = smoothstep(0.25, 0.8, max(w.x, w.y));
  float cover = mix(line, 0.3, far);
  float under = clamp(vNetDepth / ${NET_DEPTH.toFixed(2)}, 0.0, 1.0);
  diffuseColor.rgb = mix(diffuseColor.rgb * uNetLight, uTint, under * 0.6);
  diffuseColor.a *= cover * mix(1.0, 0.35, under);
  if (diffuseColor.a < 0.02) discard;
}`,
      )
  }
  m.customProgramCacheKey = () => 'fishpen-net-v1'
  return m
}

function makeFishMesh(fish: readonly Fish[], material: MeshStandardMaterial, name: string): InstancedMesh {
  const geometry = buildFishGeometry()
  addFishInstances(geometry, fish)
  const mesh = new InstancedMesh(geometry, material, fish.length)
  const c = new Color()
  fish.forEach((f, i) => mesh.setColorAt(i, c.set(f.color)))
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  // The swim happens in the shader: cull against the whole bay.
  mesh.boundingSphere = new Sphere(new Vector3(PEN_BOUNDS.x, PEN_WATER_Y, PEN_BOUNDS.z), PEN_BOUNDS.radius + 2)
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.matrixAutoUpdate = false
  mesh.updateMatrix()
  mesh.raycast = () => {}
  mesh.name = name
  return mesh
}

export default function FishPen({ night = 0 }: FishPenProps) {
  const built = useMemo(() => {
    const uniforms: Uniforms = {
      uTime: { value: 0 },
      uWaterY: { value: PEN_WATER_Y },
      uLiftY: { value: LIFT_Y },
      uLiftOn: { value: 1 },
      uTint: { value: TINT_DAY.clone() },
      uGlow: { value: 0.12 },
      uNetLight: { value: 1 },
    }
    const plan = planFish()
    const fishMaterial = makeFishMaterial(uniforms)
    const small = makeFishMesh(plan.small, fishMaterial, 'fishpen-small-fish')
    const big = makeFishMesh(plan.big, fishMaterial, 'fishpen-big-fish')

    const fenceMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 })
    const fence = new Mesh(buildFenceGeometry(), fenceMaterial)
    fence.castShadow = false
    fence.receiveShadow = true
    fence.matrixAutoUpdate = false
    fence.updateMatrix()
    fence.name = 'fishpen-fence'

    const net = new Mesh(buildNetGeometry(), makeNetMaterial(uniforms))
    net.castShadow = false
    net.receiveShadow = false
    net.matrixAutoUpdate = false
    net.updateMatrix()
    net.raycast = () => {}
    net.renderOrder = 1
    net.name = 'fishpen-net'

    return { uniforms, small, big, fence, net, fishMaterial }
  }, [])

  useEffect(() => {
    const u = built.uniforms
    ;(u.uTint.value as Color).copy(TINT_DAY).lerp(TINT_NIGHT, night)
    // Brighter by night: lit by the Pappanji's fire and the floodlights.
    u.uGlow.value = 0.12 + 0.4 * night
    u.uNetLight.value = 1 - 0.7 * night
  }, [built, night])

  useFrame((state) => {
    built.uniforms.uTime.value = state.clock.elapsedTime
  })

  useEffect(
    () => () => {
      built.small.geometry.dispose()
      built.big.geometry.dispose()
      built.fishMaterial.dispose()
      built.small.dispose()
      built.big.dispose()
      built.fence.geometry.dispose()
      ;(built.fence.material as MeshStandardMaterial).dispose()
      built.net.geometry.dispose()
      ;(built.net.material as MeshBasicMaterial).dispose()
    },
    [built],
  )

  return (
    <group name="fish-pen">
      <primitive object={built.fence} />
      <primitive object={built.net} />
      <primitive object={built.small} />
      <primitive object={built.big} />
    </group>
  )
}
