import { createInstances, type PositionMesh } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CanvasTexture, Color, SRGBColorSpace, Sprite, SpriteMaterial, Vector3 } from 'three'
import type { Group } from 'three'

import type { RemotePlayerView } from '../net/interpolation'
import { ROOM_CAPACITY, STATE, type PlayerState } from '../net/protocol'
import type { RoomApi } from '../net/useRoom'
import { PROMENADE_HEIGHT } from './layout'
import { loadPeople, type People } from './people/assets'
import { pinToWorld } from './people/pinToWorld'
import { RemotePeople, type RemoteMotion } from './people/remotePeople'
import { beginRemoteRiders, createBeachPose, noteRemoteRider, remoteBeachPose, wadeYieldsToEmote } from './beach/swim'
import { createSeatPose, flashRemotePose } from './flashtower/nav'
import { parkRemotePose } from './veli/park/play/nav'
import { carnivalRemotePose } from './carnival/nav'
import { columbusRemotePose } from './columbus/nav'
import { settleRemoteRiders } from './marine/trips/runtime'

/** The frame clock, for the beach poses (the swell they bob on is a function of it). */
const beachClock = { time: 0 }

/**
 * Everyone else in the room.
 *
 * AS REAL PEOPLE, once the real figures have loaded: each player is the person
 * they chose in the entry panel (or, for a client that sent none, a stable pick
 * from their id), walking, running and waving from motion capture. All of them
 * share ONE instanced renderer — `RemotePeople`, a mesh per figure type in use
 * and one for the contact shadows — so a full room is at most fourteen draw
 * calls and a room of two friends is three.
 *
 * AS PEGS, until then, and for good if the figures fail to load: one instanced
 * capsule for bodies and one instanced sphere for heads, as this file always
 * drew them. Exactly one of the two is mounted at a time, never both.
 *
 * Either way there are at most MAX_TAGS sprite name tags, at the same height
 * over the same head: a real figure is scaled to the height its player sent,
 * which is where the capsule's head already was.
 *
 * The component never re-renders while people move: positions come from
 * `room.sample()` inside useFrame and are written straight onto the instance
 * transforms. It renders exactly twice in its life — once on mount and once
 * when the figures arrive. Joining and leaving changes nothing in the tree.
 */

/** Pose code off the wire -> what the figure is doing. */
const MOTION_OF: Record<PlayerState, RemoteMotion> = {
  [STATE.IDLE]: 'idle',
  [STATE.WALK]: 'walk',
  [STATE.RUN]: 'run',
  [STATE.CHEER]: 'cheer',
  [STATE.WAVE]: 'wave',
  [STATE.DANCE]: 'dance',
}

/** Heights arrive in centimetres off a socket. The server clamps them to
 *  140-200; this is the same promise kept locally, so a bad relay cannot scale
 *  a figure to nothing or to the height of the fort. */
const MIN_HEIGHT_CM = 120
const MAX_HEIGHT_CM = 210

/** A player this far behind the camera's plane is certainly off screen. Their
 *  playhead still runs; they are simply not handed to the GPU. */
const BEHIND_CAMERA = -3

/** Same palettes as Crowd.tsx, duplicated rather than imported because Crowd
 *  owns its own look and this file must not reach into it. Keep them in step so
 *  real players blend into the ambient crowd. */
const CLOTHES = [
  '#e04f6a',
  '#f0a63c',
  '#4fb0e0',
  '#8a6fe0',
  '#4fd08a',
  '#e8e2d4',
  '#e07ab0',
  '#d8c44a',
]
const SKIN = ['#8d5a3b', '#a9704a', '#6f4429', '#c08b5e']

/** Name tags past this are unreadable anyway, and drawing them costs a draw
 *  call each. */
const TAG_DISTANCE = 40
const TAG_DISTANCE_SQ = TAG_DISTANCE * TAG_DISTANCE
/** Tag budget. Nearest-first, so the people you are actually talking to get
 *  labelled and the far side of the crowd does not. */
const MAX_TAGS = 10
const TAG_WIDTH = 1.9
const TAG_HEIGHT = 0.48
const TAG_CANVAS_WIDTH = 256
const TAG_CANVAS_HEIGHT = 64

/** Beyond this an avatar is a couple of pixels; skip it. The server's 80 m
 *  interest radius means we rarely have anyone further, but the room roster
 *  does include people across the whole 1700 m world. */
const DRAW_DISTANCE = 220
const DRAW_DISTANCE_SQ = DRAW_DISTANCE * DRAW_DISTANCE

