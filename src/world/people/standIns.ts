/**
 * Real people who stay where they are put: a vendor behind a counter, a queue,
 * a band on a deck, a DJ at his console.
 *
 * The walking crowd has a simulation to read (`crowdBridge.ts`) and the visitor
 * has a controller (`realPlayer.ts`). These people have neither. Each is a spot
 * in somebody's own frame, a heading, and "what they are doing", so this is the
 * smallest thing that turns that into a figure in `PeopleCrowd`:
 *
 *     const set = new StandIns(people, { pick: adultsOnly, capacityPerAvatar: 6 })
 *     const who = set.cast(k)               // once, per person
 *     …each frame…
 *     set.begin()
 *     if (near) set.place(who, x, y, z, yaw, 'talk', time)
 *     set.end()
 *     <primitive object={set.group} />      // in the SAME group the old figure is in
 *
 * FRAMES. This file knows no frame at all. `place` takes whatever coordinates
 * the figure it replaces was given, and the group must be mounted where that
 * figure's group is mounted. That is the whole contract, and it is why there is
 * one `StandIns` per parent group and not one for the whole world.
 *
 * COST. A `StandIns` is built from a SUBSET of the avatar types (`pick`), and
 * every type nobody is wearing this frame is switched off outright, so it costs
 * one draw call per type in use plus one for the contact shadows, and nothing
 * at all while nobody is near. Callers decide who is near; `STAND_IN_RADIUS` is
 * the same distance the walking crowd stops at.
 */

import { Color, type Group, type InstancedMesh } from 'three'
import { rowAt, type Avatar, type ClipRows, type People, type Sex } from './assets'
import { PeopleCrowd } from './PeopleCrowd'

/** Nobody further than this from the camera is worth a real body, metres. */
export const STAND_IN_RADIUS = 34
/** Seconds one clip takes to blend into the next. */
export const BLEND_SECONDS = 0.35
/** A person not drawn for this long snaps to their clip instead of blending. */
const STALE_SECONDS = 0.5

/** Deterministic 0..1 from a seed and a salt. */
export function hash01(seed: number, salt: number): number {
  const v = Math.sin(seed * 12.9898 + salt * 78.233) * 43758.5453
  return v - Math.floor(v)
}

/**
 * The floor-level glow the walking crowd wears at night, so a real vendor and
 * a real passer-by standing side by side are lit alike. The numbers are
 * `CrowdInstances`' `nightFill`, and `lift` is for people who stand somewhere
 * the scene has no light for (under a tarpaulin lit by bulbs that are sprites).
 */
export function nightFill(night: number, out: Color, lift = 1): Color {
  return out.set('#2b2219').multiplyScalar((0.38 + 0.62 * night) * lift)
}

/** One standing person: who they are, and where their clip has got to. */
export interface StandIn {
  /** Index into the set's own avatars. */
  avatar: number
  /** 1 is the avatar's own height. */
  scale: number
  tintR: number
  tintG: number
  tintB: number
  /** 0..1: where in a looping clip this person starts, so nobody is in step. */
  phase: number
  /** The clip being shown, the one it is blending out of, and since when. */
  clip: ClipRows | null
  from: ClipRows | null
  switchedAt: number
  /** Playhead of `from` at the moment of the switch, so it carries on moving. */
  fromTime: number
  /** Playhead of `clip` when last drawn. */
  clipTime: number
  lastSeen: number
}

export interface StandInOptions {
  /** Which avatar types this set may wear. Default: every adult. */
  pick?: (avatar: Avatar) => boolean
  /** Most people wearing one avatar type at once. */
  capacityPerAvatar?: number
}

export interface CastOptions {
  /** Standing height in metres. Default: 1.56 to 1.76, by seed and sex. */
  height?: number
  sex?: Sex
  /** Exact avatar id to wear, when the caller has a reason to choose. */
  id?: string
}

const isAdult = (avatar: Avatar): boolean => !avatar.child

