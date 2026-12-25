import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { BackSide, Color, Mesh, ShaderMaterial, SphereGeometry } from 'three'
import { SKY_HAZE_TOP } from './grade/atmosphere'

/**
 * A sky that meets the fog.
 *
 * Beyond the fog's far distance every surface resolves to the fog colour, but
 * the sky above the horizon was the flat background colour. At night those
 * are #3d4460 and #091733, so the overview showed a hard band where the haze
 * of the ground stopped and the sky began, across the whole frame at every
 * hour.
 *
 * This dome blends from the fog colour at the horizon to the sky colour
 * overhead, reading both from the daylight model, so the seam is gone at any
 * time of day. It follows the camera, never writes depth and draws first, so
 * the stars, moon, fireworks and everything else sit in front of it.
 */

const RADIUS = 600

const vertexShader = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const fragmentShader = /* glsl */ `
  uniform vec3 uHorizon;
  uniform vec3 uZenith;
  varying vec3 vDirection;
  void main() {
    // Fog colour at and below the horizon, easing into the sky by ~13
    // degrees (SKY_HAZE_TOP, grade/atmosphere.ts; was ~20).
    float t = smoothstep(-0.02, ${SKY_HAZE_TOP.toFixed(3)}, vDirection.y);
    gl_FragColor = vec4(mix(uHorizon, uZenith, t), 1.0);
    // Colour-space encode only, NOT tone mapping: built-in materials apply
    // fog after tone mapping, so a fully fogged surface comes out as the raw
    // fog colour, and the dome has to match that. Measured by day: ground
    // haze (194,220,244) = #c2dcf4 exactly; with ACES the dome read
    // (204,214,222) and showed a band. At night the bloom pass renders to a
    // target, where this encode is a no-op and the grade handles both.
    #include <colorspace_fragment>
  }
`

type SkyDomeProps = {
  /** The fog colour: what the far ground resolves to at the horizon. */
  horizon: Color
  /** The sky colour overhead. */
  zenith: Color
}

export default function SkyDome({ horizon, zenith }: SkyDomeProps) {
  const mesh = useRef<Mesh>(null)

  const { geometry, material } = useMemo(
    () => ({
      geometry: new SphereGeometry(RADIUS, 32, 16),
      material: new ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: {
          uHorizon: { value: new Color() },
          uZenith: { value: new Color() },
        },
        side: BackSide,
        depthWrite: false,
        fog: false,
      }),
    }),
    [],
  )

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useEffect(() => {
    ;(material.uniforms.uHorizon.value as Color).copy(horizon)
    ;(material.uniforms.uZenith.value as Color).copy(zenith)
  }, [material, horizon, zenith])

  // Centred on the camera so the horizon is always at eye level, wherever
  // the player walks; well inside the camera's far plane.
  useFrame(({ camera }) => {
    mesh.current?.position.copy(camera.position)
  })

  return (
    <mesh
      ref={mesh}
      geometry={geometry}
      material={material}
      renderOrder={-1}
      frustumCulled={false}
    />
  )
}