/** Parking spot for unused instance slots: far below the sea bed, scaled to
 *  nothing. Zero scale can produce degenerate normals, hence the tiny value. */
const PARKED_Y = -1000
const PARKED_SCALE = 0.0001

/** Appearance heights arrive in centimetres; Crowd.tsx's unit-height avatar is
 *  about 1.52 m tall, so this converts one to the other. */
const HEIGHT_UNIT_CM = 152

// Module scope on purpose: createInstances() mints a React context per call, so
// calling it per render would detach every instance from its parent.
const [BodyInstances, BodyInstance] = createInstances()
const [HeadInstances, HeadInstance] = createInstances()

type TagHandle = {
  sprite: Sprite
  canvas: HTMLCanvasElement
  context: CanvasRenderingContext2D | null
  texture: CanvasTexture
  material: SpriteMaterial
  /** Last name painted into the canvas, so we only repaint when it changes. */
  painted: string | null
}

function paintTag(tag: TagHandle, name: string): void {
  const ctx = tag.context
  if (ctx === null) return
  const w = TAG_CANVAS_WIDTH
  const h = TAG_CANVAS_HEIGHT
  ctx.clearRect(0, 0, w, h)

  // Soft dark plate so a white name stays legible against fireworks.
  ctx.fillStyle = 'rgba(8, 10, 18, 0.55)'
  const radius = 16
  ctx.beginPath()
  ctx.moveTo(radius, 2)
  ctx.lineTo(w - radius, 2)
  ctx.quadraticCurveTo(w - 2, 2, w - 2, radius)
  ctx.lineTo(w - 2, h - radius)
  ctx.quadraticCurveTo(w - 2, h - 2, w - radius, h - 2)
  ctx.lineTo(radius, h - 2)
  ctx.quadraticCurveTo(2, h - 2, 2, h - radius)
  ctx.lineTo(2, radius)
  ctx.quadraticCurveTo(2, 2, radius, 2)
  ctx.closePath()
  ctx.fill()

  ctx.font = '600 30px system-ui, -apple-system, "Segoe UI", sans-serif'
  ctx.fillStyle = '#f4efe2'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(name, w / 2, h / 2 + 1, w - 24)

  tag.texture.needsUpdate = true
  tag.painted = name
}

/** Palette lookup that cannot land out of bounds. Appearance indices come off
 *  the wire; a negative or fractional one must tint an avatar oddly, not throw
 *  inside useFrame and take the canvas down. */
function pickColor(palette: Color[], index: number): Color {
  const safe = Number.isFinite(index) ? Math.abs(Math.floor(index)) % palette.length : 0
  return palette[safe]
}

type RemotePlayersProps = {
  room: RoomApi
  /** Ground height under a world position. Defaults to the promenade deck,
   *  since the protocol carries only x/z — when terrain lands, pass a sampler
   *  here instead of widening the wire format. */
  groundHeight?: (x: number, z: number) => number
  /**
   * Players the local user has blocked: neither heard nor seen, so their body,
   * head and name tag are all skipped. Supplied by whoever owns the block list
   * (the voice layer publishes it on its own bus) — this file deliberately does
   * not import from src/voice, so rendering stays independent of whether voice
   * is even mounted.
   */
  blockedIds?: ReadonlySet<string>
}