/**
 * Choose one adult figure for a named part (the DJ, the singer).
 *
 * The roster in `public/people` is not fixed -- figures are added and swapped
 * as better ones are converted -- so a part asks for the look it would like
 * (`prefer`, avatar ids, best first) and takes the nearest thing that exists:
 * a preferred figure nobody else has, else anybody of the right sex nobody
 * else has, else anybody free, else anybody. It never fails while there is one
 * avatar, and it adds what it chose to `taken`.
 */
export function chooseAvatar(
  people: People,
  sex: Sex,
  prefer: readonly string[],
  taken: Set<string> = new Set(),
): Avatar {
  const adults = people.avatars.filter(isAdult)
  const pool = adults.length > 0 ? adults : people.avatars
  const free = pool.filter((avatar) => !taken.has(avatar.id))
  let chosen: Avatar | undefined
  for (const id of prefer) {
    chosen = free.find((avatar) => avatar.id === id)
    if (chosen) break
  }
  chosen ??= free.find((avatar) => avatar.sex === sex) ?? free[0] ?? pool[0]
  taken.add(chosen.id)
  return chosen
}

export class StandIns {
  readonly crowd: PeopleCrowd
  readonly avatars: readonly Avatar[]
  private placed = 0
  private readonly fill = new Color()

  constructor(people: People, options: StandInOptions = {}) {
    const pick = options.pick ?? isAdult
    let avatars = people.avatars.filter(pick)
    if (avatars.length === 0) avatars = people.avatars
    this.avatars = avatars
    // PeopleCrowd builds one mesh per avatar it is GIVEN, so handing it only
    // the types this set wears is what keeps a DJ at one mesh and not thirteen.
    this.crowd = new PeopleCrowd(
      { avatars, clipNames: people.clipNames },
      options.capacityPerAvatar ?? 4,
    )
    this.crowd.group.name = 'people:stand-ins'
    this.hideUnused()
  }

  get group(): Group {
    return this.crowd.group
  }

  /** How many people the last `begin`…`end` put in the buffers. */
  get count(): number {
    return this.placed
  }

  /**
   * Choose a body for person number `key`.
   *
   * Keys that are close together get DIFFERENT avatar types: the type is
   * `key * stride` round the pool with a stride coprime to its size, so any run
   * of consecutive keys as long as the pool is all different people. Number
   * neighbours consecutively and nobody stands next to their own copy.
   */
  cast(key: number, options: CastOptions = {}): StandIn {
    let pool: number[] = []
    if (options.id !== undefined) {
      const exact = this.avatars.findIndex((avatar) => avatar.id === options.id)
      if (exact >= 0) pool = [exact]
    }
    if (pool.length === 0) {
      this.avatars.forEach((avatar, i) => {
        if (options.sex === undefined || avatar.sex === options.sex) pool.push(i)
      })
    }
    if (pool.length === 0) pool = this.avatars.map((_unused, i) => i)

    const index = pool[(Math.abs(Math.round(key)) * strideFor(pool.length)) % pool.length]
    const avatar = this.avatars[index]
    const height =
      options.height ?? (avatar.sex === 'f' ? 1.53 : 1.62) + 0.14 * hash01(key, 21)

    // The shade the walking crowd gives each person, for the same reason: two
    // people wearing one figure should not be the same picture.
    const shade = 0.82 + 0.18 * hash01(key, 10)
    const warm = 0.94 + 0.06 * hash01(key, 11)
    return {
      avatar: index,
      scale: Math.min(1.08, Math.max(0.8, height / avatar.height)),
      tintR: shade,
      tintG: shade * warm,
      tintB: shade * warm * warm,
      phase: hash01(key, 9),
      clip: null,
      from: null,
      switchedAt: 0,
      fromTime: 0,
      clipTime: 0,
      lastSeen: -Infinity,
    }
  }

  /** The clip a person would be shown with, or null if their avatar lacks it. */
  clipOf(who: StandIn, name: string): ClipRows | null {
    const clips = this.avatars[who.avatar].clips
    return clips.get(name) ?? clips.get('idle') ?? null
  }

