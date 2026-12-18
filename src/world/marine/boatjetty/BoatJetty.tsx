/**
 * The boat jetty at the bridge foot — gate, ticket hut, ramp, landing platform
 * and three launches lying on their lines, one of them lit and boardable.
 *
 * ---------------------------------------------------------------------------
 * THIS FILE HOLDS NO COORDINATES. Every placement comes through `build.ts`
 * from `boatJettySite.ts`, which navigation reads as well, so what you walk on
 * and what you see are the same numbers.
 *
 * ---------------------------------------------------------------------------
 * DRAW-CALL BUDGET: 7, and the only per-frame work is three numbers.
 *
 *   1. structure   decks, plinth, piles, railings, gateway, hut, awning,
 *                  queue rail, benches, bollards, fenders, life rings, lamp
 *                  posts and mooring lines, merged into one vertex-coloured
 *                  mesh.
 *   2. glow        the surfaces a bulb actually falls on — globes, kerb
 *                  strips, the sign backing, the hut window, the awning liner
 *                  — as a second mesh with a high emissive and tone mapping
 *                  off.
 *   3. lamps       one additive Points system for the bulbs themselves.
 *   4. signs       the bilingual boards, two quads on one canvas texture.
 *                  A vertex-coloured board cannot carry two scripts.
 *   5/6. ferry     the lit launch's hull and her bulb string: her own group,
 *                  because she heaves and rolls and the static mesh does not.
 *   7. dark pair   the two unlit launches, baked at their world positions into
 *                  one geometry that heaves on a single phase.
 *
 * NO three.js LIGHTS, the same rule every other marine module keeps. A light
 * here would cost every lit surface in the scene a slot and recompile the
 * scene's shaders the first frame it appeared.
 *
 * ---------------------------------------------------------------------------
 * THE BOB IS CAPPED, AND THAT IS A NAVIGATION DECISION.
 *
 * `MOORED_HEAVE` is half a `MAX_STEP`. The ferry's sole is a STATIC walking
 * surface in `BOAT_JETTY_ZONES` — it has to be, because `playerNav` reads a
 * height and `avatar/physics/gravity` falls to it, and neither can be handed a
 * floor that moves. So the drawn hull and the walked surface disagree by
 * whatever the heave is, and half a step is the largest disagreement that is
 * still "a kerb you would not notice". Her GUARD RAIL is drawn in the static
 * mesh for the same reason: it is a published solid, and a solid drawn on a
 * moving transform is a solid in the wrong place.
 */

import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  DoubleSide,
  SRGBColorSpace,
  type BufferGeometry,
  type Group,
  type Mesh,
  type MeshStandardMaterial,
  type Points,
  type PointsMaterial,
  type Texture,
} from 'three'
import { publishBerths, releaseBerths } from '../boats/berth'
import { registerReflectors, releaseReflectors } from '../water/datum'
import type { Reflector } from '../water/reflections'
import { merge, triangleCount } from '../jetty/jettyGeometry'
import { boatJettyFleetBerths } from './fleetBerths'
import {
  SIGN_BOARDS,
  SIGN_LINES,
  boatJettyLampPoints,
  boatJettyParts,
  ferryParts,
  ferryPlacement,
  mooredPairParts,
} from './build'
import {
  BOAT_JETTY_YAW,
  MOORED_HEAVE,
  MOORED_ROLL,
  fromBoatJettyFrame,
} from './boatJettySite'

export type BoatJettyProps = {
  /** 0 day, 1 night. Required. This component never reads a clock. */
  night: number
}

/* ------------------------------------------------------------ the sign --- */

/**
 * The painted board, as a canvas.
 *
 * Only plain lettering, the same rule `shops/signAtlas.ts` keeps: a place name
 * on an enamel-on-ply board and nothing more. Malayalam first in the font
 * stack and first on the board, which is how Kochi's own jetty boards are
 * painted; a device without the script falls back to Latin and the English
 * line still carries the name.
 */
let signSprite: Texture | null = null
function signTexture(): Texture | null {
  if (signSprite) return signSprite
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#123f4a'
  ctx.fillRect(0, 0, 512, 128)
  ctx.strokeStyle = '#ffe9bb'
  ctx.globalAlpha = 0.5
  ctx.lineWidth = 4
  ctx.strokeRect(8, 8, 496, 112)
  ctx.globalAlpha = 1
  ctx.fillStyle = '#ffeec6'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font =
    '700 46px "Noto Sans Malayalam", "Manjari", "Nirmala UI", "Segoe UI", sans-serif'
  ctx.fillText(SIGN_LINES[0], 256, 42, 460)
  ctx.font = '700 38px "Segoe UI", "Noto Sans", sans-serif'
  ctx.fillText(SIGN_LINES[1], 256, 92, 460)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  signSprite = texture
  return signSprite
}

