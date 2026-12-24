/**
 * Every player lantern currently in the air, in fixed typed-array slots.
 *
 * Fixed size (`LANTERN_ROOM_CAP`, the same cap the server holds a room to), so
 * nothing is allocated after construction: a release writes into a slot, a
 * lantern going out frees it, and when every slot is busy -- which in an honest
 * room the server never lets happen -- the oldest lantern, the one nearest its
 * fade, gives its slot up.
 *
 * Times are `Date.now()` milliseconds: inbound releases are stamped on arrival
 * with the wall clock, and one time base for both halves keeps them agreeing.
 */

import { LANTERN_LIFE_MS, LANTERN_ROOM_CAP } from './config'
import { lanternPoseAt, type LanternPose } from './flight'

export class LanternSky {
  readonly capacity: number
  private readonly ox: Float64Array
  private readonly oy: Float64Array
  private readonly oz: Float64Array
  private readonly seed: Uint16Array
  private readonly releasedAt: Float64Array
  private readonly live: Uint8Array
  private readonly owner: string[]

  constructor(capacity = LANTERN_ROOM_CAP) {
    this.capacity = capacity
    this.ox = new Float64Array(capacity)
    this.oy = new Float64Array(capacity)
    this.oz = new Float64Array(capacity)
    this.seed = new Uint16Array(capacity)
    this.releasedAt = new Float64Array(capacity)
    this.live = new Uint8Array(capacity)
    this.owner = new Array<string>(capacity).fill('')
  }

  /**
   * Puts a lantern in the air. Returns false for nonsense input or for a
   * duplicate (same owner and seed already flying -- a reconnect replays the
   * room's backlog, and that must not double anyone's lantern).
   */
  release(owner: string, x: number, y: number, z: number, seed: number, atMs: number): boolean {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(atMs)) {
      return false
    }
    let free = -1
    let oldest = -1
    let oldestAt = Infinity
    for (let i = 0; i < this.capacity; i++) {
      if (this.live[i] === 1 && atMs - this.releasedAt[i] >= LANTERN_LIFE_MS) this.live[i] = 0
      if (this.live[i] === 0) {
        if (free === -1) free = i
        continue
      }
      if (this.owner[i] === owner && this.seed[i] === seed) return false
      if (this.releasedAt[i] < oldestAt) {
        oldestAt = this.releasedAt[i]
        oldest = i
      }
    }
    const slot = free !== -1 ? free : oldest
    if (slot === -1) return false
    this.ox[slot] = x
    this.oy[slot] = y
    this.oz[slot] = z
    this.seed[slot] = seed
    this.releasedAt[slot] = atMs
    this.owner[slot] = owner
    this.live[slot] = 1
    return true
  }

  /** Lanterns in the air at `nowMs`. */
  aliveCount(nowMs: number): number {
    let count = 0
    for (let i = 0; i < this.capacity; i++) {
      if (this.live[i] === 1 && nowMs - this.releasedAt[i] < LANTERN_LIFE_MS) count++
    }
    return count
  }

  /**
   * Visits every lantern in the air with its pose. `visit` gets the same
   * `scratch` object each time and must copy what it needs. Returns how many
   * were visited. Allocates nothing.
   */
  forEachPose(nowMs: number, scratch: LanternPose, visit: (pose: LanternPose) => void): number {
    let count = 0
    for (let i = 0; i < this.capacity; i++) {
      if (this.live[i] === 0) continue
      const elapsedS = (nowMs - this.releasedAt[i]) / 1000
      if (!lanternPoseAt(this.ox[i], this.oy[i], this.oz[i], this.seed[i], elapsedS, scratch)) {
        // Gone out (or, for a clock that stepped backwards, not yet lit).
        if (elapsedS >= 0) this.live[i] = 0
        continue
      }
      visit(scratch)
      count++
    }
    return count
  }

  clear(): void {
    this.live.fill(0)
    this.owner.fill('')
  }
}
