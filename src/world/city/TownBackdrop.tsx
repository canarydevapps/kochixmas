/**
 * The town edge behind Tree Side's west fence: plain backdrop buildings, seen
 * from the festival, never entered. One mesh, one material, one draw call; no
 * shadows cast, no lights, no per-frame work. Plan in `backdropTownPlan.ts`,
 * buffers in `backdropTownGeometry.ts`, collision in `festivalSolids`.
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
