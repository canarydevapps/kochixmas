/**
 * Everyone else in the room, as real people.
 *
 * ONE `PeopleCrowd` for all of them — a mesh per figure type, an instance per
 * player — so fifty friends cost at most thirteen draw calls and one for their
 * contact shadows, and a room of three costs three and one.
 *
 * What arrives over the network for a player is thin: where they are ten times
 * a second, which way they face, and a pose code. This file turns that into a
 * person: which figure (the one they chose, or a stable pick from their id),
 * which motion-capture clip, and how fast to play it so the feet match the
 * ground actually covered.
 *
 * It knows nothing about the network or React. `RemotePlayers.tsx` owns the
 * sampling, the name tags and the fallback figure, and calls:
 *
 *     remote.begin()
 *     remote.place(id, person, x, y, z, heading, heightM, motion, dt, draw)
 *     …
 *     remote.end(dt)
 */

import type { Group, InstancedMesh } from 'three'
import type { People } from './assets'
import { ClipBlend, gaitRate, sprintLean } from './clipBlend'
import { applyBite, carryClipFor, carryFor } from './carryClips'
import { noteBody, standClipFor } from './handBone'
import { PeopleCrowd } from './PeopleCrowd'
import { playPoseMix, type MixRows } from './poseMix'
import { resolvePlayerAvatar, type PoseOverride } from './realPlayer'

/** What a remote player is doing, in this file's own words so it does not
 *  import the wire protocol. `RemotePlayers.tsx` maps pose codes onto it. */
export type RemoteMotion = 'idle' | 'walk' | 'run' | 'cheer' | 'wave' | 'dance'

/**
 * Speeds, m/s. The pose code says what the sender's controller was doing; the
 * speed measured here says what the drawn body is doing, a render-delay later
 * and smoothed. The clip follows the measured speed, because that is what the
 * feet have to agree with, and takes the pose code as the tie-break.
 */
const START_MOVING = 0.3
const STOP_MOVING = 0.12
/** The stroll was captured at 0.7-0.9 m/s and the walk at 1.3-1.4. */
const STROLL_BELOW = 0.9
const STROLL_UNTIL = 1.05
/** The run was captured at about 3.1. */
const RUN_ABOVE = 2.7
const RUN_ABOVE_WHEN_RUNNING = 2.0

/** A step longer than this in one frame is a teleport (a respawn, a snap in
 *  the interpolator), not a sprint: it says nothing about speed. */
const TELEPORT_METRES = 3
/** How quickly the measured speed follows the instantaneous one, per second. */
const SPEED_FOLLOW = 8
/** Nobody is drawn moving faster than this, whatever the samples say. Above
 *  the 13.5 m/s player sprint (`avatar/speed.ts`) with room for the downhill
 *  bonus, so a sprinting remote's stride and lean keep up with their body. */
const MAX_SPEED = 18
/** Somebody not placed for this long has their playhead dropped, so they come
 *  back standing in their clip instead of blending out of a stale one. */
const STALE_SECONDS = 0.5
/** Somebody not placed for this long has left (or been blocked): forget them. */
const GONE_SECONDS = 10

const STAND_CLIP: Record<RemoteMotion, string> = {
  idle: 'idle',
  // A walk or run code with no ground being covered is somebody standing:
  // the interpolator is holding their last pose, or they have just stopped.
  walk: 'idle',
  run: 'idle',
  cheer: 'cheer',
  wave: 'wave',
  dance: 'dance',
}

function isGait(clip: string | null): boolean {
  return clip === 'stroll' || clip === 'walk' || clip === 'run'
}

/**
 * The clip a remote player is shown with.
 *
 * @param motion  the pose their client reported
 * @param speed   their measured ground speed, m/s
 * @param current the clip they are in now, for hysteresis, or null
 */
