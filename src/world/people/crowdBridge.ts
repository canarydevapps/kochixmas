/**
 * The seam between the crowd simulation and the real-people renderer.
 *
 * The simulation (src/world/crowd) already knows everything about a festival-
 * goer that matters: where they stand, which way they face, how fast they are
 * moving and what they are doing. This file turns that into "which real person,
 * which motion-capture clip, how far through it" and hands it to PeopleCrowd.
 *
 * WHO GETS A REAL BODY. Only the people near the camera. A real figure is about
 * 7,000 triangles; the code-built one it replaces is a few hundred, and past
 * twenty-odd metres the two are the same handful of pixels. So the nearest
 * people are real and everyone further out stays as they were. The cut-off is a
 * radius that is nudged every frame to hold the number of real people at a
 * budget, the same way the crowd already rations its fully-posed figures: a
 * packed dance floor pulls the radius in, an empty lawn lets it out.
 */

import type { Color } from 'three'
import type { Agent } from '../crowd/behaviours'
import type { Behaviour } from '../crowd/gait'
import { rowAt, type ClipRows, type People } from './assets'
import { PeopleCrowd } from './PeopleCrowd'
import { crowdCheerClip } from '../midnight/crowdCheer'
import { midnightBus } from '../pappanji/midnightSequence'

/** Most real people drawn at once. */
// 2026-12-24: cut by 90% (72 -> 7) at the owner's request, for lag. The
// realistic figures are the most expensive thing in the crowd; the rest of
// the near crowd falls back to the built figures.
export const REAL_BUDGET = 7
/** Nobody further than this from the camera is drawn as a real person, metres. */
export const REAL_RADIUS_MAX = 34
/** Whoever is this close is real whatever the budget says, metres. */
export const REAL_RADIUS_MIN = 7
/** Seconds one clip takes to blend into the next. */
const BLEND_SECONDS = 0.35
/** Chair height the sitting clip was captured on, metres, for a 1.8 m figure. */
const CLIP_SEAT = 0.46
/** How much one person's height may stretch or squash the avatar they wear. */
const MIN_SCALE = 0.55
const MAX_SCALE = 1.08

/** Deterministic 0..1 from a seed and a salt. */
function hash(seed: number, salt: number): number {
  const v = Math.sin(seed * 12.9898 + salt * 78.233) * 43758.5453
  return v - Math.floor(v)
}

const DANCES = ['dance', 'dance2', 'dance3', 'cheer', 'dance', 'cheer2', 'dance2', 'clap'] as const

/**
 * The clip a behaviour is shown with. `speed` picks the gait; `seed` spreads
 * the standing behaviours over their variants so a row of people is not a row
 * of copies.
 */
export function clipFor(behaviour: Behaviour, speed: number, seed: number, intensity: number): string | null {
  // Midnight: everyone who is standing still throws their arms up together and
  // drops out one by one as the cheer fades (see midnight/crowdCheer.ts).
  // Walkers keep walking: a cheer clip on a moving body would skate.
  if (behaviour !== 'walk' && behaviour !== 'sit') {
    const cheer = crowdCheerClip(seed, midnightBus.state.cheer)
    if (cheer !== null) return cheer
  }
  switch (behaviour) {
    case 'walk':
      if (speed < 0.95) return 'stroll'
      return speed < 2.3 ? 'walk' : 'run'
    case 'idle':
      return hash(seed, 1) < 0.5 ? 'idle' : 'idle2'
    case 'watch':
      return hash(seed, 2) < 0.7 ? 'idle2' : 'idle'
    case 'selfie':
    case 'filming':
      return 'photo'
    case 'sit':
      return 'sit'
    case 'eat':
      return hash(seed, 3) < 0.5 ? 'phone' : 'idle2'
    case 'bargain':
    case 'chat': {
      const r = hash(seed, 4)
      return r < 0.6 ? 'talk' : r < 0.8 ? 'laugh' : 'idle'
    }
    case 'sparkler':
      return 'wave'
    case 'dance':
      // The front of the floor, where the intensity is, has its hands up.
      if (intensity > 0.8 && hash(seed, 5) < 0.45) return 'cheer'
      return DANCES[Math.floor(hash(seed, 6) * DANCES.length)]
    // A child on somebody's shoulders, or carried: no clip sits a figure there.
    case 'shoulderRide':
    case 'carried':
      return null
  }
}

export class RealCrowd {
  readonly crowd: PeopleCrowd
  private readonly people: People
  /** Avatar type per agent, or -1 until chosen. */
  private readonly avatarOf: Int16Array
  private readonly version: Int32Array
  /** Current and previous clip per agent, as rows info. */
  private readonly clip: (ClipRows | null)[]
  private readonly previous: (ClipRows | null)[]
  private readonly time: Float32Array
  private readonly previousTime: Float32Array
  private readonly blend: Float32Array
  private readonly men: number[] = []
  private readonly women: number[] = []
  private readonly boys: number[] = []
  private readonly girls: number[] = []
  private radius = REAL_RADIUS_MAX * 0.6
  private drawn = 0
  private refused = 0

