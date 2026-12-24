/**
 * The luxury motor yacht moored at the jetty head's show berth (`head-north`).
 *
 * TWO draw calls: the merged body and the merged glass. No lights, no shadow
 * casting, no per-frame allocation -- the bob reads the live water datum into
 * the group's own position and rotation. Mounted by `JettyPier`, so the game
 * and the aerial map (which both mount the pier) draw the same boat.
 */

import { useFrame } from '@react-three/fiber'
import { memo, useEffect, useMemo, useRef } from 'react'
import { MeshStandardMaterial, type Group } from 'three'
import { surfaceHeightAt, surfaceSlopeAt, waterDatum } from '../water/datum'
import { buildYachtGeometry } from './yachtGeometry'
import { YACHT_BOB, YACHT_CENTRE, YACHT_WATERLINE_Y, YACHT_YAW } from './yachtSite'

export type LuxuryYachtProps = {
  /** 0 by day, 1 at night. */
  night: number
  /** Turn the swell bob off (a still copy). Defaults to on. */
  bob?: boolean
}

/* Shared across mounts: the game and the map never draw two yachts' worth. */
let bodyMaterial: MeshStandardMaterial | null = null
let glassMaterial: MeshStandardMaterial | null = null

function materials(): { body: MeshStandardMaterial; glass: MeshStandardMaterial } {
  bodyMaterial ??= new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.3,
    metalness: 0.12,
    emissive: '#1c2533',
    emissiveIntensity: 0.05,
  })
  glassMaterial ??= new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.12,
    metalness: 0.35,
    emissive: '#ffc173',
    emissiveIntensity: 0,
  })
  return { body: bodyMaterial, glass: glassMaterial }
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

function LuxuryYacht({ night, bob = true }: LuxuryYachtProps) {
  const group = useRef<Group>(null)
  const built = useMemo(() => buildYachtGeometry(), [])
  const mats = useMemo(() => materials(), [])

  useEffect(
    () => () => {
      built.body.dispose()
      built.glass.dispose()
    },
    [built],
  )

  useEffect(() => {
    mats.body.emissiveIntensity = 0.05 + 0.3 * night
    // A few lit windows and deck strips after dark; plain tinted glass by day.
    mats.glass.emissiveIntensity = 1.1 * night
  }, [mats, night])

  useFrame(({ clock }) => {
    const g = group.current
    if (!g || !bob) return
    const t = clock.elapsedTime
    // Swell relative to still water, so an unpublished datum (level 0) can
    // never lift the hull 2.4 m out of the water.
    const swell = surfaceHeightAt(YACHT_CENTRE[0], YACHT_CENTRE[1], t) - waterDatum().level
    g.position.y = YACHT_WATERLINE_Y + clamp(swell * 0.7, -YACHT_BOB.heave, YACHT_BOB.heave)
    const slope = surfaceSlopeAt(YACHT_CENTRE[0], YACHT_CENTRE[1], t)
    // Euler order YXZ: yaw, then x = pitch about the athwartship axis (positive
    // dips the bow), then z = roll about the bow axis (positive lifts port).
    // The bow points world +x and port world -z, so pitch follows -dH/dx and
    // roll follows -dH/dz, damped hard: she is 22 m on two lines.
    g.rotation.x = clamp(-slope[0] * 0.3, -YACHT_BOB.pitch, YACHT_BOB.pitch)
    g.rotation.z = clamp(-slope[1] * 0.3, -YACHT_BOB.roll, YACHT_BOB.roll) + Math.sin(t * 0.55) * 0.004
  })

  return (
    <group
      ref={group}
      name="canary-luxury-yacht"
      position={[YACHT_CENTRE[0], YACHT_WATERLINE_Y, YACHT_CENTRE[1]]}
      rotation={[0, YACHT_YAW, 0, 'YXZ']}
    >
      <mesh geometry={built.body} material={mats.body} />
      <mesh geometry={built.glass} material={mats.glass} />
    </group>
  )
}

export default memo(LuxuryYacht)