export function remoteClip(motion: RemoteMotion, speed: number, current: string | null): string {
  const moving = speed > (isGait(current) ? STOP_MOVING : START_MOVING)
  // An emote is done standing; somebody walking has stopped waving.
  if (!moving) return STAND_CLIP[motion]

  const running = current === 'run' || motion === 'run'
  if (speed > (running ? RUN_ABOVE_WHEN_RUNNING : RUN_ABOVE)) return 'run'
  if (speed < (current === 'stroll' ? STROLL_UNTIL : STROLL_BELOW)) return 'stroll'
  return 'walk'
}

interface Person {
  /** Index of the figure they wear, and what it was resolved from. */
  avatar: number
  person: string | null
  playhead: ClipBlend
  /** A pose's second clip (treading into swimming...): poseMix.ts. */
  mixHead: ClipBlend
  clipName: string | null
  x: number
  z: number
  speed: number
  /** Whether `x`/`z` hold a previous position to measure speed against. */
  tracked: boolean
  /** Seconds since `place` was last called for them. */
  unseen: number
  /** The frame `place` was last called for them on. */
  seenFrame: number
}

export class RemotePeople {
  private readonly crowd: PeopleCrowd
  private readonly people: People
  private readonly known = new Map<string, Person>()
  private placed = 0
  private readonly rows: MixRows = { rowA: 0, rowB: 0, blend: 0 }
  private frame = 0
  /**
   * Asked once per placed player for a whole-body pose override (swimming,
   * lying in a swim ring or on a lounger), from where they are and their pose
   * code. Null (the default) draws everyone walking. Set by RemotePlayers.
   */
  bodyPose:
    | ((x: number, z: number, motion: RemoteMotion, heading: number, speed: number, heightM: number) => PoseOverride | null)
    | null = null

  /**
   * @param capacity most players in a room. Every one of them may choose the
   *                 same figure, so this is the capacity of EACH figure type.
   */
  constructor(people: People, capacity: number) {
    this.people = people
    this.crowd = new PeopleCrowd(people, Math.max(1, capacity))
    this.crowd.group.name = 'people:remote'
    this.hideUnused()
  }

  get group(): Group {
    return this.crowd.group
  }

  /** How many people the last `begin`…`end` drew. */
  get count(): number {
    return this.placed
  }

  /** The figure a player is being drawn as, or null if they have not been
   *  placed. For tests and for the debug handle. */
  avatarIdOf(id: string): string | null {
    const who = this.known.get(id)
    return who === undefined ? null : this.people.avatars[who.avatar].id
  }

  /** The clip a player is in, or null. For tests and for the debug handle. */
  clipOf(id: string): string | null {
    return this.known.get(id)?.clipName ?? null
  }

  begin(): void {
    this.crowd.begin()
    this.placed = 0
  }

