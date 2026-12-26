import { useFrame } from '@react-three/fiber'
import { useLayoutEffect, useMemo, useRef } from 'react'
import type { InstancedMesh, Object3D, PointLight, SpotLight } from 'three'
import {
  AdditiveBlending,
  CircleGeometry,
  Color,
  CylinderGeometry,
  MeshBasicMaterial,
  Matrix4,
  Object3D as Obj3D,
  ShaderMaterial,
  Vector3,
} from 'three'

import { burnStateAt } from './burn'
import { BASE_LAMPS, EFFIGY_SITE, FLOODLIGHTS, FLOOD_AIM_Y, REFLECTION_PATCH } from './islandBurnSite'
import {
  FLOOD_COLOR,
  LAMP_COLOR,
  LAMP_DISTANCE,
  LOW_DATA,
  floodlightRig,
  lampRingAt,
  waterGlowAt,
} from './islandLighting'
import { IDLE_T, liveSequenceSeconds } from './midnightSequence'

/** Height of the glow disc over still water, metres: more than the swell and chop together. */
const GLOW_LIFT = 0.4

/**
 * IslandLights.tsx — the four floodlights, the ring of lamps, and the red glow
 * and reflection on the canal.
 *
 * ## Where to mount it
 *
 * Every position this component uses is in WORLD SURVEY METRES, because that is
 * the frame the island, the canal and the effigy are all declared in. If the
 * group you mount it in is not at the world origin, pass `origin` — the same
 * contract `sky/Fireworks.tsx` uses, and for the same reason: the lights sit on
 * surveyed soil and the glow sits on surveyed water, so the component has to
 * know where its own local origin is. Getting this wrong is the floating
 * landmark bug, so it is a prop and not an assumption.
 *
 * ## What it costs
 *
 * Three draw calls and up to nineteen lights, and the lights are the expensive
 * half: every light in a three.js scene is a uniform block in EVERY lit
 * material's shader, so adding the nineteenth recompiles the world. Hence:
 *
 * - the lamp ring's flames are ONE instanced mesh (one draw call for fourteen
 *   lamps), and only `lampLights` of them are real lights;
 * - the glow pool and the reflection are one additive plane each, drawn ON the
 *   water surface in the manner `Fireworks.tsx` already established, so nothing
 *   has to be turned off to make them visible;
 * - every light is MOUNTED ALWAYS and scaled to zero by day, never mounted at
 *   dusk, for the same reason `RainTree.tsx` says: mounting a light changes
 *   three's light hash and recompiles every lit material in the scene.
 *
 * Nothing in here flashes on its own. The lamp flicker and the glow pulse both
 * go through `safeFlicker`, which is bound to three flashes a second and flat
 * under prefers-reduced-motion.
 */

export type IslandLightsProps = {
  /** 0 by day, 1 at night. The whole rig scales with it. */
  night: number
  /**
   * World position of the group this is mounted in, survey metres. Defaults to
   * the world origin, which is what a group at [0, 0, 0] means.
   */
  origin?: readonly [number, number]
  /**
   * Seconds since ignition, for a preview with no sequence driver mounted.
   * Normally left alone: the rig samples the live sequence itself, exactly as
   * `Fire.tsx` and `Smoke.tsx` do.
   */
  burnSeconds?: number
  /** Weak device / low data: see `LOW_DATA` in islandLighting.ts. */
  lowData?: boolean
}

/* --------------------------------------------------------------- the glow --- */

/**
 * The red pool and the figure's reflection, on one plane.
 *
 * `uReflect` draws a vertical streak away from the island — a reflection in
 * moving water is not a mirror image, it is the image smeared along the line
 * between the viewer and the source, and a smear is both cheaper and more
 * convincing than a real mirror pass. `uGlow` is the broad radial pool it sits
 * in. Both are additive on the water, so the boats and the bridge still read
 * through them.
 */