export default function RemotePlayers({ room, groundHeight, blockedIds }: RemotePlayersProps) {
  /*
   * The real figures. `loadPeople` is shared and cached — the crowd and the
   * visitor's own body ask for the same promise — so this costs no second
   * download. Until it resolves, and for good if it rejects, `remote` is null
   * and the capsules below are what is drawn.
   */
  const [people, setPeople] = useState<People | null>(null)
  useEffect(() => {
    let alive = true
    loadPeople().then(
      (loaded) => {
        if (alive) setPeople(loaded)
      },
      () => {
        // The capsules stay. The crowd reports the failure once; no need for
        // every consumer of the same promise to say it again.
      },
    )
    return () => {
      alive = false
    }
  }, [])
  const remote = useMemo(() => {
    if (people === null) return null
    const crowd = new RemotePeople(people, ROOM_CAPACITY)
    // Swimming, swim rings and sun loungers: drawn from where a player is and
    // the pose code they send, so the room server needs no new code. See
    // `beach/swim.ts`. Those in a ring get a ring drawn under them.
    const pose = createBeachPose()
    // In a Flash Tower seat (its sit point is behind the gate, so only a rider
    // can be there): sat in it, at the seat's height. See `flashtower/nav.ts`.
    const seated = createSeatPose()
    crowd.bodyPose = (x, z, motion, heading, speed, heightM) => {
      if (flashRemotePose(x, z, heightM, seated)) return seated
      // On a park swing, seesaw, slide ...: the ride's pose (`veli/park/play/nav.ts`).
      if (parkRemotePose(x, z, heightM, seated)) return seated
      // On the carousel, the train or driving a bumper car (`carnival/nav.ts`).
      if (carnivalRemotePose(x, z, heading, heightM, seated)) return seated
      // In a Columbus seat (its anchor is inside the fence): on the swinging boat (`columbus/nav.ts`).
      if (columbusRemotePose(x, z, heightM, seated)) return seated
      const code = motion === 'run' ? STATE.RUN : motion === 'walk' ? STATE.WALK : STATE.IDLE
      if (!remoteBeachPose(x, z, code, heading, speed, heightM, beachClock.time, pose)) return null
      // Standing in the shallows waving or dancing: the emote shows, not the wading idle.
      const emoting = motion === 'wave' || motion === 'cheer' || motion === 'dance'
      if (emoting && speed < 0.3 && wadeYieldsToEmote(pose, x, z)) return null
      if (pose.kind === 'ring') noteRemoteRider(x, z, pose.heading)
      return pose
    }
    return crowd
  }, [people])
  useEffect(() => {
    if (remote === null) return
    // A handle for the dev console and the browser checks: which figure and
    // clip each player is being drawn with. Never present in a build.
    const debug = window as unknown as { __canaryRemotePeople?: RemotePeople }
    if (import.meta.env.DEV) debug.__canaryRemotePeople = remote
    return () => {
      if (import.meta.env.DEV && debug.__canaryRemotePeople === remote) {
        delete debug.__canaryRemotePeople
      }
      remote.dispose()
    }
  }, [remote])

  const forward = useMemo(() => new Vector3(), [])

  const slots = useMemo(() => Array.from({ length: ROOM_CAPACITY }, (_, i) => i), [])
  const bodyRefs = useRef<(PositionMesh | null)[]>([])
  const headRefs = useRef<(PositionMesh | null)[]>([])

  /** Reused every frame; sample() writes into it in place. */
  const views = useRef<RemotePlayerView[]>([])
  /** Scratch for the nearest-tags selection, so the frame allocates nothing. */
  const tagPicks = useRef<{ index: number; distanceSq: number }[]>(
    Array.from({ length: MAX_TAGS }, () => ({ index: -1, distanceSq: Infinity })),
  )

  const palette = useMemo(
    () => ({
      cloth: CLOTHES.map((hex) => new Color(hex)),
      skin: SKIN.map((hex) => new Color(hex)),
    }),
    [],
  )

  const tags = useMemo<TagHandle[]>(() => {
    const list: TagHandle[] = []
    for (let i = 0; i < MAX_TAGS; i++) {
      const canvas = document.createElement('canvas')
      canvas.width = TAG_CANVAS_WIDTH
      canvas.height = TAG_CANVAS_HEIGHT
      const texture = new CanvasTexture(canvas)
      texture.colorSpace = SRGBColorSpace
      const material = new SpriteMaterial({
        map: texture,
        transparent: true,
        // Tags are occluded by buildings (depthTest) but must not punch holes
        // in the fireworks drawn after them (no depthWrite).
        depthWrite: false,
      })
      const sprite = new Sprite(material)
      sprite.scale.set(TAG_WIDTH, TAG_HEIGHT, 1)
      sprite.visible = false
      sprite.renderOrder = 10
      list.push({
        sprite,
        canvas,
        context: canvas.getContext('2d'),
        texture,
        material,
        painted: null,
      })
    }
    return list
  }, [])

  useEffect(() => {
    return () => {
      for (const tag of tags) {
        tag.texture.dispose()
        tag.material.dispose()
      }
    }
  }, [tags])

  /*
   * With nobody else in the room (always, without a server) all 50 slots are
   * parked yet still drawn twice, main pass and shadow pass. Hide the avatars
   * until somebody is here -- after a few real draws, so the shader is already
   * compiled when the first player arrives.
   */
  const avatars = useRef<Group>(null)
  const drawn = useRef(0)

  /*
   * THE BODIES ARE PINNED TO THE WORLD, wherever this component is mounted.
   *
   * WHY: the room hands out positions in world metres, but Scene mounts this
   * component inside the group that carries the Veli cluster to Marine Drive
   * (VELI_TO_MARINE, about 1.7 km). Drawn in that group's frame every other
   * player's body stood 1.7 km from their name tag and nobody ever saw one --
   * the tags people do see are SocialLayer's, which is mounted in world space
   * for exactly this reason. Rather than depend on where a parent happens to
   * put us, the group holding the bodies cancels whatever its parent does
   * (`pinToWorld`, every frame), so a body is at the world position the room
   * gave, full stop.
   *
   * The sprite tags further down are deliberately NOT inside this group: they
   * are left exactly where they have always been, because pinned they would
   * draw a second name on top of the one SocialLayer already draws.
   */
  const bodies = useRef<Group>(null)

  useFrame(({ camera, clock }, rawDelta) => {
    const count = room.sample(views.current)
    // Clamped: a backgrounded tab must not fast-forward everyone's stride.
    const delta = Math.min(rawDelta, 0.1)
    // Riders on a moving trip boat: held to her deck as she is drawn this frame (`marine/trips/runtime`).
    settleRemoteRiders(views.current, count, delta)
    if (bodies.current !== null) pinToWorld(bodies.current)
    beachClock.time = clock.elapsedTime
    beginRemoteRiders()
    if (remote !== null) {
      remote.begin()
      camera.getWorldDirection(forward)
    }
    if (avatars.current) {
      drawn.current = Math.min(drawn.current + 1, 3)
      avatars.current.visible = drawn.current < 3 || count > 0
    }
    const time = clock.elapsedTime
    const camX = camera.position.x
    const camZ = camera.position.z

    const picks = tagPicks.current
    for (const pick of picks) {
      pick.index = -1
      pick.distanceSq = Infinity
    }

    // Visible players are packed into the low slots and the remainder parked,
    // so blocked and out-of-range players cost nothing but a skipped iteration.
    // `slot` therefore tracks instances used, while `index` tracks the sampled
    // view — the two diverge as soon as anyone is skipped, and the tag picks
    // below store the view index, not the slot.
    let slot = 0

    for (let index = 0; index < count && slot < ROOM_CAPACITY; index++) {
      const view = views.current[index]

      // A blocked player is neither heard nor seen. Checked before anything
      // else so no work is done on their behalf at all.
      if (blockedIds !== undefined && blockedIds.has(view.id)) continue

      const dx = view.x - camX
      const dz = view.z - camZ
      const distanceSq = dx * dx + dz * dz
      if (distanceSq > DRAW_DISTANCE_SQ) continue

      const ground = groundHeight === undefined ? PROMENADE_HEIGHT : groundHeight(view.x, view.z)

      if (remote !== null) {
        /*
         * The real figure. Scaled to the height the player sent, so the top of
         * its head is where the capsule's head was and the name tag below needs
         * no second formula. Skipped — but still animated — when it is behind
         * the camera, because these meshes cannot be frustum-culled (the shader
         * places every instance) and a figure is seven thousand triangles.
         */
        const heightCm = Math.min(MAX_HEIGHT_CM, Math.max(MIN_HEIGHT_CM, view.appearance[2]))
        const ahead =
          dx * forward.x + (ground - camera.position.y) * forward.y + dz * forward.z
        remote.place(
          view.id,
          view.person,
          view.x,
          ground,
          view.z,
          view.yaw,
          heightCm * 0.01,
          MOTION_OF[view.state] ?? 'idle',
          delta,
          ahead > BEHIND_CAMERA,
        )
        slot++
      } else {
        const body = bodyRefs.current[slot]
        const head = headRefs.current[slot]
        if (body === null || body === undefined || head === null || head === undefined) continue
        slot++

        const height = view.appearance[2] / HEIGHT_UNIT_CM

        // A small vertical bob sells walking without any skeletal animation —
        // the whole crowd is two instanced primitives, so this is the only motion
        // cue available and it costs one sine per avatar.
        const moving = view.state === STATE.WALK || view.state === STATE.RUN
        const bobSpeed = view.state === STATE.RUN ? 11 : 6
        const bobAmount = moving ? (view.state === STATE.RUN ? 0.07 : 0.04) : 0
        // Offset per avatar so fifty people do not bob in lockstep. The id is
        // base36; its code points make a cheap stable phase. `|| 0` guards the
        // short-id case, where charCodeAt returns NaN and would poison the
        // transform for the rest of the session.
        const phase = ((view.id.charCodeAt(0) || 0) + (view.id.charCodeAt(1) || 0) * 7) * 0.37
        const bob = bobAmount === 0 ? 0 : Math.abs(Math.sin(time * bobSpeed + phase)) * bobAmount
        // Cheering reads as a bounce on the spot — and so does a wave or a
        // dance, which a capsule has no arms or hips to do properly.
        const emoting =
          view.state === STATE.CHEER || view.state === STATE.WAVE || view.state === STATE.DANCE
        const cheer = emoting ? Math.abs(Math.sin(time * 5 + phase)) * 0.12 : 0

        body.position.set(view.x, ground + 0.7 * height + bob + cheer, view.z)
        body.rotation.y = view.yaw
        body.scale.set(1, height, 1)
        body.color.copy(pickColor(palette.cloth, view.appearance[0]))

        head.position.set(view.x, ground + 1.52 * height + bob + cheer, view.z)
        head.scale.setScalar(1)
        head.color.copy(pickColor(palette.skin, view.appearance[1]))
      }

      // Nearest-N insertion into a fixed array: cheaper than sorting and bounded
      // by MAX_TAGS regardless of how packed the room is.
      if (view.name.length > 0 && distanceSq <= TAG_DISTANCE_SQ) {
        let candidateIndex = index
        let candidateDistance = distanceSq
        for (let t = 0; t < MAX_TAGS; t++) {
          if (candidateDistance < picks[t].distanceSq) {
            const displacedIndex = picks[t].index
            const displacedDistance = picks[t].distanceSq
            picks[t].index = candidateIndex
            picks[t].distanceSq = candidateDistance
            if (displacedIndex === -1) break
            candidateIndex = displacedIndex
            candidateDistance = displacedDistance
          }
        }
      }
    }

    if (remote !== null) remote.end(delta)

    // Everything we did not fill this frame: park it below the sea bed. (With
    // the real figures mounted there are no capsules, and every ref is null.)
    for (let parked = slot; parked < ROOM_CAPACITY; parked++) {
      const body = bodyRefs.current[parked]
      const head = headRefs.current[parked]
      if (body === null || body === undefined || head === null || head === undefined) continue
      body.position.y = PARKED_Y
      head.position.y = PARKED_Y
      body.scale.setScalar(PARKED_SCALE)
      head.scale.setScalar(PARKED_SCALE)
    }

    for (let t = 0; t < MAX_TAGS; t++) {
      const tag = tags[t]
      const pick = picks[t]
      if (pick.index === -1) {
        tag.sprite.visible = false
        continue
      }
      const view = views.current[pick.index]
      if (tag.painted !== view.name) paintTag(tag, view.name)
      const height = view.appearance[2] / HEIGHT_UNIT_CM
      const ground = groundHeight === undefined ? PROMENADE_HEIGHT : groundHeight(view.x, view.z)
      tag.sprite.position.set(view.x, ground + 1.52 * height + 0.42, view.z)
      // Fade out over the last few metres of range so tags do not pop.
      const distance = Math.sqrt(pick.distanceSq)
      tag.material.opacity = Math.min(1, Math.max(0, (TAG_DISTANCE - distance) / 6))
      tag.sprite.visible = true
    }
  })

  return (
    <group>
      <group ref={bodies} matrixAutoUpdate={false}>
        {remote !== null ? (
          // Real people. A primitive, so React neither builds nor disposes it:
          // the effect above owns its lifetime.
          <primitive object={remote.group} />
        ) : (
          <group ref={avatars}>
            {/* Bodies — one draw call. Same capsule as the ambient crowd. No
                castShadow: the shadow map is static (grade/StaticShadows.tsx)
                and a walking player would leave theirs behind. */}
            <BodyInstances limit={ROOM_CAPACITY} frustumCulled={false}>
              <capsuleGeometry args={[0.17, 1.05, 4, 8]} />
              <meshStandardMaterial roughness={0.75} />
              {slots.map((slot) => (
                <BodyInstance
                  key={`body-${slot}`}
                  ref={(instance) => {
                    bodyRefs.current[slot] = instance
                  }}
                  position={[0, PARKED_Y, 0]}
                  scale={PARKED_SCALE}
                />
              ))}
            </BodyInstances>

            {/* Heads — one draw call. */}
            <HeadInstances limit={ROOM_CAPACITY} frustumCulled={false}>
              <sphereGeometry args={[0.17, 10, 8]} />
              <meshStandardMaterial roughness={0.8} />
              {slots.map((slot) => (
                <HeadInstance
                  key={`head-${slot}`}
                  ref={(instance) => {
                    headRefs.current[slot] = instance
                  }}
                  position={[0, PARKED_Y, 0]}
                  scale={PARKED_SCALE}
                />
              ))}
            </HeadInstances>
          </group>
        )}
      </group>

      {/* Name tags. Sprites rather than drei <Text>: no SDF atlas, no troika
          worker, and the texture is a 256x64 canvas drawn once per name. */}
      {tags.map((tag, i) => (
        <primitive key={`tag-${i}`} object={tag.sprite} />
      ))}
    </group>
  )
}
