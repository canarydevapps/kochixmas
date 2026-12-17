/**
 * Every surveyed footprint in range, extruded into washed walls under tiled
 * hips and parapeted decks, with lit rooms behind the windows.
 *
 * The whole city is ONE mesh and ONE material: a merged triangle soup shaded
 * by a vertex-colour attribute so each building can have its own wash without
 * its own material, and a patched MeshStandardMaterial that draws windows,
 * frames, floor lines, roof tile and the spill of street lighting in the
 * fragment stage. Geometry lives in `buildingGeometry.ts`, the shader in
 * `facade.ts`; this file only binds them to the scene.
 */
import { useEffect, useMemo } from 'react'
import { BufferAttribute, BufferGeometry } from 'three'
import { buildCity } from './buildingGeometry'
import { createFacadeMaterial } from './facade'
import type { Center } from './layoutData'

type BuildingsProps = {
  /** 0 = day, 1 = night. Drives which rooms are lit; never read from a clock. */
  night: number
  radius: number
  center: Center
}

export default function Buildings({ night, radius, center }: BuildingsProps) {
  const [centerX, centerZ] = center

  const geometry = useMemo(() => {
    const city = buildCity([centerX, centerZ], radius)
    if (!city) return null

    const shell = new BufferGeometry()
    shell.setAttribute('position', new BufferAttribute(city.positions, 3))
    shell.setAttribute('normal', new BufferAttribute(city.normals, 3))
    shell.setAttribute('color', new BufferAttribute(city.colors, 3))
    shell.setAttribute('aFacade', new BufferAttribute(city.facade, 4))
    shell.setIndex(new BufferAttribute(city.indices, 1))
    shell.computeBoundingSphere()
    return shell
  }, [radius, centerX, centerZ])

  // Changing the radius throws the old buffers away; three will not free the
  // GPU side of them on its own.
  useEffect(() => () => geometry?.dispose(), [geometry])

  const facade = useMemo(() => createFacadeMaterial(), [])
  useEffect(() => () => facade.material.dispose(), [facade])

  // Rooms come on as the evening does. Writing the uniform rather than
  // rebuilding the material keeps the compiled program alive across the whole
  // clock — a recompile mid-countdown is a visible hitch on mobile.
  useEffect(() => {
    facade.setNight(night)
  }, [facade, night])

  if (!geometry) return null

  return <mesh geometry={geometry} material={facade.material} castShadow receiveShadow />
}