  /**
   * One player, this frame.
   *
   * @param id      their player id: the key their playhead is kept under, and
   *                what a figure is picked from when `person` names none
   * @param person  the figure they chose, or null
   * @param heading their heading as the wire carries it: 0 looks north (-z)
   * @param heightM how tall they stand, metres
   * @param delta   seconds since the last frame
   * @param draw    false to keep their playhead moving without drawing them
   *                (behind the camera): they are then where they should be,
   *                mid-stride, the moment they come into view
   * @returns false if they should have been drawn and could not be
   */
  place(
    id: string,
    person: string | null,
    x: number,
    y: number,
    z: number,
    heading: number,
    heightM: number,
    motion: RemoteMotion,
    delta: number,
    draw = true,
  ): boolean {
    let who = this.known.get(id)
    if (who === undefined) {
      who = {
        avatar: resolvePlayerAvatar(this.people, person, id),
        person,
        playhead: new ClipBlend(),
        mixHead: new ClipBlend(),
        clipName: null,
        x,
        z,
        speed: 0,
        tracked: false,
        unseen: 0,
        seenFrame: this.frame,
      }
      this.known.set(id, who)
    } else if (who.person !== person) {
      // Their record arrived after their first movement, or they came back as
      // somebody else. A different body cannot blend out of the old one's clip.
      who.avatar = resolvePlayerAvatar(this.people, person, id)
      who.person = person
      who.playhead.reset()
      who.mixHead.reset()
      who.clipName = null
    }

    if (who.unseen > STALE_SECONDS) {
      who.playhead.reset()
      who.mixHead.reset()
      who.clipName = null
      who.tracked = false
      who.speed = 0
    }
    who.unseen = 0
    who.seenFrame = this.frame

    // Ground speed, from how far the drawn position actually moved.
    if (who.tracked && delta > 0) {
      const step = Math.hypot(x - who.x, z - who.z)
      if (step < TELEPORT_METRES) {
        const instant = Math.min(MAX_SPEED, step / delta)
        who.speed += (instant - who.speed) * Math.min(1, delta * SPEED_FOLLOW)
      }
    }
    who.x = x
    who.z = z
    who.tracked = true

    const avatar = this.people.avatars[who.avatar]
    // A whole-body pose where their position calls for one (swimming, a swim
    // ring, a lounger: `beach/swim.ts`). It moves the figure off (x, y, z).
    const pose = this.bodyPose !== null ? this.bodyPose(x, z, motion, heading, who.speed, heightM) : null
    if (pose !== null) {
      x = pose.x
      y = pose.y
      z = pose.z
      heading = pose.heading
    }
    let clipName = pose !== null ? pose.clip : remoteClip(motion, who.speed, who.clipName)
    // Standing still, the idle can be swapped (holding food): handBone.ts.
    if (clipName === 'idle' && pose === null) {
      const stand = standClipFor(id)
      if (stand !== null && avatar.clips.has(stand)) clipName = stand
    }
    const plain = avatar.clips.get(clipName) ?? avatar.clips.get('idle')
    if (plain === undefined) return false
    who.clipName = clipName
    // Something in hand (food): the same gait, idle or sit with the right arm
    // up holding it, and now and then a bite (carryClips.ts).
    const carry = carryFor(id)
    const clip = (carry >= 0 ? carryClipFor(avatar.clips, plain.name) : undefined) ?? plain

    const scale = heightM / avatar.height
    who.playhead.play(clip, pose !== null && pose.gait !== true ? pose.rate : gaitRate(clip, who.speed, scale), delta)
    if (carry > 0) applyBite(avatar.clips, who.playhead, carry)
    const rows = playPoseMix(avatar.clips, who.playhead, who.mixHead, pose, delta, this.rows)
    if (!draw) return true

    const lean = pose !== null ? pose.pitch : clipName === 'run' ? sprintLean(who.speed) : 0
    // The figure faces +z at yaw 0; a heading of 0 faces -z.
    const ok = this.crowd.add(
      who.avatar,
      x,
      y,
      z,
      heading + Math.PI,
      scale,
      rows.rowA,
      rows.rowB,
      rows.blend,
      1,
      1,
      1,
      lean,
    )
    if (ok) this.placed++
    // For anything held in the hand: handBone.ts.
    if (ok) {
      const p = rows
      noteBody(id, avatar, this.crowd.group, x, y, z, heading + Math.PI, scale, p.rowA, p.rowB, p.blend, lean)
    }
    return ok
  }

  /** Finish the frame, and forget whoever has left. */
  end(delta: number): void {
    this.crowd.end()
    this.hideUnused()
    for (const [id, who] of this.known) {
      if (who.seenFrame === this.frame) continue
      who.unseen += delta
      if (who.unseen > GONE_SECONDS) this.known.delete(id)
    }
    this.frame++
  }

  dispose(): void {
    this.crowd.dispose()
    this.known.clear()
  }

  /**
   * Switch off every mesh nobody is wearing. An instanced mesh with a count of
   * zero issues no draw call, but while it is visible the renderer still walks
   * it and binds its material and textures; hidden, a figure nobody chose
   * costs nothing.
   */
  private hideUnused(): void {
    const children = this.crowd.group.children
    for (let i = 0; i < children.length; i++) {
      const mesh = children[i] as InstancedMesh
      mesh.visible = mesh.count > 0
    }
  }
}
