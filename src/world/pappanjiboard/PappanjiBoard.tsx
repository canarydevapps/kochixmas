/**
 * The Pappanji countdown board: an illuminated marquee board at the effigy's
 * foot counting down to the burn at midnight. See `./site.ts` for where and
 * why, `./face.ts` for what it says, `./draw.ts` for how it is painted.
 *
 * THE CLOCK. It reads `readCountdown(EVENT.target)`, the very function the
 * HUD's `useCountdown` ticks with: the room server's clock (`serverNow`), or a
 * `?seq=` rehearsal in dev. The board and the HUD cannot disagree.
 *
 * COST. Two draw calls (plus the board's shadow pass): the merged board
 * (panel, gold frame, posts) on one MeshStandardMaterial whose map AND
 * emissiveMap are one CanvasTexture, and one InstancedMesh of bulbs. No light
 * is added. The canvas is repainted only when the displayed text changes:
 * once a second while counting, never during the greeting, and not at all
 * while the camera is too far away to read it (it catches up on the frame the
 * camera comes back). Night, the last-minute pulse and the flame's glow are
 * uniforms only (emissiveIntensity, instance colours): no program recompiles.
 *
 * World frame: mount at the scene root.
 */

import { useFrame } from '@react-three/fiber'
import { memo, useEffect, useMemo, useRef } from 'react'
import {
  CanvasTexture,
  Color,
  IcosahedronGeometry,
  InstancedMesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  SRGBColorSpace,
} from 'three'

import { EVENT } from '../../event'
import { readCountdown } from '../../hooks/useCountdown'
import { CANVAS_H, CANVAS_W, drawBoard } from './draw'
import { boardFace, finalPulse } from './face'
import { buildBoardGeometry, bulbPositions } from './geometry'
import { BULB_RADIUS, PAPPANJI_BOARD } from './site'

/**
 * Board emissive by day and at full night. By day 0.7: the digits glow
 * against the dark face under full sun and stay under the day bloom
 * threshold (1.6, `grade/bloom.ts`), so they read rather than smear. At night
 * 1.8, well past the night threshold (0.75): the big screen at his feet is the
 * brightest thing on the island until the fire is.
 */
const DAY_EMISSIVE = 0.7
const NIGHT_EMISSIVE = 1.8
/** Extra emissive at the top of the last-minute pulse: a third, a breath, never a strobe. */
const PULSE_GAIN = 0.33
/** Bulb brightness by day (below bloom) and at night (blooming). */
const BULB_DAY = 1.0
const BULB_NIGHT = 3.0
const BULB_COLOR = new Color('#ffcf7a')
/** Past this the face is a few pixels: stop repainting until the camera is back. */
const READ_RANGE = 260
/** Scratch colour for the per-frame bulb update: no allocation in the frame loop. */
const SCRATCH = new Color()

const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false

function PappanjiBoard({ night }: { night: number }) {
  const geometry = useMemo(() => buildBoardGeometry(), [])
  const bulbs = useMemo(() => bulbPositions(), [])

  const canvas = useMemo(() => {
    if (typeof document === 'undefined') return null
    const c = document.createElement('canvas')
    c.width = CANVAS_W
    c.height = CANVAS_H
    return c
  }, [])
  const texture = useMemo(() => {
    if (!canvas) return null
    const t = new CanvasTexture(canvas)
    t.colorSpace = SRGBColorSpace
    // 8: it is seen at a slant from the bay's east railing and the landing.
    t.anisotropy = 8
    return t
  }, [canvas])

  const board = useMemo(
    () =>
      new MeshStandardMaterial({
        map: texture,
        emissiveMap: texture,
        emissive: new Color('#ffffff'),
        emissiveIntensity: DAY_EMISSIVE,
        roughness: 0.55,
        metalness: 0.15,
      }),
    [texture],
  )

  const bulbGeometry = useMemo(() => new IcosahedronGeometry(BULB_RADIUS, 1), [])
  const bulbMaterial = useMemo(() => new MeshBasicMaterial({ toneMapped: false }), [])
  const bulbMesh = useMemo(() => {
    const mesh = new InstancedMesh(bulbGeometry, bulbMaterial, bulbs.length)
    const o = new Object3D()
    const c = new Color()
    bulbs.forEach((p, i) => {
      o.position.set(p[0], p[1], p[2])
      o.updateMatrix()
      mesh.setMatrixAt(i, o.matrix)
      // instanceColor set BEFORE the first render, so the program compiles with it once.
      mesh.setColorAt(i, c.copy(BULB_COLOR).multiplyScalar(BULB_DAY))
    })
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
    mesh.name = 'pappanji-board-bulbs'
    return mesh
  }, [bulbGeometry, bulbMaterial, bulbs])

  const state = useRef({ key: '', level: -1 })
  const reduced = useMemo(prefersReducedMotion, [])
  const nightRef = useRef(night)
  nightRef.current = night

  useFrame(({ camera, clock }) => {
    const countdown = readCountdown(EVENT.target)
    const face = boardFace(countdown)

    // Repaint only when the text changes, and only when someone could read it.
    const dx = camera.position.x - PAPPANJI_BOARD.x
    const dz = camera.position.z - PAPPANJI_BOARD.z
    const near = dx * dx + dz * dz < READ_RANGE * READ_RANGE
    if (near && canvas && texture && face.key !== state.current.key) {
      const g = canvas.getContext('2d')
      if (g) {
        drawBoard(g, face)
        texture.needsUpdate = true
        state.current.key = face.key
      }
    }

    // Brightness: night, the last-minute breath, the greeting's flame.
    const n = nightRef.current
    let lift = 1
    if (!reduced) {
      if (face.mode === 'final') lift += PULSE_GAIN * finalPulse(countdown)
      else if (face.mode === 'greeting' && face.celebrating)
        lift += 0.12 * (0.5 - 0.5 * Math.cos(clock.elapsedTime * Math.PI)) // 0.5 Hz, slow
    }
    board.emissiveIntensity = (DAY_EMISSIVE + (NIGHT_EMISSIVE - DAY_EMISSIVE) * n) * lift

    const level = (BULB_DAY + (BULB_NIGHT - BULB_DAY) * n) * lift
    if (Math.abs(level - state.current.level) > 0.004 && bulbMesh.instanceColor) {
      for (let i = 0; i < bulbs.length; i++) bulbMesh.setColorAt(i, SCRATCH.copy(BULB_COLOR).multiplyScalar(level))
      bulbMesh.instanceColor.needsUpdate = true
      state.current.level = level
    }
  })

  useEffect(
    () => () => {
      geometry.dispose()
      texture?.dispose()
      board.dispose()
      bulbGeometry.dispose()
      bulbMaterial.dispose()
      bulbMesh.dispose()
    },
    [geometry, texture, board, bulbGeometry, bulbMaterial, bulbMesh],
  )

  return (
    <group
      name="pappanji-countdown-board"
      position={[PAPPANJI_BOARD.x, PAPPANJI_BOARD.y, PAPPANJI_BOARD.z]}
      rotation={[0, PAPPANJI_BOARD.yaw, 0]}
    >
      <mesh geometry={geometry} material={board} castShadow receiveShadow />
      <primitive object={bulbMesh} />
    </group>
  )
}

export default memo(PappanjiBoard)
