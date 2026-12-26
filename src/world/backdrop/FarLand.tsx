/**
 * The far land round the festival: Ernakulam-side city ground, coconut groves,
 * forest, paddy fields, farm huts, spires and low hills, everywhere the sea is
 * not meant to be (`land.ts` says where). Seen from the festival, never
 * entered. Three draw calls, no lights, no shadows, no per-frame work: night
 * is a uniform write when it changes. Buffers in `geometry.ts`.
 */
import { memo, useEffect, useMemo } from 'react'
import { buildBackdrop } from './geometry'

type FarLandProps = {
  /** 0 = day, 1 = night: the land's tint and its house lights. */
  night: number
}

function FarLand({ night }: FarLandProps) {
  const land = useMemo(() => buildBackdrop(), [])
  useEffect(() => () => land.dispose(), [land])
  useEffect(() => {
    land.setNight(night)
  }, [land, night])

  return (
    <group name="far-land">
      <mesh geometry={land.ground} material={land.groundMaterial} castShadow={false} receiveShadow={false} />
      <mesh geometry={land.trees} material={land.treeMaterial} castShadow={false} receiveShadow={false} />
      {/* Always mounted (opacity 0 by day), so the warm-up compiles it with the world. */}
      <points geometry={land.lights} material={land.lightMaterial} />
    </group>
  )
}

export default memo(FarLand)
