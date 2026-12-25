/**
 * The Kochi Water Metro terminal and its moored ferry.
 *
 * Placements: `waterMetroSite.ts`. Geometry: `waterMetroGeometry.ts`. This file
 * only turns those into meshes and keeps them lit.
 *
 * DRAW CALLS: 8 (7 by day), materials: 6, no three.js lights, no shadow casters.
 *
 *   1. terminal   hall, roof, walkway, gangway, pontoon, piles, rails, seats,
 *                 gates and counter, merged, vertex-coloured, standard material
 *   2. glow       ceiling, ticket window, gate readers, LED strips, lamp heads:
 *                 unlit, vertex-coloured, brighter after dark
 *   3. lamps      one additive Points system for the bulbs
 *   4. signs      both station boards, ONE geometry with one canvas texture
 *   5. ferry      the catamaran, an InstancedMesh
 *                 (`FerryFleet`); SHARES material 1
 *   6. glass      the fleet's cabin, door and wheelhouse panes, one
 *                 InstancedMesh, transparent tinted glass: the cabin interior
 *                 (`ferryModel.ts`) shows through by day and glows at night
 *   7. windows    the fleet's navigation lights and cabin LED strips, one
 *                 InstancedMesh: near-black by day, lit at night
 *   8. night      additive, NIGHT ONLY (not drawn by day): the hall's glazing
 *                 lit from inside, LED lines under the fascia and along the
 *                 canopies and gangway rails, the roof outlined in Water Metro
 *                 teal, backlit board frames, pools of lamplight on the pontoon
 *
 * Materials and their night levels live in `waterMetroGeometry.ts`
 * (`createWaterMetroMaterials`, `applyWaterMetroNight`) so every ferry in the
 * livery lights the same. Night writes material values only; nothing recompiles.
 *
 * The ferry is the only thing that moves: ONE boat on a shared-clock
 * timetable (`ferryTimetable.ts`) -- alongside here, across the channel to the
 * beach landing, back again. `FerryFleet` draws it instanced (one instance per
 * part, the same draw calls a plain mesh would cost) and writes its matrix each
 * frame without allocating.
 */

import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  SRGBColorSpace,
  type Mesh,
  type PointsMaterial,
  type Texture,
} from 'three'
import { merge } from '../jetty/jettyGeometry'
import { registerReflectors, releaseReflectors } from '../water/datum'
import type { Reflector } from '../water/reflections'
import {
  applyWaterMetroNight,
  createWaterMetroMaterials,
  ferryDetailStart,
  ferryParts,
  signGeometry,
  terminalNightGeometry,
  terminalParts,
  waterMetroNightLevels,
} from './waterMetroGeometry'
import {
  HALL_DEPTH,
  PONTOON_S0,
  WM_DECK_Y,
  WM_LAMPS,
  WM_SIGN,
  fromWaterMetroFrame,
  toWaterMetroFrame,
} from './waterMetroSite'
import FerryFleet, { type FerryFleetPart } from './FerryFleet'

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

/* -------------------------------------------------------- reflections --- */

/**
 * What the terminal offers the water's night reflections: every other pontoon
 * lamp and the lit seaward glazing of the hall. Three of the shared pool's 24
 * slots -- the pool is the whole shore's, so this stays a sample.
 */
const WM_REFLECTORS: Reflector[] = (() => {
  const out: Reflector[] = []
  const pontoon = WM_LAMPS.filter((lamp) => toWaterMetroFrame(lamp.x, lamp.z)[0] >= PONTOON_S0)
  for (let i = 0; i < pontoon.length; i += 2) {
    const lamp = pontoon[i]
    out.push({ x: lamp.x, y: lamp.y, z: lamp.z, color: '#e3f2ff', intensity: 0.8 })
  }
  const hall = fromWaterMetroFrame(HALL_DEPTH, 0)
  out.push({ x: hall[0], y: WM_DECK_Y + 2.2, z: hall[1], color: '#ffc98a', intensity: 0.7 })
  return out
})()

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
  const nightMeshRef = useRef<Mesh>(null)
  const lampMaterialRef = useRef<PointsMaterial>(null)
  const sprite = useMemo(() => lampTexture(), [])
  const board = useMemo(() => signTexture(), [])

  const built = useMemo(() => {
    const terminal = terminalParts()
    const ferry = ferryParts()
    // Read before merging: merge disposes the parts.
    const ferryDetail = ferryDetailStart(ferry)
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
      ferryDetail,
      windows: merge(ferry.glow),
      glass: merge(ferry.glass),
      signs: signGeometry(),
      night: terminalNightGeometry(),
      positions: new Float32Array(positions),
      colors: new Float32Array(tints),
    }
  }, [])

  const materials = useMemo(() => createWaterMetroMaterials(board ?? null), [board])

  // Night changes material VALUES only (see `applyWaterMetroNight`): no
  // define, no program switch, nothing recompiles at dusk.
  useEffect(() => {
    const level = applyWaterMetroNight(materials, night)
    const lamp = lampMaterialRef.current
    if (lamp) {
      lamp.opacity = level.lampOpacity
      lamp.size = level.lampSize
    }
    const nightMesh = nightMeshRef.current
    if (nightMesh) nightMesh.visible = level.nightVisible
  }, [night, materials])

  // The pontoon lamps and the lit hall, offered to the water's night
  // reflections like the jetty's and the bridge's lamps.
  useEffect(() => {
    registerReflectors('water-metro', WM_REFLECTORS)
    return () => releaseReflectors('water-metro')
  }, [])

  useEffect(() => {
    const geometries = [built.terminal, built.glow, built.ferry, built.windows, built.glass, built.signs, built.night]
    return () => {
      for (const g of geometries) g.dispose()
    }
  }, [built])

  useEffect(() => {
    return () => {
      for (const m of Object.values(materials)) m.dispose()
    }
  }, [materials])

  const fleetParts = useMemo<FerryFleetPart[]>(
    () => [
      // The cabin furniture is near-only: see FerryFleet's DETAIL_NEAR.
      { geometry: built.ferry, material: materials.solid, receiveShadow: true, detailFrom: built.ferryDetail },
      { geometry: built.glass, material: materials.glass },
      { geometry: built.windows, material: materials.windows },
    ],
    [built, materials],
  )

  return (
    <group name="kochi-water-metro">
      <mesh geometry={built.terminal} material={materials.solid} receiveShadow />
      <mesh geometry={built.glow} material={materials.glow} />
      <mesh geometry={built.signs} material={materials.sign} />
      {/* Additive, night-only: lit glazing, LED lines, roof outline, board frames, lamp pools. */}
      <mesh
        ref={nightMeshRef}
        geometry={built.night}
        material={materials.night}
        visible={waterMetroNightLevels(night).nightVisible}
        renderOrder={2}
      />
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
          size={waterMetroNightLevels(night).lampSize}
          opacity={waterMetroNightLevels(night).lampOpacity}
        />
      </points>
      {/* Every ferry, moored and under way: one instanced draw per ferry part. */}
      <FerryFleet parts={fleetParts} waterHeightAt={waterHeightAt} />
    </group>
  )
}
