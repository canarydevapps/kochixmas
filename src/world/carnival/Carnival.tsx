/**
 * The carnival, drawn: the fairground (fence, bunting, arch, track, station,
 * arena, lamps) as one mesh, the carousel's turning part as one, and the
 * animals, the train and the bumper cars as one instanced mesh each.
 *
 * DRAW CALLS: five (`CARNIVAL_DRAW_CALLS`), plus the static mesh and the rotor
 * in the shadow pass. Riders are drawn through the people crowd. Night is the
 * material's `uNight` uniform only: no light is added, nothing recompiles.
 *
 * Per frame: the rotor's angle, twelve animal matrices, four train matrices,
 * ten car matrices and two uniforms. The instanced meshes move about the whole
 * zone, so they are never frustum-culled on their geometry's own bounds.
 *
 * World frame: mount at the scene root.
 */

import { useFrame } from '@react-three/fiber'
import { memo, useEffect, useMemo } from 'react'
import {
  CanvasTexture,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedMesh,
  Mesh,
  Object3D,
  SRGBColorSpace,
} from 'three'

import { serverNow } from '../../net/serverClock'
import { CAR_COUNT, DRIVER_NPC } from './bumper'
import { ANIMAL_COUNT, CAROUSEL_SEAT_TABLE, SADDLE_Y, animalBob, animalKind, carouselAngle, pieceYaw } from './carousel'
import {
  ANIMAL_PAINTS,
  ARCH_PX,
  ARCH_TEXT,
  ARCH_TEXT_ML,
  ATLAS_H,
  ATLAS_W,
  BUMPER_PX,
  CARRIAGE_PAINTS,
  CAROUSEL_PX,
  CAR_PAINTS,
  ELEPHANT_CLOTHS,
  EXPRESS_PX,
  KIND_CARRIAGE,
  KIND_ELEPHANT,
  KIND_HORSE,
  KIND_LOCO,
  KIND_NPC_DRIVER,
  KIND_PLAYER_CAR,
  buildAnimals,
  buildCar,
  buildRotor,
  buildStatic,
  buildTrain,
  type PxBox,
} from './geometry'
import { createCarnivalMaterial, createCarnivalUniforms } from './material'
import { bumperCut } from './nav'
import { carnivalSteppedWithin, frameCarnival, sim } from './runtime'
import { ARENA, CAROUSEL } from './site'
import { CARRIAGES, carPose, locoS } from './train'
import { CARNIVAL_CENTRE } from './zone'

/** Malayalam-capable fonts, best shaper first (the same stack as src/lib/malayalamText.ts). */
export const MALAYALAM_STACK = `'Nirmala UI', 'Kartika', 'Noto Sans Malayalam', 'Manjari', 'Malayalam Sangam MN', 'Segoe UI', sans-serif`
const DISPLAY_STACK = `"Arial Black", "Segoe UI Black", Impact, sans-serif`

/** Fits `text` (ONE string, ONE draw call per pass: the shaper sees the whole run) into a box. */
function fitText(g: CanvasRenderingContext2D, text: string, weight: number, stack: string, box: PxBox, cy: number, maxPx: number, fill: string, stroke: string): void {
  let px = maxPx
  g.font = `${weight} ${px}px ${stack}`
  const w = g.measureText(text).width
  if (w > box.w * 0.9) {
    px = Math.floor((px * box.w * 0.9) / w)
    g.font = `${weight} ${px}px ${stack}`
  }
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.lineJoin = 'round'
  g.lineWidth = Math.max(4, px * 0.1)
  g.strokeStyle = stroke
  g.strokeText(text, box.x + box.w / 2, cy)
  g.fillStyle = fill
  g.fillText(text, box.x + box.w / 2, cy)
}

function panel(g: CanvasRenderingContext2D, box: PxBox, bg: string, edge: string): void {
  g.fillStyle = bg
  g.fillRect(box.x, box.y, box.w, box.h)
  g.strokeStyle = edge
  g.lineWidth = 8
  g.strokeRect(box.x + 6, box.y + 6, box.w - 12, box.h - 12)
}