  constructor(people: People, agentCount: number) {
    this.people = people
    this.crowd = new PeopleCrowd(people, 40)
    this.avatarOf = new Int16Array(agentCount).fill(-1)
    this.version = new Int32Array(agentCount).fill(-1)
    this.clip = new Array<ClipRows | null>(agentCount).fill(null)
    this.previous = new Array<ClipRows | null>(agentCount).fill(null)
    this.time = new Float32Array(agentCount)
    this.previousTime = new Float32Array(agentCount)
    this.blend = new Float32Array(agentCount).fill(1)
    people.avatars.forEach((avatar, i) => {
      if (avatar.child) (avatar.sex === 'm' ? this.boys : this.girls).push(i)
      else (avatar.sex === 'm' ? this.men : this.women).push(i)
    })
  }

  setFill(color: Color): void {
    this.crowd.setFill(color)
  }

  begin(): void {
    this.crowd.begin()
    this.drawn = 0
    this.refused = 0
  }

  private pickAvatar(agent: Agent): number {
    const { body, seed } = agent.person
    const female = body.archetype === 'woman' || (body.archetype !== 'man' && hash(seed, 7) < 0.5)
    let pool = female ? this.women : this.men
    if (body.archetype === 'child') {
      const kids = female ? this.girls : this.boys
      if (kids.length > 0) pool = kids
    }
    if (pool.length === 0) pool = this.men.length > 0 ? this.men : this.women
    return pool[Math.floor(hash(seed, 8) * pool.length) % pool.length]
  }

  /**
   * Draw this agent as a real person if they are near enough and there is room.
   * Returns true when it did; the caller then leaves the code-built figure out.
   */
  draw(i: number, agent: Agent, behaviour: Behaviour, distSq: number, delta: number): boolean {
    if (distSq > this.radius * this.radius) return false
    if (this.drawn >= REAL_BUDGET && distSq > REAL_RADIUS_MIN * REAL_RADIUS_MIN) {
      this.refused++
      return false
    }

    const { body, seed } = agent.person
    const name = clipFor(behaviour, agent.speed, seed, agent.intensity)
    if (name === null) return false
    // Sitting on the ground, or on something with no real height: the chair
    // clip would leave the figure hovering.
    if (behaviour === 'sit' && agent.seatHeight < 0.25) return false

    if (this.version[i] !== agent.spawnVersion) {
      this.version[i] = agent.spawnVersion
      this.avatarOf[i] = this.pickAvatar(agent)
      this.clip[i] = null
    }
    const avatarIndex = this.avatarOf[i]
    const avatar = this.people.avatars[avatarIndex]
    const next = avatar.clips.get(name) ?? avatar.clips.get('idle')
    if (!next) return false

    const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, body.height / avatar.height))

    let current = this.clip[i]
    if (current === null) {
      // First time seen: start somewhere in the clip, so a group that pops in
      // together is not in step.
      current = next
      this.clip[i] = next
      this.previous[i] = null
      this.time[i] = hash(seed, 9) * next.duration
      this.blend[i] = 1
    } else if (current !== next) {
      this.previous[i] = current
      this.previousTime[i] = this.time[i]
      this.clip[i] = next
      // A gait hands its phase on to the next gait so the feet do not jump.
      const keepPhase = current.speed > 0 && next.speed > 0
      this.time[i] = keepPhase ? (this.time[i] / current.duration) * next.duration : 0
      this.blend[i] = 0
      current = next
    }

    // A locomotion clip is played at the rate that makes its captured ground
    // speed match how fast this person is really moving, so the feet grip.
    let rate = 1
    if (current.speed > 0) {
      rate = Math.min(1.7, Math.max(0.45, agent.speed / (current.speed * scale)))
    }
    this.time[i] += delta * rate
    if (this.blend[i] < 1) this.blend[i] = Math.min(1, this.blend[i] + delta / BLEND_SECONDS)

    let y = agent.groundY
    if (behaviour === 'sit') y += agent.seatHeight - CLIP_SEAT * scale

    // A shade per person, so two people wearing the same figure are not the
    // same picture: a little darker or lighter, a little warmer or cooler.
    const shade = 0.8 + 0.2 * hash(seed, 10)
    const warm = 0.94 + 0.06 * hash(seed, 11)
    const tintR = shade
    const tintG = shade * warm
    const tintB = shade * warm * warm

    const row = rowAt(current, this.time[i])
    const before = this.previous[i]
    let placed: boolean
    if (before !== null && this.blend[i] < 1) {
      this.previousTime[i] += delta
      const t = this.blend[i]
      placed = this.crowd.add(
        avatarIndex,
        agent.x,
        y,
        agent.z,
        agent.yaw,
        scale,
        rowAt(before, this.previousTime[i]),
        row,
        t * t * (3 - 2 * t),
        tintR,
        tintG,
        tintB,
      )
    } else {
      placed = this.crowd.add(
        avatarIndex,
        agent.x,
        y,
        agent.z,
        agent.yaw,
        scale,
        row,
        row,
        0,
        tintR,
        tintG,
        tintB,
      )
    }
    if (placed) this.drawn++
    return placed
  }

  end(): void {
    this.crowd.end()
    // Hold the head-count at the budget by moving the cut-off, a little a frame.
    if (this.refused > 0) this.radius = Math.max(REAL_RADIUS_MIN, this.radius * 0.97)
    else if (this.drawn < REAL_BUDGET * 0.85) {
      this.radius = Math.min(REAL_RADIUS_MAX, this.radius * 1.02)
    }
  }

  get count(): number {
    return this.drawn
  }

  dispose(): void {
    this.crowd.dispose()
  }
}
