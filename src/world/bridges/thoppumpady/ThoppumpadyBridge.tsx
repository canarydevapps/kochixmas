import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { CanvasTexture, Color, DoubleSide, SRGBColorSpace, UniformsLib, UniformsUtils, type ShaderMaterial } from 'three'
import {
  publishObstruction,
  registerReflectors,
  releaseObstruction,
  releaseReflectors,
} from '../../marine/water/datum'
import type { Reflector } from '../../marine/water/reflections'
import {
  SIGN_ASPECT,
  THOPPUMPADY_ORIGIN,
  THOPPUMPADY_PAINT,
  buildThoppumpadyGeometry,
  thoppumpadyReflectors,
} from './thoppumpadyGeometry'
import { THOPPUMPADY_LED, buildThoppumpadyLeds, ledFragmentShader, ledVertexShader } from './thoppumpadyLeds'
import { AXIS_X, LIFT_SPAN, THOPPUMPADY_NAME, zOf } from './thoppumpadySite'

/**
 * Thoppumpady Bridge — Kochi's old harbour lift bridge, cut down to our canal:
 * a long low girder deck on squat grey pier blocks, white-and-black railings,
 * grey lamp poles one side, and at the middle two black steel lattice towers
 * tied at the top, with the dark lifting span hung between them on iron ropes.
 * See `thoppumpadySite.ts` for the plan.
 *
 * WORLD metres; the group mounts itself at `THOPPUMPADY_ORIGIN`, no rotation.
 *
 * COST: four draw calls (structure, lamp globes, name boards, and the festive
 * LED strips as one `Points` set, see `thoppumpadyLeds.ts`), no lights. Night
 * and the LEDs' chase only change uniforms, so the materials never recompile.
 * The lifting span is drawn down and does not move, so its LEDs are fixed too.
 */

export type ThoppumpadyBridgeProps = {
  /** 0 in daylight, 1 at night. */
  night: number
}

/** The name plate: white capitals on black, bolted to the top girder. */
function makeSignTexture(): CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const height = 128
  const width = Math.min(2048, Math.round(height * SIGN_ASPECT))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = THOPPUMPADY_PAINT.black
  ctx.fillRect(0, 0, width, height)
  ctx.strokeStyle = THOPPUMPADY_PAINT.white
  ctx.lineWidth = 5
  ctx.strokeRect(8, 8, width - 16, height - 16)
  ctx.fillStyle = THOPPUMPADY_PAINT.white
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = 'bold 76px Arial, Helvetica, sans-serif'
  ctx.fillText(THOPPUMPADY_NAME.toUpperCase(), width / 2, height / 2 + 4, width - 60)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

/** The LEDs are scenery: never the target of a click or a pick. */
const noRaycast = () => {}

export default function ThoppumpadyBridge({ night }: ThoppumpadyBridgeProps) {
  const built = useMemo(() => buildThoppumpadyGeometry(), [])
  const sign = useMemo(() => makeSignTexture(), [])

  useEffect(
    () => () => {
      built.structure.dispose()
      built.glow.dispose()
      built.sign.dispose()
    },
    [built],
  )
  useEffect(() => () => sign?.dispose(), [sign])

  // The festive LED strips: one geometry, one shader, animated by uniforms.
  const leds = useMemo(() => buildThoppumpadyLeds(), [])
  useEffect(() => () => leds.dispose(), [leds])
  const ledUniforms = useMemo(
    () =>
      UniformsUtils.merge([
        UniformsLib.fog,
        {
          uTime: { value: 0 },
          uNight: { value: 0 },
          uSize: { value: THOPPUMPADY_LED.size },
          uViewportH: { value: 1080 },
          uMinPixels: { value: THOPPUMPADY_LED.minPixels },
        },
      ]),
    [],
  )
  const ledMaterial = useRef<ShaderMaterial>(null)
  useFrame((state) => {
    const m = ledMaterial.current
    if (!m) return
    m.uniforms.uTime.value = state.clock.elapsedTime
    m.uniforms.uNight.value = night
    m.uniforms.uViewportH.value = state.size.height * state.gl.getPixelRatio()
  })

  // The lamps over the canal, for the water's night reflections, and the
  // lifting span's soffit, for the boats' air-draft check. The group is
  // mounted at y = 0 with no rotation, so local heights ARE world heights.
  const reflectors = useMemo<Reflector[]>(() => thoppumpadyReflectors(), [])
  useEffect(() => {
    registerReflectors('thoppumpady', reflectors)
    return () => releaseReflectors('thoppumpady')
  }, [reflectors])
  useEffect(() => {
    publishObstruction('thoppumpady', {
      soffitY: LIFT_SPAN.soffitY,
      x: AXIS_X,
      z: zOf((LIFT_SPAN.u0 + LIFT_SPAN.u1) / 2),
      label: `the ${THOPPUMPADY_NAME} lifting span`,
    })
    return () => releaseObstruction('thoppumpady')
  }, [])

  const globeLevel = useMemo(() => new Color().setScalar(0.35 + 0.9 * night), [night])

  return (
    <group position={[THOPPUMPADY_ORIGIN[0], THOPPUMPADY_ORIGIN[1], THOPPUMPADY_ORIGIN[2]]}>
      <mesh geometry={built.structure} castShadow receiveShadow>
        <meshStandardMaterial
          vertexColors
          roughness={0.8}
          metalness={0.1}
          side={DoubleSide}
          emissive="#ffe2b8"
          emissiveIntensity={0.08 * night}
        />
      </mesh>
      <mesh geometry={built.glow}>
        <meshBasicMaterial vertexColors color={globeLevel} toneMapped={false} />
      </mesh>
      <points geometry={leds} raycast={noRaycast}>
        <shaderMaterial
          ref={ledMaterial}
          vertexShader={ledVertexShader}
          fragmentShader={ledFragmentShader}
          uniforms={ledUniforms}
          fog
        />
      </points>
      {sign && (
        <mesh geometry={built.sign}>
          <meshStandardMaterial
            map={sign}
            roughness={0.8}
            emissive="#ffffff"
            emissiveMap={sign}
            emissiveIntensity={0.3 * night}
          />
        </mesh>
      )}
    </group>
  )
}

export { ThoppumpadyBridge }