/** The sign atlas: a white corner for everything untextured, and the four boards. */
function paintAtlas(): CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = ATLAS_W
  canvas.height = ATLAS_H
  const g = canvas.getContext('2d')
  if (g === null) return null
  g.fillStyle = '#ffffff'
  g.fillRect(0, 0, ATLAS_W, ATLAS_H)
  // The arch: CARNIVAL over കാർണിവൽ.
  panel(g, ARCH_PX, '#5a0f1c', '#ffc93a')
  fitText(g, ARCH_TEXT, 900, DISPLAY_STACK, ARCH_PX, ARCH_PX.y + ARCH_PX.h * 0.33, 150, '#ffd23a', '#c2185b')
  fitText(g, ARCH_TEXT_ML, 700, MALAYALAM_STACK, ARCH_PX, ARCH_PX.y + ARCH_PX.h * 0.75, 104, '#ffffff', '#1f5fd0')
  panel(g, BUMPER_PX, '#1d2340', '#ffc93a')
  fitText(g, 'BUMPER CARS', 900, DISPLAY_STACK, BUMPER_PX, BUMPER_PX.y + BUMPER_PX.h / 2 + 2, 60, '#ffe14a', '#d0263a')
  panel(g, CAROUSEL_PX, '#7a1630', '#ffd23a')
  fitText(g, 'CAROUSEL', 900, DISPLAY_STACK, CAROUSEL_PX, CAROUSEL_PX.y + CAROUSEL_PX.h / 2 + 2, 60, '#fff1c4', '#3b1450')
  panel(g, EXPRESS_PX, '#1d2340', '#4ad0ff')
  fitText(g, 'CARNIVAL EXPRESS', 900, DISPLAY_STACK, EXPRESS_PX, EXPRESS_PX.y + EXPRESS_PX.h / 2 + 2, 62, '#ffffff', '#2f6fdc')
  // The white corner last, so no board's edge bleeds into it.
  g.fillStyle = '#ffffff'
  g.fillRect(0, 0, 16, 16)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

function instanced(geometry: ReturnType<ReturnType<typeof buildCar>['build']>, material: import('three').Material, count: number, name: string): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, count)
  mesh.name = name
  mesh.instanceMatrix.setUsage(DynamicDrawUsage)
  // These move all over the zone: their geometry's own bounds would cull them wrongly.
  mesh.frustumCulled = false
  mesh.castShadow = false
  const kind = new InstancedBufferAttribute(new Float32Array(count), 1)
  kind.setUsage(DynamicDrawUsage)
  geometry.setAttribute('iKind', kind)
  geometry.setAttribute('iPaint', new InstancedBufferAttribute(new Float32Array(count * 3).fill(1), 3))
  return mesh
}