const glowVertex = /* glsl */ `
  varying vec2 vLocal;
  void main() {
    vLocal = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const glowFragment = /* glsl */ `
  uniform float uGlow;
  uniform float uReflect;
  uniform float uRadius;
  uniform float uTime;
  uniform vec3 uColor;
  varying vec2 vLocal;

  void main() {
    float r = length(vLocal) / uRadius;
    if (r > 1.0) discard;

    // The broad pool: brightest at the waterline, gone by the edge.
    float pool = pow(1.0 - r, 2.2) * uGlow;

    // The reflection: a streak along +y of the plane's own space, which the
    // component orients away from the island. Narrow, long, and broken up by a
    // slow chop so it never reads as a solid bar of paint.
    float across = abs(vLocal.x) / max(uRadius * 0.18, 0.001);
    float along = clamp(vLocal.y / uRadius, 0.0, 1.0);
    float chop = 0.55 + 0.45 * sin(vLocal.y * 1.7 + uTime * 1.3)
                      * sin(vLocal.y * 0.41 - uTime * 0.7);
    float streak = exp(-across * across) * (1.0 - along) * chop * uReflect;

    float a = clamp(pool + streak, 0.0, 1.0);
    if (a <= 0.003) discard;
    gl_FragColor = vec4(uColor * (0.6 + a), a);
  }
