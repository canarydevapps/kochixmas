/**
 * The Flash Tower, drawn: the tower and platform, the night's light strips,
 * the name signs, the eight seats on their tracks, their restraints, the bay
 * lamps, and the tower's own visitors riding the empty seats.
 *
 * Draw calls: six (`site.FLASH_TOWER_DRAW_CALLS`), plus the riders through
 * the people crowd (one per figure type in use). Night is colour only: the
 * strips and signs rise past the night grade's bloom threshold; no light is
 * added and no program is recompiled when the evening comes.
 *
 * Per frame, only the seats move: eight instance matrices, eight restraint
 * matrices, eight lamp colours when they change, and a time uniform. The
 * seats are stepped by the player's nav (`nav.ts`) when there is one, so a
 * rider is drawn on their seat to the millimetre; `frameFlashTower` hands the
 * meshes each step through `setFlashApplier`.
 *
 * World frame: mount at the scene root.
 */

import { useFrame } from '@react-three/fiber'
import { memo, useEffect, useMemo, useRef } from 'react'
import {
  CanvasTexture,
  Color,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  SRGBColorSpace,
  type IUniform,
} from 'three'

import { serverNow } from '../../net/serverClock'
import { registerInteraction } from '../interact/registry'
import { loadPeople } from '../people/assets'
import { RemotePeople } from '../people/remotePeople'
import {
  ATLAS,
  BLOCK_BOLTS,
  BLOCK_PX,
  BOLT_SHAPE,
  DIGITS_PX,
  HINGE,
  NAME_BOLTS,
  NAME_PX,
  SIGN_FONT,
  blockLayout,
  nameLayout,
  type LetterCell,
  type PxBox,
  RESTRAINT_OPEN,
  buildGlowGeometry,
  buildLampGeometry,
  buildRestraintGeometry,
  buildSeatGeometry,
  buildSignGeometry,
  buildTowerGeometry,
  lampPosition,
  seatModelX,
} from './geometry'
import { createSeatPose, flashRemotePose } from './nav'
import { BAY_POINTS, BAY_REACH, FLASH_TOWER, MODEL_YAW, SEAT_COUNT, SIT_POINTS, seatBaseY } from './site'
import {
  boardSeat,
  flashSeats,
  flashSteppedWithin,
  frameFlashTower,
  local,
  seatFree,
  seatLabel,
  setFlashApplier,
} from './store'

/** Strip and sign brightness by day, and at full night (bloom). */
const GLOW_DAY = 0.85
const GLOW_NIGHT = 2.1
const SIGN_DAY = 0.2
// 1.7 until 2026-12-25: the arch glared up close ("blown out"); 1.2 keeps the letters crisp and still over bloom.
const SIGN_NIGHT = 1.2
/** The tower's own riders: how tall they are drawn. */
const NPC_HEIGHT = 1.68

const LAMP_FREE = new Color('#36e06a')
const LAMP_TAKEN = new Color('#ff3b2e')
const LAMP_RIDING = new Color('#ffb21a')

