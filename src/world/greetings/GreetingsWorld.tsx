/**
 * The 3D half of greetings, mounted inside the Canvas in WORLD space (not inside
 * any offset group: the room's positions are world metres).
 *
 *  1. Click / tap targets. One invisible upright cylinder per remote player,
 *     moved to them every frame. Invisible means `visible={false}`: three does
 *     not draw it (no draw call) but still raycasts it, so a click or tap on a
 *     player opens the greeting menu. Its own proxies, so this never touches
 *     RemotePlayers.tsx.
 *  2. Sparkles. A small pool of sprites — a heart in a burst of stars — that
 *     rise over the head of whoever just sent a greeting. Everyone near the
 *     sender sees one (the server tells bystanders); the sender sees their own.
 *
 * Nothing here re-renders React after mount, and the frame loop allocates
 * nothing: every array, vector and sample is made once.
 */

import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  CanvasTexture,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
} from 'three'

import type { RemotePlayerView } from '../../net/interpolation'
import { ROOM_CAPACITY } from '../../net/protocol'
import { localPose } from '../../player/localPose'
import { createGroundSample, getPlayerNav } from '../navigation'
import { GREET_REACH_M } from './logic'
import { greetingsStore, type SparkleRequest } from './store'

const PROXY_COUNT = ROOM_CAPACITY - 1
const PROXY_RADIUS = 0.5
const PROXY_HEIGHT = 1.9
const PARKED_Y = -500

const SPARKLE_POOL = 8
const SPARKLE_LIFE_S = 2.4
const SPARKLE_SIZE = 0.75
/** Metres above the ground where a sparkle starts: just over the head. */
const SPARKLE_START = 2.05
const SPARKLE_RISE = 1.2

/** Pointer travel (px) above which a press was a camera drag, not a click. */
const CLICK_SLOP_PX = 8

export type GreetingsWorldProps = {
  active: boolean
  sample: (out: RemotePlayerView[]) => number
  blockedIds?: ReadonlySet<string>
}

type SparkleSlot = {
  sprite: Sprite
  material: SpriteMaterial
}

/** A sparkle's animation state; kept in a ref beside the sprite pool. */
type SparkleLife = {
  /** Seconds since it started; < 0 means free. */
  age: number
  /** Whose head: null is the local player. */
  id: string | null
  x: number
  z: number
}

/** Paints the sparkle once: a warm heart with four small stars around it. */
function paintSparkle(): CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const g = canvas.getContext('2d')
  if (g === null) return null
  // Soft glow.
  const glow = g.createRadialGradient(64, 64, 6, 64, 64, 62)
  glow.addColorStop(0, 'rgba(255, 214, 120, 0.85)')
  glow.addColorStop(1, 'rgba(255, 160, 60, 0)')
  g.fillStyle = glow
  g.fillRect(0, 0, 128, 128)
  // Heart.
  g.fillStyle = '#ff4f6d'
  g.strokeStyle = '#ffd27a'
  g.lineWidth = 4
  g.beginPath()
  g.moveTo(64, 92)
  g.bezierCurveTo(26, 66, 34, 34, 56, 40)
  g.bezierCurveTo(62, 42, 64, 48, 64, 50)
  g.bezierCurveTo(64, 48, 66, 42, 72, 40)
  g.bezierCurveTo(94, 34, 102, 66, 64, 92)
  g.closePath()
  g.fill()
  g.stroke()
  // Stars.
  g.fillStyle = '#fff3c4'
  const star = (cx: number, cy: number, r: number) => {
    g.beginPath()
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4
      const rr = i % 2 === 0 ? r : r * 0.35
      g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr)
    }
    g.closePath()
    g.fill()
  }
  star(22, 26, 11)
  star(106, 30, 9)
  star(18, 96, 7)
  star(108, 100, 10)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