`

/* ---------------------------------------------------------- the component --- */

export default function IslandLights({
  night,
  origin = [0, 0],
  burnSeconds = IDLE_T,
  lowData = false,
}: IslandLightsProps) {
  /** World -> this group's local space. One place, used by everything below. */
  const local = useMemo(
    () => (x: number, z: number): [number, number] => [x - origin[0], z - origin[1]],
    [origin],
  )

  const floodRefs = useRef<(SpotLight | null)[]>([])
  const targetRefs = useRef<(Object3D | null)[]>([])
  const lampLightRefs = useRef<(PointLight | null)[]>([])
  const lampMesh = useRef<InstancedMesh>(null)
  const glowRef = useRef<ShaderMaterial>(null)

  const activeFloods = lowData ? LOW_DATA.floodlightIndices : FLOODLIGHTS.map((_, i) => i)
  const lampLightCount = lowData
    ? LOW_DATA.lampLights
    : Math.min(LOW_DATA.fullLampLights, BASE_LAMPS.length)

  /* ---- the lamp flames: one instanced mesh, fourteen little cylinders ---- */
  const lampKit = useMemo(() => {
    // A squat cylinder reads as a clay lamp from the far bank and costs 12
    // triangles. The flame itself is the emissive colour, not geometry.
    const geometry = new CylinderGeometry(0.1, 0.14, 0.26, 7)
    const material = new MeshBasicMaterial({
      color: new Color(LAMP_COLOR.r, LAMP_COLOR.g, LAMP_COLOR.b),
      toneMapped: false,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
    })
    return { geometry, material }
  }, [])

  /* ---- the glow plane ---- */
  const glowKit = useMemo(() => {
    const geometry = new CircleGeometry(REFLECTION_PATCH.radius, 48)
    const material = new ShaderMaterial({
      vertexShader: glowVertex,
      fragmentShader: glowFragment,
      uniforms: {
        uGlow: { value: 0 },
        uReflect: { value: 0 },
        uRadius: { value: REFLECTION_PATCH.radius },
        uTime: { value: 0 },
        uColor: { value: new Vector3(1, 0.26, 0.1) },
      },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })
    return { geometry, material }
  }, [])

  // Place the lamp instances once. They do not move.
  useLayoutEffect(() => {
    const mesh = lampMesh.current
    if (!mesh) return
    const dummy = new Obj3D()
    const m = new Matrix4()
    for (let i = 0; i < BASE_LAMPS.length; i += 1) {
      const lamp = BASE_LAMPS[i]
      const [lx, lz] = local(lamp.x, lamp.z)
      dummy.position.set(lx, lamp.y + 0.13, lz)
      dummy.updateMatrix()
      m.copy(dummy.matrix)
      mesh.setMatrixAt(i, m)
    }
    mesh.instanceMatrix.needsUpdate = true
  }, [local])

  // Aim each floodlight at the figure. Done in an effect, not in the frame
  // loop: the aim point only moves if the effigy is rebuilt, which is a reload.
  useLayoutEffect(() => {
    for (let i = 0; i < FLOODLIGHTS.length; i += 1) {
      const light = floodRefs.current[i]
      const target = targetRefs.current[i]
      if (light && target) light.target = target
    }
  })

  useFrame((state) => {
    const live = liveSequenceSeconds()
    const burn = burnStateAt(live <= IDLE_T / 2 ? burnSeconds : live)
    const time = state.clock.elapsedTime

    const floods = floodlightRig(night, burn)
    for (let i = 0; i < FLOODLIGHTS.length; i += 1) {
      const light = floodRefs.current[i]
      if (!light) continue
      // A light that is not in the low-data set is set to zero rather than
      // unmounted, so the light hash never changes and nothing recompiles.
      light.intensity = activeFloods.includes(i) ? floods.intensity[i] : 0
      light.angle = floods.angle[i]
    }

    const lamps = lampRingAt(night, burn, time, BASE_LAMPS.length)
    for (let i = 0; i < lampLightRefs.current.length; i += 1) {
      const light = lampLightRefs.current[i]
      if (light) light.intensity = i < lampLightCount ? lamps[i] : 0
    }
    // The flames themselves: one shared opacity, driven by the mean of the
    // ring, so fourteen instanced dots still breathe without fourteen uniforms.
    let mean = 0
    for (let i = 0; i < lamps.length; i += 1) mean += lamps[i]
    mean = lamps.length > 0 ? mean / lamps.length : 0
    lampKit.material.opacity = Math.min(1, mean / 3)

    const glow = waterGlowAt(burn, night, time)
    const mat = glowRef.current
    if (mat) {
      mat.uniforms.uGlow.value = lowData && !LOW_DATA.glowPool ? 0 : glow.glow * glow.pulse
      mat.uniforms.uReflect.value = glow.reflection * glow.pulse
      mat.uniforms.uTime.value = time
      ;(mat.uniforms.uColor.value as Vector3).set(glow.color.r, glow.color.g, glow.color.b)
    }
  })

  const [ex, ez] = local(EFFIGY_SITE.x, EFFIGY_SITE.z)

  return (
    <>
      {/* The four warm floodlights, pointing up at the figure. */}
      {FLOODLIGHTS.map((f, i) => {
        const [fx, fz] = local(f.x, f.z)
        return (
          <group key={`flood-${i}`}>
            <spotLight
              ref={(node) => {
                floodRefs.current[i] = node
              }}
              position={[fx, f.y + 0.35, fz]}
              intensity={0}
              angle={f.halfAngle}
              penumbra={0.55}
              decay={2}
              distance={f.throwDistance * 2.4}
              color={`rgb(${Math.round(FLOOD_COLOR.r * 255)}, ${Math.round(
                FLOOD_COLOR.g * 255,
              )}, ${Math.round(FLOOD_COLOR.b * 255)})`}
            />
            <object3D
              ref={(node) => {
                targetRefs.current[i] = node
              }}
              position={[ex, FLOOD_AIM_Y, ez]}
            />
          </group>
        )
      })}

      {/* The ring of small lamps: one draw call for all of them. */}
      <instancedMesh
        ref={lampMesh}
        args={[lampKit.geometry, lampKit.material, BASE_LAMPS.length]}
        frustumCulled={false}
      />
      {BASE_LAMPS.slice(0, Math.max(lampLightCount, 1)).map((lamp, i) => {
        const [lx, lz] = local(lamp.x, lamp.z)
        return (
          <pointLight
            key={`lamp-${i}`}
            ref={(node) => {
              lampLightRefs.current[i] = node
            }}
            position={[lx, lamp.y + 0.55, lz]}
            intensity={0}
            distance={LAMP_DISTANCE}
            decay={2}
            color={`rgb(${Math.round(LAMP_COLOR.r * 255)}, ${Math.round(
              LAMP_COLOR.g * 255,
            )}, ${Math.round(LAMP_COLOR.b * 255)})`}
          />
        )
      })}

      {/*
        The red glow and the reflection, lying flat ON the water.
        Rotated -90 about x so the plane's +y runs along world +z, which is
        across the canal and away from the island -- the direction a reflection
        seen from either bank runs. Lifted clear of the highest swell: at 2 cm
        the moving water cut through it and gave the glow hard, straight edges.
      */}
      <mesh
        geometry={glowKit.geometry}
        position={[ex, REFLECTION_PATCH.y + GLOW_LIFT, ez]}
        rotation={[-Math.PI / 2, 0, 0]}
        renderOrder={2}
        frustumCulled={false}
      >
        <primitive ref={glowRef} object={glowKit.material} attach="material" />
      </mesh>
    </>
  )
}
