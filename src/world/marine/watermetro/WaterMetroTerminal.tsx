/**
 * The Kochi Water Metro terminal and its moored ferry.
 *
 * Placements: `waterMetroSite.ts`. Geometry: `waterMetroGeometry.ts`. This file
 * only turns those into meshes and keeps them lit.
 *
 * DRAW CALLS: 6, materials: 4, no three.js lights, no shadow casters.
 *
 *   1. terminal   hall, roof, walkway, gangway, pontoon, piles, rails, seats,
 *                 gates and counter, merged, vertex-coloured, standard material
 *   2. glow       ceiling, ticket window, gate readers, LED strips, lamp heads:
 *                 unlit, vertex-coloured, brighter after dark
 *   3. lamps      one additive Points system for the bulbs
 *   4. signs      both station boards, ONE geometry with one canvas texture
 *   5. ferry      the catamaran, merged; SHARES material 1
 *   6. windows    the ferry's cabin and wheelhouse glass: tinted by day, lit
 *                 at night
 *
 * The ferry is the only thing that moves: it rides the swell at its mooring.
 * `useFrame` writes three numbers into an existing group and allocates nothing.
 */

import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  MeshBasicMaterial,
  MeshStandardMaterial,
  SRGBColorSpace,
  type Group,
  type PointsMaterial,
  type Texture,
} from 'three'
import { merge } from '../jetty/jettyGeometry'
import { ferryParts, signGeometry, terminalParts } from './waterMetroGeometry'
import { WM_FERRY, WM_LAMPS, WM_SIGN, WM_WATER_Y } from './waterMetroSite'

export type WaterMetroTerminalProps = {
  /** 0 day, 1 night. */
  night: number
  /**
   * The swell, metres from still water, as the fleet takes it
   * (`marine/water` `waterHeightAt`). Optional: without it the ferry rocks on
   * a gentle sine of its own.
   */
  waterHeightAt?: (x: number, z: number, timeSeconds: number) => number
}

/* --------------------------------------------------------------- the sign */

let boardTexture: Texture | null = null

/** The station board: maroon, logo left, Malayalam over English, like the real ones. */
function signTexture(): Texture | null {
  if (boardTexture) return boardTexture
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 160
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#7d2a22'
  ctx.fillRect(0, 0, 1024, 160)
  // Panel joints, as on the real fascia boards.
  ctx.strokeStyle = 'rgba(0,0,0,0.18)'
  ctx.lineWidth = 2
  for (let x = 128; x < 1024; x += 128) {
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, 160)
    ctx.stroke()
  }
  // The mark: two interlocking wave-peaks, teal and blue. Drawn, not copied.
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 14
  ctx.strokeStyle = '#19a99c'
  ctx.beginPath()
  ctx.moveTo(34, 94)
  ctx.lineTo(62, 42)
  ctx.lineTo(92, 94)
  ctx.lineTo(118, 52)
  ctx.stroke()
  ctx.strokeStyle = '#3f7fe0'
  ctx.beginPath()
  ctx.moveTo(98, 94)
  ctx.lineTo(128, 42)
  ctx.lineTo(162, 94)
  ctx.stroke()
  ctx.fillStyle = '#ffffff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = '700 18px "Segoe UI", "Noto Sans", sans-serif'
  ctx.fillText('WATER METRO', 98, 126)

  ctx.textAlign = 'left'
  ctx.font = '700 46px "Noto Sans Malayalam", "Manjari", "Nirmala UI", "Segoe UI", sans-serif'
  ctx.fillText(WM_SIGN.malayalam, 196, 54, 470)
  ctx.font = '700 50px "Segoe UI", "Noto Sans", sans-serif'
  ctx.fillText(WM_SIGN.english, 196, 114, 520)

  ctx.textAlign = 'right'
  ctx.font = '700 34px "Noto Sans Malayalam", "Manjari", "Nirmala UI", "Segoe UI", sans-serif'
  ctx.fillText(WM_SIGN.stationMalayalam, 1000, 54, 270)
  ctx.font = '600 32px "Segoe UI", "Noto Sans", sans-serif'
  ctx.fillText(WM_SIGN.station.toUpperCase(), 1000, 112, 270)

  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  boardTexture = texture
  return boardTexture
}