/** Paint the sign atlas: the one-line name, the two-line FLASH / TOWER, and the bay numbers. */
function paintAtlas(): CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = ATLAS
  canvas.height = ATLAS
  const g = canvas.getContext('2d')
  if (g === null) return null
  g.fillStyle = '#1c1712'
  g.fillRect(0, 0, ATLAS, ATLAS)
  // Each letter centred in its cell (geometry.ts lays them out), its outline
  // included, squeezed only if this font's glyph is bigger than the cell.
  const paintCells = (cells: readonly LetterCell[], font: number) => {
    const stroke = font * SIGN_FONT.strokeEm
    g.font = `900 ${font}px "Arial Black", "Segoe UI Black", Impact, sans-serif`
    g.textAlign = 'left'
    g.textBaseline = 'alphabetic'
    g.lineJoin = 'round'
    for (const c of cells) {
      const m = g.measureText(c.ch)
      const left = m.actualBoundingBoxLeft
      const right = m.actualBoundingBoxRight
      const sx = Math.min(1, c.w / (right + left + stroke))
      const sy = Math.min(1, c.h / (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent + stroke))
      g.save()
      g.translate(c.x + c.w / 2, c.y + c.h / 2)
      g.scale(sx, sy)
      const x = -(right - left) / 2
      const y = (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2
      g.lineWidth = stroke
      g.strokeStyle = '#ff6a00'
      g.strokeText(c.ch, x, y)
      g.fillStyle = '#ffd21f'
      g.fillText(c.ch, x, y)
      g.restore()
    }
  }
  // The lightning-bolt logo, filled into its box: orange edge, yellow face.
  const paintBolt = (box: PxBox) => {
    const edge = Math.max(4, box.w * 0.08)
    g.beginPath()
    BOLT_SHAPE.forEach(([u, v], k) => {
      const px = box.x + edge / 2 + u * (box.w - edge)
      const py = box.y + edge / 2 + v * (box.h - edge)
      if (k === 0) g.moveTo(px, py)
      else g.lineTo(px, py)
    })
    g.closePath()
    g.lineJoin = 'round'
    g.lineWidth = edge
    g.strokeStyle = '#ff6a00'
    g.stroke()
    g.fillStyle = '#ffd21f'
    g.fill()
  }
  // The name, with a bolt either side (crown and arch).
  {
    const { x, y, w, h } = NAME_PX
    g.fillStyle = '#231b12'
    g.fillRect(x, y, w, h)
    g.strokeStyle = '#ffb000'
    g.lineWidth = 10
    g.strokeRect(x + 8, y + 8, w - 16, h - 16)
    const { font, cells } = nameLayout()
    paintCells(cells, font)
    for (const box of NAME_BOLTS) paintBolt(box)
  }
  // FLASH over TOWER between two big bolts, for the board on the back of the tower.
  {
    const { x, y, w, h } = BLOCK_PX
    g.fillStyle = '#17110c'
    g.fillRect(x, y, w, h)
    g.strokeStyle = '#ffb000'
    g.lineWidth = 8
    g.strokeRect(x + 6, y + 6, w - 12, h - 12)
    const { font, cells } = blockLayout()
    paintCells(cells, font)
    for (const box of BLOCK_BOLTS) paintBolt(box)
  }
  // Bay numbers.
  {
    const { x, y, w, h } = DIGITS_PX
    const cell = w / SEAT_COUNT
    for (let i = 0; i < SEAT_COUNT; i += 1) {
      const cx = x + cell * (i + 0.5)
      g.fillStyle = '#ffd21f'
      g.beginPath()
      g.arc(cx, y + h / 2, Math.min(cell, h) * 0.46, 0, Math.PI * 2)
      g.fill()
      g.font = `900 ${Math.round(h * 0.7)}px "Arial Black", Impact, sans-serif`
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillStyle = '#1c1712'
      g.fillText(String(i + 1), cx, y + h / 2 + 4)
    }
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

function FlashTower({ night, live = true }: { night: number; live?: boolean }) {
  const geometry = useMemo(
    () => ({
      tower: buildTowerGeometry(),
      glow: buildGlowGeometry(),
      signs: buildSignGeometry(),
      seat: buildSeatGeometry(),
      restraint: buildRestraintGeometry(),
      lamp: buildLampGeometry(),
    }),
    [],
  )
  const atlas = useMemo(() => paintAtlas(), [])

  const body = useMemo(() => new MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15 }), [])
  const uniforms = useMemo(() => ({ uTime: { value: 0 } as IUniform<number>, uNight: { value: 0 } as IUniform<number> }), [])
  const glow = useMemo(() => {
    const m = new MeshBasicMaterial({ vertexColors: true, toneMapped: false })
    // A light that runs up the corner strips after dark: aChase 0 at the foot, 1 at the top.
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = uniforms.uTime
      shader.uniforms.uNight = uniforms.uNight
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aChase;\nvarying float vChase;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvChase = aChase;')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uNight;\nvarying float vChase;')
        .replace(
          '#include <color_fragment>',
          '#include <color_fragment>\n  float run = 0.5 + 0.5 * sin((vChase * 3.0 - uTime * 0.55) * 6.2831853);\n  diffuseColor.rgb *= 1.0 + uNight * (run * run * 0.9 - 0.3);',
        )
    }
    m.customProgramCacheKey = () => 'flash-tower-glow'
    return m
  }, [uniforms])
  const signs = useMemo(
    () =>
      new MeshStandardMaterial({
        map: atlas,
        emissiveMap: atlas,
        emissive: new Color('#ffffff'),
        emissiveIntensity: SIGN_DAY,
        roughness: 0.5,
        metalness: 0,
      }),
    [atlas],
  )
  const lampMaterial = useMemo(() => new MeshBasicMaterial({ toneMapped: false }), [])

  // The instanced pieces, built here (not as JSX) so their counts never change.
  const meshes = useMemo(() => {
    const seats = new InstancedMesh(geometry.seat, body, SEAT_COUNT)
    const restraints = new InstancedMesh(geometry.restraint, body, SEAT_COUNT)
    const lamps = new InstancedMesh(geometry.lamp, lampMaterial, SEAT_COUNT)
    for (const m of [seats, restraints]) {
      m.instanceMatrix.setUsage(DynamicDrawUsage)
      // The seats travel 40 m up: the geometry's own bounds would cull them wrongly.
      m.frustumCulled = false
      m.castShadow = false
    }
    seats.name = 'flash-tower:seats'
    restraints.name = 'flash-tower:restraints'
    lamps.name = 'flash-tower:lamps'
    lamps.instanceColor = new InstancedBufferAttribute(new Float32Array(SEAT_COUNT * 3).fill(1), 3)
    lamps.instanceColor.setUsage(DynamicDrawUsage)
    const o = new Object3D()
    for (let i = 0; i < SEAT_COUNT; i += 1) {
      const [x, y, z] = lampPosition(i)
      o.position.set(x, y, z)
      o.updateMatrix()
      lamps.setMatrixAt(i, o.matrix)
    }
    lamps.instanceMatrix.needsUpdate = true
    lamps.computeBoundingSphere()
    return { seats, restraints, lamps }
  }, [geometry, body, lampMaterial])

  // The tower's own riders: real figures through the people crowd, sat in their seats.
  const npcRef = useRef<RemotePeople | null>(null)
  useEffect(() => {
    if (!live) return
    let alive = true
    let crowd: RemotePeople | null = null
    loadPeople().then(
      (people) => {
        if (!alive) return
        crowd = new RemotePeople(people, 3)
        const pose = createSeatPose()
        crowd.bodyPose = (x, z, _motion, _heading, _speed, heightM) => (flashRemotePose(x, z, heightM, pose) ? pose : null)
        npcRef.current = crowd
        groupRef.current?.parent?.add(crowd.group)
      },
      () => {
        // No figures: the seats ride empty. The crowd reports the failure.
      },
    )
    return () => {
      alive = false
      if (crowd !== null) {
        crowd.group.removeFromParent()
        crowd.dispose()
      }
      npcRef.current = null
    }
  }, [live])
  const groupRef = useRef<Object3D | null>(null)

  // The boarding prompts, one per bay.
  useEffect(() => {
    if (!live) return
    const offs = BAY_POINTS.map((p, i) =>
      registerInteraction({
        id: `flash-tower-seat-${i}`,
        x: p[0],
        z: p[1],
        radius: BAY_REACH,
        label: () => seatLabel(i, serverNow()),
        enabled: () => local.seat < 0 && local.pending === null,
        priority: 1,
        onUse: () => {
          boardSeat(i, serverNow())
        },
      }),
    )
    return () => {
      for (const off of offs) off()
    }
  }, [live])

  // Each step's heights onto the meshes.
  useEffect(() => {
    const o = new Object3D()
    const m = new Matrix4()
    const lampState = new Int8Array(SEAT_COUNT).fill(-1)
    const apply = (dt: number) => {
      const seats = flashSeats()
      const now = serverNow()
      for (let i = 0; i < SEAT_COUNT; i += 1) {
        const s = seats[i]
        const x = seatModelX(i)
        const y = seatBaseY(s.l)
        m.makeTranslation(x, y, 0)
        meshes.seats.setMatrixAt(i, m)
        o.position.set(x, y + HINGE.y, HINGE.z)
        o.rotation.set(RESTRAINT_OPEN * (1 - s.restraint), 0, 0)
        o.updateMatrix()
        meshes.restraints.setMatrixAt(i, o.matrix)
        const state = s.holder !== null ? 1 : s.npc ? 2 : seatFree(i, now) ? 0 : 2
        if (state !== lampState[i]) {
          lampState[i] = state
          meshes.lamps.setColorAt(i, state === 0 ? LAMP_FREE : state === 1 ? LAMP_TAKEN : LAMP_RIDING)
          if (meshes.lamps.instanceColor) meshes.lamps.instanceColor.needsUpdate = true
        }
      }
      meshes.seats.instanceMatrix.needsUpdate = true
      meshes.restraints.instanceMatrix.needsUpdate = true

      const npc = npcRef.current
      if (npc !== null) {
        npc.begin()
        for (let i = 0; i < SEAT_COUNT; i += 1) {
          if (!seats[i].npc) continue
          const [x, z] = SIT_POINTS[i]
          npc.place(`flash-npc-${i}`, null, x, 0, z, FLASH_TOWER.facing, NPC_HEIGHT, 'idle', dt, true)
        }
        npc.end(dt)
      }
    }
    return setFlashApplier(apply)
  }, [meshes])

  useEffect(() => {
    uniforms.uNight.value = night
    glow.color.setScalar(GLOW_DAY + (GLOW_NIGHT - GLOW_DAY) * night)
    signs.emissiveIntensity = SIGN_DAY + (SIGN_NIGHT - SIGN_DAY) * night
    lampMaterial.color.setScalar(0.8 + 1.4 * night)
  }, [night, uniforms, glow, signs, lampMaterial])

  useFrame((state) => {
    uniforms.uTime.value = state.clock.elapsedTime
    // Nobody stepped the seats this frame (no player yet, the map): step them here.
    const perf = performance.now()
    if (!flashSteppedWithin(perf, 30)) frameFlashTower(serverNow(), perf)
  })

  useEffect(
    () => () => {
      for (const g of Object.values(geometry)) g.dispose()
      body.dispose()
      glow.dispose()
      signs.dispose()
      lampMaterial.dispose()
      atlas?.dispose()
      meshes.seats.dispose()
      meshes.restraints.dispose()
      meshes.lamps.dispose()
    },
    [geometry, body, glow, signs, lampMaterial, atlas, meshes],
  )

  return (
    <group
      ref={groupRef}
      name="flash-tower"
      position={[FLASH_TOWER.x, 0, FLASH_TOWER.z]}
      rotation={[0, MODEL_YAW, 0]}
    >
      <mesh geometry={geometry.tower} material={body} castShadow receiveShadow />
      <mesh geometry={geometry.glow} material={glow} />
      {atlas !== null && <mesh geometry={geometry.signs} material={signs} />}
      <primitive object={meshes.seats} />
      <primitive object={meshes.restraints} />
      <primitive object={meshes.lamps} />
    </group>
  )
}

export default memo(FlashTower)