  /** The night glow; see `nightFill`. */
  setFill(night: number, lift = 1): void {
    this.crowd.setFill(nightFill(night, this.fill, lift))
  }

  begin(): void {
    this.crowd.begin()
    this.placed = 0
  }

  /**
   * Stand one person at a spot, doing `clipName`.
   *
   * @param yaw      rotation about +y in the caller's frame; 0 faces +z
   * @param now      seconds on any clock that only runs forwards
   * @param playhead where in the clip to be, seconds. Leave it out for a clip
   *                 that just loops (an idle, a dance): it then runs on `now`
   *                 from this person's own starting point. Pass 'start' for a
   *                 clip that should begin at its first frame when it comes on
   *                 (a wave), or a number to drive it yourself (a walk whose
   *                 feet must match the ground covered).
   * @returns false when the avatar type is full or lacks the clip: draw the
   *          old figure instead.
   */
  place(
    who: StandIn,
    x: number,
    y: number,
    z: number,
    yaw: number,
    clipName: string,
    now: number,
    playhead?: number | 'start',
  ): boolean {
    const next = this.clipOf(who, clipName)
    if (next === null) return false

    const stale = now - who.lastSeen > STALE_SECONDS || now < who.lastSeen
    if (who.clip === null || stale) {
      who.clip = next
      who.from = null
      who.switchedAt = now - BLEND_SECONDS
    } else if (who.clip !== next) {
      who.from = who.clip
      who.fromTime = who.clipTime
      who.clip = next
      who.switchedAt = now
    }
    who.lastSeen = now

    const sinceSwitch = now - who.switchedAt
    const time =
      playhead === undefined
        ? now + who.phase * next.duration
        : playhead === 'start'
          ? Math.max(0, sinceSwitch)
          : playhead
    who.clipTime = time
    const row = rowAt(next, time)

    let ok: boolean
    if (who.from !== null && sinceSwitch < BLEND_SECONDS) {
      const t = Math.max(0, sinceSwitch / BLEND_SECONDS)
      ok = this.crowd.add(
        who.avatar,
        x,
        y,
        z,
        yaw,
        who.scale,
        rowAt(who.from, who.fromTime + sinceSwitch),
        row,
        t * t * (3 - 2 * t),
        who.tintR,
        who.tintG,
        who.tintB,
      )
    } else {
      who.from = null
      ok = this.crowd.add(
        who.avatar,
        x,
        y,
        z,
        yaw,
        who.scale,
        row,
        row,
        0,
        who.tintR,
        who.tintG,
        who.tintB,
      )
    }
    if (ok) this.placed++
    return ok
  }

  end(): void {
    this.crowd.end()
    this.hideUnused()
  }

  /**
   * Switch off every mesh nobody is wearing. An instanced mesh with a count of
   * zero already issues no draw call, but while it is visible the renderer
   * still walks it, sorts it and uploads its vertex buffers; hidden, an unused
   * avatar type costs nothing on the GPU until somebody near needs it.
   */
  private hideUnused(): void {
    const children = this.crowd.group.children
    for (let i = 0; i < children.length; i++) {
      const mesh = children[i] as InstancedMesh
      mesh.visible = mesh.count > 0
    }
  }

  /** Instances per mesh, in the order `avatars` lists them. For tests. */
  counts(): number[] {
    return this.avatars.map((_unused, i) => (this.crowd.group.children[i] as InstancedMesh).count)
  }

  dispose(): void {
    this.crowd.dispose()
  }
}

/** A step round a pool of `n` that visits every member before repeating. */
function strideFor(n: number): number {
  if (n <= 2) return 1
  for (const candidate of [4, 3, 5, 7, 2]) {
    if (candidate < n && gcd(candidate, n) === 1) return candidate
  }
  return 1
}

function gcd(a: number, b: number): number {
  while (b !== 0) [a, b] = [b, a % b]
  return a
}

/** Squared distance on the ground, for the "is this person near" test. */
export function groundDistanceSq(x: number, z: number, camX: number, camZ: number): number {
  const dx = x - camX
  const dz = z - camZ
  return dx * dx + dz * dz
}