let bulbTexture: Texture | null = null
function lampTexture(): Texture | null {
  if (bulbTexture) return bulbTexture
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  gradient.addColorStop(0, 'rgba(255,255,255,1)')
  gradient.addColorStop(0.3, 'rgba(240,248,255,0.9)')
  gradient.addColorStop(0.65, 'rgba(190,220,255,0.28)')
  gradient.addColorStop(1, 'rgba(160,200,255,0)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 64, 64)
  bulbTexture = new CanvasTexture(canvas)
  return bulbTexture
}

/* ---------------------------------------------------------- component --- */

export default function WaterMetroTerminal({ night, waterHeightAt }: WaterMetroTerminalProps) {
  const ferryRef = useRef<Group>(null)
  const lampMaterialRef = useRef<PointsMaterial>(null)
  const sprite = useMemo(() => lampTexture(), [])
  const board = useMemo(() => signTexture(), [])

  const built = useMemo(() => {
    const terminal = terminalParts()
    const ferry = ferryParts()
    const positions: number[] = []
    const tints: number[] = []
    const warm = new Color('#ffd9a0')
    const cool = new Color('#e8f3ff')
    for (const lamp of WM_LAMPS) {
      positions.push(lamp.x, lamp.y, lamp.z)
      const c = lamp.warm ? warm : cool
      tints.push(c.r, c.g, c.b)
    }
    return {
      terminal: merge(terminal.structure),
      glow: merge(terminal.glow),
      ferry: merge(ferry.structure),
      windows: merge(ferry.glow),
      signs: signGeometry(),
      positions: new Float32Array(positions),
      colors: new Float32Array(tints),
    }
  }, [])

  const materials = useMemo(
    () => ({
      solid: new MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.78,
        metalness: 0.04,
        emissive: new Color('#4a3a2a'),
        emissiveIntensity: 0.1,
      }),
      glow: new MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
      windows: new MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
      sign: new MeshStandardMaterial({
        map: board ?? null,
        emissiveMap: board ?? null,
        emissive: new Color('#ffffff'),
        emissiveIntensity: 0.1,
        roughness: 0.6,
        toneMapped: false,
      }),
    }),
    [board],
  )

  useEffect(() => {
    const { solid, glow, windows, sign } = materials
    solid.emissiveIntensity = 0.08 + 0.3 * night
    // Unlit surfaces: `color` multiplies the vertex colours.
    glow.color.setScalar(0.82 + 0.8 * night)
    // Near-black tinted glass by day (0.14 read as tan once sRGB-encoded), lit after dark.
    windows.color.setScalar(0.035 + 1.2 * night)
    sign.emissiveIntensity = 0.12 + 0.75 * night
    const lamp = lampMaterialRef.current
    if (lamp) {
      lamp.opacity = 0.12 + 0.88 * night
      lamp.size = 0.4 + 0.45 * night
    }
  }, [night, materials])

  useEffect(() => {
    const geometries = [built.terminal, built.glow, built.ferry, built.windows, built.signs]
    return () => {
      for (const g of geometries) g.dispose()
    }
  }, [built])

  useEffect(() => {
    return () => {
      for (const m of Object.values(materials)) m.dispose()
    }
  }, [materials])

  // The ferry rides the swell at her lines. Damped (she is moored, and close to
  // the bank where the swell fades) and clamped, so she can never climb onto
  // the pontoon whatever the water module's amplitude does.
  useFrame((state) => {
    const group = ferryRef.current
    if (!group) return
    const time = state.clock.elapsedTime
    let heave = 0.05 * Math.sin(time * 0.9)
    if (waterHeightAt) {
      const h = waterHeightAt(WM_FERRY.x, WM_FERRY.z, time) * 0.6
      heave = h > 0.3 ? 0.3 : h < -0.3 ? -0.3 : h
    }
    group.position.y = WM_WATER_Y + heave
    group.rotation.z = 0.012 * Math.sin(time * 0.7 + 1.3)
    group.rotation.x = 0.006 * Math.sin(time * 0.55)
  })

  return (
    <group name="kochi-water-metro">
      <mesh geometry={built.terminal} material={materials.solid} receiveShadow />
      <mesh geometry={built.glow} material={materials.glow} />
      <mesh geometry={built.signs} material={materials.sign} />
      <points frustumCulled={false}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[built.positions, 3]} />
          <bufferAttribute attach="attributes-color" args={[built.colors, 3]} />
        </bufferGeometry>
        <pointsMaterial
          ref={lampMaterialRef}
          vertexColors
          transparent
          depthWrite={false}
          sizeAttenuation
          blending={AdditiveBlending}
          toneMapped={false}
          map={sprite ?? null}
          size={0.4 + 0.45 * night}
          opacity={0.12 + 0.88 * night}
        />
      </points>
      {/* Yaw first, then the small roll/pitch the frame loop writes. */}
      <group position={[WM_FERRY.x, 0, WM_FERRY.z]} rotation={[0, WM_FERRY.yaw, 0]}>
        <group ref={ferryRef} position={[0, WM_WATER_Y, 0]}>
          <mesh geometry={built.ferry} material={materials.solid} receiveShadow />
          <mesh geometry={built.windows} material={materials.windows} />
        </group>
      </group>
    </group>
  )
}
