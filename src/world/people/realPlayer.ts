/**
 * The visitor's own body, as a real person.
 *
 * The third-person controller already decides everything that matters — where
 * the feet are, which way the body faces, how fast it is moving and which
 * emote is playing. This takes exactly that and shows one Rocketbox figure
 * doing it, through the same instanced renderer the crowd uses (a crowd of one
 * costs one draw call and no skeleton).
 *
 * The code-built body is not removed: the controller still poses it every
 * frame because the foot-plant audio, the camera and anything riding a joint
 * read from it. It is simply not drawn while this is.
 */

import type { Group } from 'three'
import type { People } from './assets'
import { ClipBlend, gaitRate, sprintLean } from './clipBlend'
import { applyBite, carryClipFor, carryFor } from './carryClips'
import { LOCAL_BODY, noteBody, standClipFor } from './handBone'
import { PeopleCrowd } from './PeopleCrowd'
import { playPoseMix, type MixRows, type PoseMixRequest } from './poseMix'

/** The states the controller reports. Kept as a string so this file does not
 *  import from the avatar module (which imports from here). */
export type PlayerMotion = 'idle' | 'walk' | 'jog' | 'wave' | 'dance' | 'cheer'

const CLIP_OF: Record<PlayerMotion, string> = {
  idle: 'idle',
  walk: 'walk',
  jog: 'run',
  wave: 'wave',
  dance: 'dance',
  cheer: 'cheer',
}

/**
 * Stable pick of a figure from a key, for a body nobody chose: a visitor whose
 * appearance names no person, a remote player whose client sent none. Adults
 * only — nobody is made a child by a hash.
 */
export function pickPlayerAvatar(people: People, key: string): number {
  let h = 2166136261
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  const adults = people.avatars.map((avatar, i) => (avatar.child ? -1 : i)).filter((i) => i >= 0)
  const pool = adults.length > 0 ? adults : people.avatars.map((_, i) => i)
  return pool[(h >>> 0) % pool.length]
}

/**
 * The figure to draw somebody as: the person they chose when that person has
 * loaded, otherwise the stable pick from `fallbackKey`.
 *
 * `person` is whatever was stored or sent, so it is matched against the figures
 * that actually exist and never trusted to be one of them.
 */
export function resolvePlayerAvatar(
  people: People,
  person: string | null | undefined,
  fallbackKey: string,
): number {
  if (typeof person === 'string' && person.length > 0) {
    const index = people.avatars.findIndex((avatar) => avatar.id === person)
    if (index >= 0) return index
  }
  return pickPlayerAvatar(people, fallbackKey)
}

/**
 * A whole-body pose that replaces the plain walk: which clip at what rate,
 * where the figure's feet go and how far it leans. `beach/swim.ts` makes
 * these (`BeachPose` satisfies this shape); kept structural so this file does
 * not import the beach.
 */
export type PoseOverride = PoseMixRequest & {
  clip: string
  rate: number
  /** Play `clip` at the gait rate for the ground speed instead of `rate` (wading). */
  gait?: boolean
  /** Lean about the feet, radians: + forward, - back. */
  pitch: number
  heading: number
  x: number
  y: number
  z: number
}

export class RealPlayer {
  private readonly crowd: PeopleCrowd
  private readonly people: People
  private readonly avatarIndex: number
  private readonly playhead = new ClipBlend()
  /** A pose's second clip (treading into the crawl...): poseMix.ts. */
  private readonly mixHead = new ClipBlend()
  private readonly rows: MixRows = { rowA: 0, rowB: 0, blend: 0 }

  constructor(people: People, avatarIndex: number) {
    this.people = people
    this.avatarIndex = avatarIndex
    // PeopleCrowd builds one mesh per avatar it is GIVEN. Handing it only the
    // one this visitor wears keeps their body at a single mesh; given all of
    // them it would carry twelve more that are walked every frame for nothing.
    this.crowd = new PeopleCrowd(
      { avatars: [people.avatars[avatarIndex]], clipNames: people.clipNames },
      1,
    )
    this.crowd.group.name = 'people:player'
  }

  get group(): Group {
    return this.crowd.group
  }

  /** The id of the figure being drawn. */
  get avatarId(): string {
    return this.people.avatars[this.avatarIndex].id
  }

  /**
   * @param heading the controller's heading: 0 looks north (-z), as a camera yaw
   * @param height  the visitor's chosen height in metres
   * @param speed   ground speed in m/s
   * @param pose    a whole-body override (swimming, lying in a swim ring or on
   *                a lounger: `beach/swim.ts`), or null to draw `motion`
   */
  update(
    x: number,
    y: number,
    z: number,
    heading: number,
    height: number,
    motion: PlayerMotion,
    speed: number,
    delta: number,
    pose: PoseOverride | null = null,
  ): void {
    const avatar = this.people.avatars[this.avatarIndex]
    // Standing still, the idle can be swapped (holding food): handBone.ts.
    const stand = motion === 'idle' && pose === null ? standClipFor(LOCAL_BODY) : null
    const plain =
      (pose !== null ? avatar.clips.get(pose.clip) : undefined) ??
      (stand !== null ? avatar.clips.get(stand) : undefined) ??
      avatar.clips.get(CLIP_OF[motion]) ??
      avatar.clips.get('idle')
    if (!plain) return
    // Something in hand (food): the same gait, idle or sit with the right arm
    // up holding it, and now and then a bite (carryClips.ts).
    const carry = carryFor(LOCAL_BODY)
    const next = (carry >= 0 ? carryClipFor(avatar.clips, plain.name) : undefined) ?? plain
    const scale = height / avatar.height

    // A gait is played at the rate that makes its captured ground speed match
    // the speed the body is really moving at, so the feet do not slide.
    const playhead = this.playhead
    playhead.play(next, pose !== null && pose.gait !== true ? pose.rate : gaitRate(next, speed, scale), delta)
    if (carry > 0) applyBite(avatar.clips, playhead, carry)
    // A second clip mixed in (treading into swimming, wading into treading).
    const p = playPoseMix(avatar.clips, playhead, this.mixHead, pose, delta, this.rows)
    if (pose !== null) {
      x = pose.x
      y = pose.y
      z = pose.z
      heading = pose.heading
    }

    // The figure faces +z at yaw 0; the controller's heading 0 faces -z.
    const yaw = heading + Math.PI
    this.crowd.begin()
    // Slot 0: this crowd was built from the one avatar.
    const lean = pose !== null ? pose.pitch : motion === 'jog' ? sprintLean(speed) : 0
    this.crowd.add(0, x, y, z, yaw, scale, p.rowA, p.rowB, p.blend, 1, 1, 1, lean)
    this.crowd.end()
    // For anything held in the hand: handBone.ts.
    noteBody(LOCAL_BODY, avatar, this.crowd.group, x, y, z, yaw, scale, p.rowA, p.rowB, p.blend, lean)
  }

  dispose(): void {
    this.crowd.dispose()
  }
}