/* ----------------------------------------------------------- the lamps --- */

let lampSprite: Texture | null = null
function lampTexture(): Texture | null {
  if (lampSprite) return lampSprite
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  gradient.addColorStop(0, 'rgba(255,255,255,1)')
  gradient.addColorStop(0.3, 'rgba(255,241,206,0.92)')
  gradient.addColorStop(0.62, 'rgba(255,201,124,0.3)')
  gradient.addColorStop(1, 'rgba(255,172,82,0)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 64, 64)
  lampSprite = new CanvasTexture(canvas)
  return lampSprite
}

/* --------------------------------------------------------- the component */

export default function BoatJetty({ night }: BoatJettyProps) {
  const structureRef = useRef<Mesh>(null)
  const glowRef = useRef<Mesh>(null)
  const lampsRef = useRef<Points>(null)
  const ferryRef = useRef<Group>(null)
  const pairRef = useRef<Group>(null)
  const sprite = useMemo(() => lampTexture(), [])
  const board = useMemo(() => signTexture(), [])

  const built = useMemo(() => {
    const statics = boatJettyParts()
    const ferry = ferryParts()
    const pair = mooredPairParts()

    const lamps = boatJettyLampPoints()
    const positions: number[] = []
    const tints: number[] = []
    const warm = new Color('#ffdc9a')
    const cool = new Color('#ffeed0')
    for (const lamp of lamps) {
      positions.push(lamp.x, lamp.y, lamp.z)
      const colour = lamp.warm ? warm : cool
      tints.push(colour.r, colour.g, colour.b)
    }

    /*
     * A subsample offered to the water. The pool holds twenty-four reflectors
     * for the whole shore and the promenade's seventy globes, the bridge arch,
     * the pier and the fleet all want slots, so this takes every fourth lamp.
     * Every fourth still reads as a lit landing standing in the water, which is
     * all a reflection has to say.
     */
    const reflectors: Reflector[] = []
    for (let i = 0; i < lamps.length; i += 4) {
      const lamp = lamps[i]
      reflectors.push({ x: lamp.x, y: lamp.y, z: lamp.z, color: '#ffdc9a', intensity: 0.85 })
    }

    return {
      structureGeometry: merge(statics.structure),
      glowGeometry: merge(statics.glow),
      ferryGeometry: merge(ferry.structure),
      ferryGlowGeometry: merge(ferry.glow),
      pairGeometry: merge(pair.structure),
      positions: new Float32Array(positions),
      colors: new Float32Array(tints),
      reflectors,
      ferryAt: ferryPlacement(),
    }
  }, [])

  useEffect(() => {
    registerReflectors('boat-jetty', built.reflectors)
    return () => releaseReflectors('boat-jetty')
  }, [built])

  /*
   * Hand the fleet whatever is free here. Today that is nothing — every face
   * has one of this module's own moored boats on it — and `fleetBerths.ts`
   * explains why publishing one anyway would steer a tour launch into a hull.
   * The call is made regardless, under this structure's own key, because
   * publishing an EMPTY list is how the registry is told "nothing here", and
   * because the day a mooring is freed the wiring must already exist.
   */
  useEffect(() => {
    publishBerths('boat-jetty', boatJettyFleetBerths())
    return () => releaseBerths('boat-jetty')
  }, [])

  useEffect(() => {
    const geometries: BufferGeometry[] = [
      built.structureGeometry,
      built.glowGeometry,
      built.ferryGeometry,
      built.ferryGlowGeometry,
      built.pairGeometry,
    ]
    return () => {
      for (const geometry of geometries) geometry.dispose()
    }
  }, [built])

  useEffect(() => {
    if (triangleCount(built.structureGeometry) < 1) {
      console.error('[BoatJetty] the landing merged to nothing. Check jettyGeometry.merge().')
    }
  }, [built])

  useEffect(() => {
    const structure = structureRef.current?.material as MeshStandardMaterial | undefined
    if (structure) structure.emissiveIntensity = 0.1 + 0.34 * night
    const glow = glowRef.current?.material as MeshStandardMaterial | undefined
    if (glow) glow.emissiveIntensity = 0.5 + 1.5 * night
    const lampMaterial = lampsRef.current?.material as PointsMaterial | undefined
    if (lampMaterial) {
      lampMaterial.opacity = 0.14 + 0.86 * night
      lampMaterial.size = 0.42 + 0.4 * night
    }
  }, [night])

  /*
   * THE BOB. Three sine evaluations a frame and two transform writes, and
   * nothing allocates. Amplitudes come from the site module because they are a
   * navigation constraint, not a styling choice — see the file header.
   *
   * The two hulls of the dark pair share a group, so they share a phase; the
   * ferry is a quarter period behind them, which is enough that the three do
   * not pump in unison and reveal that two of them are one mesh.
   */
  useFrame((state) => {
    const t = state.clock.elapsedTime
    const ferry = ferryRef.current
    if (ferry) {
      ferry.position.y = built.ferryAt.y + Math.sin(t * 0.62) * MOORED_HEAVE
      ferry.rotation.z = Math.sin(t * 0.47 + 1.1) * MOORED_ROLL
    }
    const pair = pairRef.current
    if (pair) pair.position.y = Math.sin(t * 0.62 + Math.PI / 2) * MOORED_HEAVE
  })

  return (
    <group name="canary-bridge-foot-jetty">
      <mesh ref={structureRef} geometry={built.structureGeometry} receiveShadow>
        <meshStandardMaterial
          vertexColors
          roughness={0.86}
          metalness={0.02}
          emissive="#54401f"
          emissiveIntensity={0.1 + 0.34 * night}
        />
      </mesh>

      {/*
        The lit surfaces, as their own mesh. One extra draw call buys an
        emissive that can be pushed to 2.0 without turning the timber into a
        glowing block.
      */}
      <mesh ref={glowRef} geometry={built.glowGeometry}>
        <meshStandardMaterial
          vertexColors
          toneMapped={false}
          roughness={0.5}
          emissive="#ffc879"
          emissiveIntensity={0.5 + 1.5 * night}
        />
      </mesh>

      <points ref={lampsRef} frustumCulled={false}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[built.positions, 3]} />
          <bufferAttribute attach="attributes-color" args={[built.colors, 3]} />
        </bufferGeometry>
        <pointsMaterial
          vertexColors
          transparent
          depthWrite={false}
          sizeAttenuation
          blending={AdditiveBlending}
          toneMapped={false}
          map={sprite ?? null}
          size={0.42 + 0.4 * night}
          opacity={0.14 + 0.86 * night}
        />
      </points>

      {/*
        The boards. Two quads, one material, one texture — and `DoubleSide` so
        the pair reads from the promenade and from the water without a third.
        They are NOT lit by the glow material: a sign that glows at noon looks
        like a screen, so this one is emissive only after dark.
      */}
      {SIGN_BOARDS.map((sign, i) => {
        const at = fromBoatJettyFrame(sign.a, sign.b)
        return (
          <mesh
            key={i}
            position={[at[0], sign.y, at[1]]}
            rotation={[0, BOAT_JETTY_YAW + (sign.facing > 0 ? Math.PI / 2 : -Math.PI / 2), 0]}
          >
            <planeGeometry args={[sign.width, sign.height]} />
            <meshStandardMaterial
              map={board ?? null}
              side={DoubleSide}
              transparent={false}
              roughness={0.7}
              toneMapped={false}
              emissive="#ffe9bb"
              emissiveIntensity={0.08 + 0.5 * night}
              emissiveMap={board ?? null}
            />
          </mesh>
        )
      })}

      {/* The lit launch, on her own transform because she moves. */}
      <group
        ref={ferryRef}
        position={[built.ferryAt.x, built.ferryAt.y, built.ferryAt.z]}
        rotation={[0, built.ferryAt.yaw, 0]}
      >
        <mesh geometry={built.ferryGeometry}>
          <meshStandardMaterial
            vertexColors
            roughness={0.72}
            metalness={0.03}
            emissive="#54401f"
            emissiveIntensity={0.1 + 0.3 * night}
          />
        </mesh>
        <mesh geometry={built.ferryGlowGeometry}>
          <meshStandardMaterial
            vertexColors
            toneMapped={false}
            roughness={0.5}
            emissive="#ffc879"
            emissiveIntensity={0.6 + 1.7 * night}
          />
        </mesh>
      </group>

      {/* The two dark launches, baked at their world positions. */}
      <group ref={pairRef}>
        <mesh geometry={built.pairGeometry}>
          <meshStandardMaterial
            vertexColors
            roughness={0.78}
            metalness={0.03}
            emissive="#3a2d16"
            emissiveIntensity={0.08 + 0.22 * night}
          />
        </mesh>
      </group>
    </group>
  )
}