function Carnival({ night }: { night: number }) {
  const atlas = useMemo(() => paintAtlas(), [])
  const uniforms = useMemo(() => createCarnivalUniforms(), [])
  const materials = useMemo(
    () => ({
      solid: createCarnivalMaterial(atlas, uniforms, { instanced: false }),
      instanced: createCarnivalMaterial(atlas, uniforms, { instanced: true }),
    }),
    [atlas, uniforms],
  )
  const meshes = useMemo(() => {
    const fixed = new Mesh(buildStatic().build(), materials.solid)
    fixed.name = 'carnival:ground'
    fixed.castShadow = true
    fixed.receiveShadow = true
    const rotor = new Mesh(buildRotor().build(), materials.solid)
    rotor.name = 'carnival:carousel'
    rotor.castShadow = true
    rotor.receiveShadow = true
    rotor.position.set(CAROUSEL.cx, 0, CAROUSEL.cz)
    const animals = instanced(buildAnimals().build(), materials.instanced, ANIMAL_COUNT, 'carnival:animals')
    const train = instanced(buildTrain().build(), materials.instanced, CARRIAGES + 1, 'carnival:train')
    const cars = instanced(buildCar().build(), materials.instanced, CAR_COUNT, 'carnival:cars')
    // Fixed per-instance kinds and colours.
    const setKind = (m: InstancedMesh, i: number, k: number) => {
      ;(m.geometry.getAttribute('iKind') as InstancedBufferAttribute).setX(i, k)
    }
    const setPaint = (m: InstancedMesh, i: number, c: { r: number; g: number; b: number }) => {
      ;(m.geometry.getAttribute('iPaint') as InstancedBufferAttribute).setXYZ(i, c.r, c.g, c.b)
    }
    let elephant = 0
    for (let i = 0; i < ANIMAL_COUNT; i += 1) {
      const isEl = animalKind(i) === 'elephant'
      setKind(animals, i, isEl ? KIND_ELEPHANT : KIND_HORSE)
      setPaint(animals, i, isEl ? ELEPHANT_CLOTHS[elephant++ % ELEPHANT_CLOTHS.length] : ANIMAL_PAINTS[i % ANIMAL_PAINTS.length])
    }
    setKind(train, 0, KIND_LOCO)
    for (let k = 1; k <= CARRIAGES; k += 1) {
      setKind(train, k, KIND_CARRIAGE)
      setPaint(train, k, CARRIAGE_PAINTS[(k - 1) % CARRIAGE_PAINTS.length])
    }
    for (let c = 0; c < CAR_COUNT; c += 1) {
      setKind(cars, c, KIND_NPC_DRIVER)
      setPaint(cars, c, CAR_PAINTS[c % CAR_PAINTS.length])
    }
    return { fixed, rotor, animals, train, cars }
  }, [materials])

  useEffect(() => {
    uniforms.uNight.value = night
  }, [night, uniforms])

  useEffect(() => {
    const o = new Object3D()
    const kinds = new Int8Array(CAR_COUNT).fill(-1)
    const pose = { x: 0, z: 0, heading: 0 }
    const apply = (now: number) => {
      const angle = carouselAngle(now)
      meshes.rotor.rotation.y = angle
      const c = Math.cos(angle)
      const s = Math.sin(angle)
      for (let i = 0; i < ANIMAL_COUNT; i += 1) {
        const seat = CAROUSEL_SEAT_TABLE[i]
        const lx = Math.cos(seat.phi) * seat.r
        const lz = Math.sin(seat.phi) * seat.r
        o.position.set(CAROUSEL.cx + lx * c + lz * s, SADDLE_Y + animalBob(i, angle), CAROUSEL.cz - lx * s + lz * c)
        o.rotation.set(0, angle + pieceYaw(seat.phi), 0)
        o.updateMatrix()
        meshes.animals.setMatrixAt(i, o.matrix)
      }
      meshes.animals.instanceMatrix.needsUpdate = true
      const sLoco = locoS(now)
      for (let k = 0; k <= CARRIAGES; k += 1) {
        carPose(k, sLoco, pose)
        o.position.set(pose.x, 0, pose.z)
        o.rotation.set(0, pose.heading + Math.PI, 0)
        o.updateMatrix()
        meshes.train.setMatrixAt(k, o.matrix)
      }
      meshes.train.instanceMatrix.needsUpdate = true
      const kindAttr = meshes.cars.geometry.getAttribute('iKind') as InstancedBufferAttribute
      for (let i = 0; i < CAR_COUNT; i += 1) {
        o.position.set(ARENA.cx + sim.x[i], ARENA.floorY, ARENA.cz + sim.z[i])
        o.rotation.set(0, sim.h[i] + Math.PI, 0)
        o.updateMatrix()
        meshes.cars.setMatrixAt(i, o.matrix)
        const k = sim.driver[i] === DRIVER_NPC ? KIND_NPC_DRIVER : KIND_PLAYER_CAR
        if (k !== kinds[i]) {
          kinds[i] = k
          kindAttr.setX(i, k)
          kindAttr.needsUpdate = true
        }
      }
      meshes.cars.instanceMatrix.needsUpdate = true
    }
    applyRef.fn = apply
    return () => {
      applyRef.fn = null
    }
  }, [meshes])

  useFrame((state) => {
    uniforms.uTime.value = state.clock.elapsedTime
    const now = serverNow()
    const perf = performance.now()
    // Nobody stepped the cars this frame (no player yet, the map): step them here.
    if (!carnivalSteppedWithin(perf, 30)) frameCarnival(now, perf)
    applyRef.fn?.(now)
    bumperCut(uniforms.uCut.value)
  })

  useEffect(
    () => () => {
      for (const m of Object.values(meshes)) m.geometry.dispose()
      materials.solid.dispose()
      materials.instanced.dispose()
      atlas?.dispose()
      meshes.animals.dispose()
      meshes.train.dispose()
      meshes.cars.dispose()
    },
    [meshes, materials, atlas],
  )

  return (
    <group name="carnival" position={[CARNIVAL_CENTRE[0], 0, CARNIVAL_CENTRE[1]]}>
      <primitive object={meshes.fixed} />
      <primitive object={meshes.rotor} />
      <primitive object={meshes.animals} />
      <primitive object={meshes.train} />
      <primitive object={meshes.cars} />
    </group>
  )
}

const applyRef: { fn: ((now: number) => void) | null } = { fn: null }

export default memo(Carnival)
