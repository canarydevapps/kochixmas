/**
 * The group photo spots, in the world: a "KOCHI 2027" frame stand and a
 * "Stand here" floor marker at each spot in PHOTO_SPOTS.
 *
 * Mount once, inside the Canvas, with no transform: everything is built in
 * world metres from `sites.ts`. Four meshes for every spot together, nothing
 * per frame — the only update is a material tweak when `night` changes.
 */

import { useEffect, useMemo } from 'react'
import { Color, MeshBasicMaterial, MeshStandardMaterial } from 'three'

import { buildPhotoSpotGeometries } from './geometry'
import { PHOTO_SPOTS } from './sites'
import { createBoardTexture, createMarkerTexture } from './textures'

export type PhotoSpotsProps = {
  /** 0 by day, 1 at night. */
  night: number
}

const BULB_DAY = new Color('#e9dcbb')
const BULB_NIGHT = new Color('#ffcf6e').multiplyScalar(2.2)

type NightMaterials = {
  bulbs: MeshBasicMaterial
  board: MeshStandardMaterial
  marker: MeshStandardMaterial
}

function applyNight(materials: NightMaterials, night: number): void {
  const n = Math.min(1, Math.max(0, night))
  materials.bulbs.color.copy(BULB_DAY).lerp(BULB_NIGHT, n)
  materials.board.emissiveIntensity = 0.12 + 0.6 * n
  materials.marker.emissiveIntensity = 0.05 + 0.4 * n
}

export default function PhotoSpots({ night }: PhotoSpotsProps) {
  const geometries = useMemo(() => buildPhotoSpotGeometries(PHOTO_SPOTS), [])

  const materials = useMemo(() => {
    const board = createBoardTexture()
    const marker = createMarkerTexture()
    return {
      boardTexture: board,
      markerTexture: marker,
      wood: new MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.06 }),
      bulbs: new MeshBasicMaterial({ color: BULB_DAY.clone(), toneMapped: false }),
      board: new MeshStandardMaterial({
        map: board,
        emissiveMap: board,
        emissive: new Color('#ffffff'),
        emissiveIntensity: 0.12,
        roughness: 0.55,
        color: board === null ? new Color('#6e1420') : new Color('#ffffff'),
      }),
      marker: new MeshStandardMaterial({
        map: marker,
        emissiveMap: marker,
        emissive: new Color('#ffffff'),
        emissiveIntensity: 0.05,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        roughness: 0.9,
        visible: marker !== null,
      }),
    }
  }, [])

  // Lit for the night: the bulbs come on, the board and the paint glow a little
  // so they still read under the night grade.
  useEffect(() => applyNight(materials, night), [night, materials])

  useEffect(() => {
    return () => {
      geometries.wood.dispose()
      geometries.bulbs.dispose()
      geometries.board.dispose()
      geometries.marker.dispose()
    }
  }, [geometries])

  useEffect(() => {
    return () => {
      materials.wood.dispose()
      materials.bulbs.dispose()
      materials.board.dispose()
      materials.marker.dispose()
      materials.boardTexture?.dispose()
      materials.markerTexture?.dispose()
    }
  }, [materials])

  return (
    <group name="photo-spots">
      <mesh geometry={geometries.wood} material={materials.wood} castShadow receiveShadow />
      <mesh geometry={geometries.bulbs} material={materials.bulbs} />
      <mesh geometry={geometries.board} material={materials.board} />
      <mesh geometry={geometries.marker} material={materials.marker} renderOrder={1} receiveShadow />
    </group>
  )
}