export default function GreetingsWorld({ active, sample, blockedIds }: GreetingsWorldProps) {
  const views = useRef<RemotePlayerView[]>([])
  const requests = useRef<SparkleRequest[]>([])
  const proxyIds = useRef<(string | null)[]>(Array.from({ length: PROXY_COUNT }, () => null))
  const proxyNames = useRef<string[]>(Array.from({ length: PROXY_COUNT }, () => ''))
  const proxyRefs = useRef<(Mesh | null)[]>([])
  const ground = useMemo(() => createGroundSample(), [])
  const lives = useRef<SparkleLife[]>(
    Array.from({ length: SPARKLE_POOL }, () => ({ age: -1, id: null, x: 0, z: 0 })),
  )
  const slots = useMemo(() => Array.from({ length: PROXY_COUNT }, (_, i) => i), [])

  const proxyGeometry = useMemo(() => {
    const geometry = new CylinderGeometry(PROXY_RADIUS, PROXY_RADIUS, PROXY_HEIGHT, 8, 1)
    geometry.translate(0, PROXY_HEIGHT / 2, 0)
    return geometry
  }, [])
  const proxyMaterial = useMemo(() => new MeshBasicMaterial(), [])

  /*
   * The sparkle sprites are built and attached in an effect, not in render, and
   * held in a ref: the frame loop mutates them, and render-time objects must
   * not be mutated after render.
   */
  const sparkleGroup = useRef<Group>(null)
  const sparkles = useRef<SparkleSlot[]>([])
  useEffect(() => {
    const group = sparkleGroup.current
    if (group === null) return
    const texture = paintSparkle()
    const list: SparkleSlot[] = []
    for (let i = 0; i < SPARKLE_POOL; i++) {
      const material = new SpriteMaterial({
        map: texture,
        transparent: true,
        depthWrite: false,
        opacity: 0,
      })
      const sprite = new Sprite(material)
      sprite.visible = false
      sprite.renderOrder = 11
      sprite.scale.set(SPARKLE_SIZE, SPARKLE_SIZE, 1)
      group.add(sprite)
      list.push({ sprite, material })
    }
    sparkles.current = list
    return () => {
      for (const slot of list) {
        group.remove(slot.sprite)
        slot.material.dispose()
      }
      texture?.dispose()
      sparkles.current = []
    }
  }, [])

  useEffect(
    () => () => {
      proxyGeometry.dispose()
      proxyMaterial.dispose()
      if (typeof document !== 'undefined') document.body.style.cursor = ''
    },
    [proxyGeometry, proxyMaterial],
  )

  /** Clicking or tapping a player: open the menu, or say to come closer. */
  const onProxyClick = (slot: number) => (event: ThreeEvent<MouseEvent>) => {
    if (!active) return
    if (event.delta > CLICK_SLOP_PX) return
    const id = proxyIds.current[slot]
    if (id === null) return
    if (greetingsStore.isBlocked(id)) return
    const mesh = proxyRefs.current[slot]
    if (mesh === null || mesh === undefined) return
    const name = proxyNames.current[slot]
    const distance = Math.hypot(mesh.position.x - localPose.x, mesh.position.z - localPose.z)
    if (distance > GREET_REACH_M) {
      greetingsStore.notify(`Walk closer to greet ${name}.`)
      return
    }
    greetingsStore.openMenu({ id, name })
  }

  const onProxyOver = () => {
    if (active) document.body.style.cursor = 'pointer'
  }
  const onProxyOut = () => {
    document.body.style.cursor = ''
  }

  useFrame((_, rawDelta) => {
    const delta = Math.min(rawDelta, 0.1)
    const count = active ? sample(views.current) : 0
    const nav = getPlayerNav()

    // ---- 1. Proxies follow the players.
    let used = 0
    for (let i = 0; i < count && used < PROXY_COUNT; i++) {
      const v = views.current[i]
      if (blockedIds?.has(v.id) === true || greetingsStore.isBlocked(v.id)) continue
      const mesh = proxyRefs.current[used]
      if (mesh !== null && mesh !== undefined) {
        nav.groundAt(v.x, v.z, ground)
        mesh.position.set(v.x, ground.y, v.z)
      }
      proxyIds.current[used] = v.id
      proxyNames.current[used] = v.name.length > 0 ? v.name : 'this player'
      used++
    }
    for (let i = used; i < PROXY_COUNT; i++) {
      if (proxyIds.current[i] === null) continue
      proxyIds.current[i] = null
      const mesh = proxyRefs.current[i]
      if (mesh !== null && mesh !== undefined) mesh.position.set(0, PARKED_Y, 0)
    }

    // ---- 2. New sparkles.
    const n = greetingsStore.drainSparkles(requests.current)
    for (let r = 0; r < n; r++) {
      if (!active) break
      // Reuse the oldest slot when all are busy.
      let pick = 0
      let oldest = -1
      for (let s = 0; s < SPARKLE_POOL; s++) {
        const life = lives.current[s]
        if (life.age < 0) {
          pick = s
          break
        }
        if (life.age > oldest) {
          oldest = life.age
          pick = s
        }
      }
      const slot = lives.current[pick]
      slot.age = 0
      slot.id = requests.current[r].id
      slot.x = localPose.x
      slot.z = localPose.z
    }

    // ---- 3. Animate them.
    const pool = sparkles.current
    for (let s = 0; s < pool.length; s++) {
      const slot = lives.current[s]
      const { sprite, material } = pool[s]
      if (slot.age < 0) continue
      if (!active) {
        slot.age = -1
        sprite.visible = false
        continue
      }
      slot.age += delta
      if (slot.age >= SPARKLE_LIFE_S) {
        slot.age = -1
        sprite.visible = false
        continue
      }
      if (slot.id === null) {
        slot.x = localPose.x
        slot.z = localPose.z
      } else {
        for (let i = 0; i < count; i++) {
          const v = views.current[i]
          if (v.id === slot.id) {
            slot.x = v.x
            slot.z = v.z
            break
          }
        }
      }
      const t = slot.age / SPARKLE_LIFE_S
      nav.groundAt(slot.x, slot.z, ground)
      // Ease out as it rises; pop in over the first tenth, fade over the last 40%.
      const rise = 1 - (1 - t) * (1 - t)
      const pop = Math.min(1, t * 10)
      const scale = SPARKLE_SIZE * (0.6 + 0.4 * pop) * (1 + 0.15 * Math.sin(slot.age * 9))
      sprite.position.set(slot.x, ground.y + SPARKLE_START + rise * SPARKLE_RISE, slot.z)
      sprite.scale.set(scale, scale, 1)
      material.opacity = pop * Math.min(1, (1 - t) / 0.4)
      sprite.visible = true
    }
  })

  return (
    <group>
      {slots.map((slot) => (
        <mesh
          key={slot}
          ref={(mesh) => {
            proxyRefs.current[slot] = mesh
          }}
          geometry={proxyGeometry}
          material={proxyMaterial}
          // Not drawn, still hit by the raycaster: zero draw calls.
          visible={false}
          position={[0, PARKED_Y, 0]}
          onClick={onProxyClick(slot)}
          onPointerOver={onProxyOver}
          onPointerOut={onProxyOut}
        />
      ))}
      <group ref={sparkleGroup} />
    </group>
  )
}
