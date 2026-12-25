/**
 * The canal railing and its fingerposts, in the scene. See `bankRailPlan.ts`
 * for where they go and why.
 *
 * DRAW CALLS: 2 (`BANK_RAIL_DRAW_CALLS`): the merged iron, the painted faces.
 * No lights, nothing per frame. The two materials are configured like ones
 * the scene already draws -- the iron like the promenade railing (vertex
 * colours, no map), the faces like the boat landing's board (map + emissive
 * map, double-sided, not tone-mapped) -- so they reuse compiled programs.
 *
 * World metres, no transform.
 */

import { useEffect, useMemo, useRef } from 'react'
import { CanvasTexture, DoubleSide, SRGBColorSpace, type Mesh, type MeshStandardMaterial } from 'three'

import { BRIDGE_NAV } from '../../navigation/festivalSolids'
import { planBankRail } from './bankRailPlan'
import { buildBankRailGeometry, buildSignFaceGeometry, paintSignAtlas, signCells } from './bankRailGeometry'

type BankRailProps = {
  /** 0 by day, 1 by night. */
  night: number
}

export default function BankRail({ night }: BankRailProps) {
  const built = useMemo(() => {
    const plan = planBankRail(BRIDGE_NAV)
    const iron = buildBankRailGeometry(plan)
    const faces = buildSignFaceGeometry(plan)
    const canvas = paintSignAtlas(signCells(plan))
    let atlas: CanvasTexture | null = null
    if (canvas) {
      atlas = new CanvasTexture(canvas)
      atlas.colorSpace = SRGBColorSpace
      atlas.anisotropy = 8
    }
    return { iron, faces, atlas }
  }, [])
  useEffect(
    () => () => {
      built.iron.dispose()
      built.faces.dispose()
      built.atlas?.dispose()
    },
    [built],
  )

  const ironRef = useRef<Mesh>(null)
  const faceRef = useRef<Mesh>(null)
  useEffect(() => {
    const iron = ironRef.current?.material as MeshStandardMaterial | undefined
    if (iron) iron.emissiveIntensity = 0.3 * night
    const face = faceRef.current?.material as MeshStandardMaterial | undefined
    if (face) face.emissiveIntensity = 0.08 + 0.5 * night
  }, [night])

  return (
    <group name="canal-bank-railing">
      <mesh ref={ironRef} geometry={built.iron} castShadow>
        <meshStandardMaterial
          vertexColors
          metalness={0.45}
          roughness={0.5}
          emissive="#ffb463"
          emissiveIntensity={0.3 * night}
        />
      </mesh>
      {built.atlas && (
        <mesh ref={faceRef} geometry={built.faces}>
          <meshStandardMaterial
            map={built.atlas}
            side={DoubleSide}
            transparent={false}
            roughness={0.7}
            toneMapped={false}
            emissive="#ffd98a"
            emissiveIntensity={0.08 + 0.5 * night}
            emissiveMap={built.atlas}
          />
        </mesh>
      )}
    </group>
  )
}
