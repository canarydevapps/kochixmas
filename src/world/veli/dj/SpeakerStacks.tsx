import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { InstancedBufferAttribute, type InstancedMesh, Matrix4, Sphere, Vector3 } from 'three'
import type { BeatClock } from './beat'
import {
  applyDrive,
  buildConeGeometry,
  buildRingGeometry,
  buildSpeakerBodyGeometry,
  buildStripGeometry,
  CONE_COUNT,
  CONE_SLOTS,
  coneBaseMatrices,
  createSpeakerMaterials,
  pumpMatrix,
  RING_COUNT,
  ringInstanceData,
  ringMatrices,
  SPEAKER_TOWER,
  speakerDrive,
} from './speakerTowers'

/**
 * The two giant speaker towers flanking the big stage's LED wall, and their
 * wave effects (speakerTowers.ts). Mounted inside `VeliDj`'s placed group, in
 * rig-local metres, on the stage's shared beat clock (the world clock, so
 * every visitor sees the same kick).
 *
 * FOUR draw calls: body, cones (instanced), LED strips, rings (instanced).
 * Every mesh is mounted and visible from the first frame so the shader
 * warm-up compiles all four programs with the world; motion is instance
 * matrices and uniforms only.
 */
export default function SpeakerStacks({
  clock,
  night,
  phase,
}: {
  clock: BeatClock
  night: number
  phase: number
}) {
  const cones = useRef<InstancedMesh>(null)
  const rings = useRef<InstancedMesh>(null)

  const body = useMemo(() => buildSpeakerBodyGeometry(), [])
  const strips = useMemo(() => buildStripGeometry(), [])
  const coneGeometry = useMemo(() => buildConeGeometry(), [])
  const ringGeometry = useMemo(() => {
    const g = buildRingGeometry()
    g.setAttribute('aRing', new InstancedBufferAttribute(ringInstanceData(), 4))
    // The rings grow out to ~9 m and travel ~7 m forward in the shader.
    g.boundingSphere = new Sphere(new Vector3(SPEAKER_TOWER.forward + 4, 10, 0), SPEAKER_TOWER.lateral + 16)
    return g
  }, [])
  const materials = useMemo(() => createSpeakerMaterials(), [])
  const bases = useMemo(() => coneBaseMatrices(), [])
  const scratch = useMemo(() => ({ m: new Matrix4(), drive: speakerDrive({
    punch: 0, energy: 0, drop: false, build: false, section: 'free', beatPhase: 0, dropImpact: 0,
  }, 0) }), [])

  useEffect(() => {
    const mesh = rings.current
    if (!mesh) return
    ringMatrices().forEach((m, i) => mesh.setMatrixAt(i, m))
    mesh.instanceMatrix.needsUpdate = true
  }, [])

  useEffect(() => {
    const mesh = cones.current
    if (!mesh) return
    bases.forEach((m, i) => mesh.setMatrixAt(i, m))
    mesh.instanceMatrix.needsUpdate = true
  }, [bases])

  useEffect(
    () => () => {
      body.dispose()
      strips.dispose()
      coneGeometry.dispose()
      ringGeometry.dispose()
      materials.dispose()
    },
    [body, strips, coneGeometry, ringGeometry, materials],
  )

  useFrame((state) => {
    const beat = clock.advance(state.clock.elapsedTime, phase)
    const drive = speakerDrive(beat, night, scratch.drive)
    applyDrive(materials, drive)
    const mesh = cones.current
    if (mesh) {
      for (let i = 0; i < CONE_COUNT; i++) {
        const excursion = CONE_SLOTS[i].kind === 'sub' ? drive.sub : drive.mid
        mesh.setMatrixAt(i, pumpMatrix(bases[i], excursion, scratch.m))
      }
      mesh.instanceMatrix.needsUpdate = true
    }
  })

  return (
    <group>
      <mesh geometry={body} material={materials.body} castShadow receiveShadow />
      <instancedMesh ref={cones} args={[coneGeometry, materials.cone, CONE_COUNT]} frustumCulled={false} />
      <mesh geometry={strips} material={materials.strip} />
      <instancedMesh ref={rings} args={[ringGeometry, materials.ring, RING_COUNT]} frustumCulled={false} renderOrder={2} />
    </group>
  )
}
