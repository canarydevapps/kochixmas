/**
 * The dance game's foot in the 3D scene. Mounted once in `Scene.tsx`, inside
 * the Canvas, with the scene's own beat clock.
 *
 *   - registers the "Dance game" spot on the Veli DJ floor with the shared
 *     press-E registry, plus "Accept dance-off" while someone has challenged you;
 *   - every frame, reads the DJ beat clock and hands it to the controller, which
 *     moves the markers (so the game has no animation loop of its own);
 *   - four times a second, works out whether you are on the floor and who near
 *     you could be challenged;
 *   - draws a crown over the winner of a dance-off for a minute.
 */

import { Html } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import type { Group } from 'three'

import type { RemotePlayerView } from '../../net/interpolation'
import type { RoomApi } from '../../net/useRoom'
import { localPose } from '../../player/localPose'
import { registerInteraction } from '../interact/registry'
import type { BeatClock } from '../veli/dj/beat'
import {
  acceptInvite,
  configureDanceGame,
  danceSnapshot,
  frameDanceGame,
  handleDanceEvent,
  openDanceGame,
  tickDanceGame,
  useDanceGame,
} from './controller'
import { FLOOR_RADIUS, FLOOR_X, FLOOR_Z, onDanceFloorWorld } from './floor'
import { DANCE_CHALLENGE_RANGE_M, subscribeDance } from './wire'

type RoomLike = Pick<RoomApi, 'status' | 'selfId' | 'sample' | 'serverNow'>

export type DanceGameRigProps = {
  beat: BeatClock
  /** The evening's phase, as the scene hands VeliDj: same value, same tempo. */
  phase: number
  room: RoomLike
  inWorld: boolean
}

const SLOW_TICK_MS = 250
const CROWN_HEIGHT = 2.2
const CROWN_MAX_DISTANCE = 70

export default function DanceGameRig({ beat, phase, room, inWorld }: DanceGameRigProps) {
  const snap = useDanceGame()
  const phaseRef = useRef(phase)
  const roomRef = useRef(room)
  const inWorldRef = useRef(inWorld)
  useEffect(() => {
    phaseRef.current = phase
    roomRef.current = room
    inWorldRef.current = inWorld
  }, [phase, room, inWorld])

  /** Reused for every sample; the room writes into it in place. */
  const views = useRef<RemotePlayerView[]>([])
  const lastTick = useRef(0)
  const crownGroups = useRef(new Map<string, Group>())
  const crownShown = useRef(new Map<string, boolean>())
  /** The crown glyphs. Html renders into its own root, so these are looked up
   *  by id rather than hung off the group. */
  const crownSpans = useRef(new Map<string, HTMLElement>())

  useEffect(() => {
    configureDanceGame({
      serverNow: () => roomRef.current.serverNow(),
      selfId: () => roomRef.current.selfId,
      online: () => roomRef.current.status === 'connected' && roomRef.current.selfId !== null,
      positionOf: (id) => {
        const n = roomRef.current.sample(views.current)
        for (let i = 0; i < n; i++) {
          const v = views.current[i]
          if (v.id === id) return { x: v.x, z: v.z }
        }
        return null
      },
    })
    return subscribeDance(handleDanceEvent)
  }, [])

  useEffect(() => {
    if (!inWorld) return
    const offGame = registerInteraction({
      id: 'dancegame',
      x: FLOOR_X,
      z: FLOOR_Z,
      radius: FLOOR_RADIUS,
      label: 'Dance game',
      enabled: () => {
        const s = danceSnapshot()
        return s.onFloor && s.phase === 'closed' && s.invite === null
      },
      priority: 1,
      onUse: openDanceGame,
    })
    const offAccept = registerInteraction({
      id: 'dancegame-accept',
      x: FLOOR_X,
      z: FLOOR_Z,
      radius: FLOOR_RADIUS,
      label: () => `Accept ${danceSnapshot().invite?.name ?? ''}'s dance-off`,
      enabled: () => {
        const s = danceSnapshot()
        return s.invite !== null && s.onFloor && s.phase === 'closed'
      },
      priority: 5,
      onUse: acceptInvite,
    })
    return () => {
      offGame()
      offAccept()
    }
  }, [inWorld])

  useFrame((state) => {
    const s = beat.advance(state.clock.elapsedTime, phaseRef.current)
    const now = performance.now()
    frameDanceGame(s.beats, s.bpm, s.beatPhase, s.beatInBar, now)

    if (now - lastTick.current >= SLOW_TICK_MS) {
      lastTick.current = now
      slowTick(now)
    }

    if (crownGroups.current.size > 0) placeCrowns()
  })

  function slowTick(now: number): void {
    const here = inWorldRef.current
    const onFloor = here && onDanceFloorWorld(localPose.x, localPose.z)
    let candidate: { id: string; name: string } | null = null
    const phaseNow = danceSnapshot().phase
    const r = roomRef.current
    if (onFloor && (phaseNow === 'menu' || phaseNow === 'results') && r.status === 'connected') {
      const n = r.sample(views.current)
      let best = DANCE_CHALLENGE_RANGE_M
      for (let i = 0; i < n; i++) {
        const v = views.current[i]
        if (v.id === r.selfId) continue
        const d = Math.hypot(v.x - localPose.x, v.z - localPose.z)
        if (d > best || !onDanceFloorWorld(v.x, v.z)) continue
        best = d
        candidate = { id: v.id, name: v.name || 'guest' }
      }
    }
    tickDanceGame(now, onFloor, candidate)
  }

  function placeCrowns(): void {
    const r = roomRef.current
    let n = -1
    for (const [id, group] of crownGroups.current) {
      let x = 0
      let z = 0
      let found = false
      if (id === r.selfId) {
        x = localPose.x
        z = localPose.z
        found = true
      } else {
        if (n < 0) n = r.sample(views.current)
        for (let i = 0; i < n; i++) {
          const v = views.current[i]
          if (v.id !== id) continue
          x = v.x
          z = v.z
          found = true
          break
        }
      }
      const show = found && Math.hypot(x - localPose.x, z - localPose.z) < CROWN_MAX_DISTANCE
      if (show) group.position.set(x, CROWN_HEIGHT, z)
      const span = crownSpans.current.get(id)
      if (span !== undefined && crownShown.current.get(id) !== show) {
        span.style.display = show ? '' : 'none'
        crownShown.current.set(id, show)
      }
    }
  }

  return (
    <>
      {snap.crowns.map((id) => (
        <group
          key={id}
          ref={(group) => {
            if (group === null) {
              crownGroups.current.delete(id)
              crownShown.current.delete(id)
            } else {
              crownGroups.current.set(id, group)
            }
          }}
        >
          <Html center zIndexRange={[12, 11]} style={{ pointerEvents: 'none' }}>
            <span
              ref={(el) => {
                if (el === null) {
                  crownSpans.current.delete(id)
                } else {
                  el.style.display = 'none'
                  crownSpans.current.set(id, el)
                  crownShown.current.delete(id)
                }
              }}
              role="img"
              aria-label="Dance-off winner"
              className="block text-3xl drop-shadow-[0_2px_4px_rgba(0,0,0,0.6)] select-none"
            >
              👑
            </span>
          </Html>
        </group>
      ))}
    </>
  )
}
