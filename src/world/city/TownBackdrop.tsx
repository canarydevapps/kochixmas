/**
 * The Kochi skyline round the festival: the town on the strips outside the
 * fences and the Marine Drive city across the backwater. Seen, never entered.
 * Two meshes (near land, far city) under one material: two draw calls; no
 * shadows, no lights, no per-frame work. Mounted with the world's first batch,
 * so its one program is compiled by the shader warm-up with everything else.
 * Plan in `backdropTownPlan.ts`, buffers and material in
 * `backdropTownGeometry.ts`, collision in `festivalSolids`.
 */
import { memo, useEffect, useMemo } from 'react'
import { createBackdropTown } from './backdropTownGeometry'

type BackdropTownProps = {
  /** 0 = day, 1 = night: how many rooms are lit. A uniform write, no rebuild. */
  night: number
}

function BackdropTown({ night }: BackdropTownProps) {
  const town = useMemo(() => createBackdropTown(), [])
  useEffect(() => () => town.dispose(), [town])
  useEffect(() => {
    town.setNight(night)
  }, [town, night])

  return (
    <>
      {town.meshes.map((m, i) => (
        <mesh key={i} geometry={m.geometry} material={m.material} />
      ))}
    </>
  )
}

export default memo(BackdropTown)
