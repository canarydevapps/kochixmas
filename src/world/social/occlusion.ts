/**
 * Hiding name tags that are behind something.
 *
 * A tag drawn with depth testing gets CLIPPED by the stall in front of it —
 * half a name, cut on a diagonal, which reads as a broken renderer rather than
 * as "that person is behind a stall". A tag drawn without depth testing floats
 * through walls. Neither is right; the tag has to be hidden ENTIRELY, which
 * means actually asking whether the line of sight is clear.
 *
 * Asking is a raycast, and a raycast against the festival's geometry is not
 * free. So this schedules them:
 *
 *   - At most RAYS_PER_FRAME casts per frame, round-robin over the visible
 *     tags. With a budget of 16 tags and 4 rays, every tag is rechecked about
 *     seven times a second, which is faster than anyone walks behind a stall.
 *   - HYSTERESIS. A tag must fail twice in a row to be hidden and pass twice to
 *     come back. One stray ray through the gap between two stalls would
 *     otherwise make a tag strobe, and strobing is far more distracting than a
 *     tag that is briefly wrong.
 *   - A result is trusted for TRUST_MS; past that the tag is assumed visible
 *     again rather than staying hidden on evidence from two seconds ago. The
 *     failure mode is then "a tag you should not quite be able to see", which
 *     is strictly better than "a tag that is permanently gone".
 *
 * Pure state machine. The raycast itself lives in the renderer; this file only
 * decides who to ask about and remembers the answers, so the scheduling can be
 * proved in Node without a scene.
 */

/** Casts allowed per frame. Four is about 0.05 ms against the festival's
 *  collision set on a mid-range phone, measured against the same raycaster the
 *  camera collision already runs every frame. */
export const RAYS_PER_FRAME = 4

/** Consecutive agreeing results needed to flip a tag's state. */
export const FLIP_STREAK = 2

/** How long a result stands before the tag is presumed visible again. */
export const TRUST_MS = 1600

type Record_ = {
  /** Consecutive occluded results (positive) or clear results (negative). */
  streak: number
  hidden: boolean
  lastTestedAt: number
}

export class OcclusionScheduler {
  private readonly records = new Map<string, Record_>()
  private cursor = 0
  private readonly raysPerFrame: number

  constructor(raysPerFrame = RAYS_PER_FRAME) {
    this.raysPerFrame = Math.max(1, raysPerFrame)
  }

  /**
   * Picks up to `raysPerFrame` ids to test this frame and writes them into
   * `out`. Returns how many. The cursor advances across calls, so over
   * consecutive frames every id in `ids` is covered.
   *
   * `ids` is expected to be the currently PLANNED tags — there is no point
   * testing a tag that lost its slot to distance or overlap.
   */
  next(ids: readonly string[], count: number, out: string[]): number {
    const n = Math.min(count, ids.length)
    if (n === 0) {
      this.cursor = 0
      return 0
    }
    const take = Math.min(this.raysPerFrame, n)
    for (let i = 0; i < take; i++) {
      out[i] = ids[(this.cursor + i) % n]
    }
    this.cursor = (this.cursor + take) % n
    return take
  }

  /** Feeds back the result of one cast. */
  report(id: string, occluded: boolean, nowMs: number): void {
    let record = this.records.get(id)
    if (record === undefined) {
      record = { streak: 0, hidden: false, lastTestedAt: nowMs }
      this.records.set(id, record)
    }
    record.lastTestedAt = nowMs
    // Streak accumulates in one direction and resets on disagreement, rather
    // than counting up and down — "two in a row" is the property we want, not
    // "two more than the other kind".
    if (occluded) record.streak = record.streak > 0 ? record.streak + 1 : 1
    else record.streak = record.streak < 0 ? record.streak - 1 : -1

    if (record.streak >= FLIP_STREAK) record.hidden = true
    else if (record.streak <= -FLIP_STREAK) record.hidden = false
  }

  /** Whether this tag is currently believed to be behind something. Stale
   *  results expire into "visible", never into "hidden". */
  isHidden(id: string, nowMs: number): boolean {
    const record = this.records.get(id)
    if (record === undefined) return false
    if (nowMs - record.lastTestedAt > TRUST_MS) return false
    return record.hidden
  }

  /**
   * Writes the currently hidden ids into `target`, which the planner consumes.
   * Reusing one Set across frames keeps this allocation-free.
   */
  collectHidden(nowMs: number, target: Set<string>): void {
    target.clear()
    for (const [id, record] of this.records) {
      if (nowMs - record.lastTestedAt > TRUST_MS) continue
      if (record.hidden) target.add(id)
    }
  }

  /**
   * Forgets records nobody has asked about recently.
   *
   * Without this the map is keyed by player id for the whole evening, which in
   * a room that has seen a few hundred people is a slow leak — and is also the
   * shape of a cheap attack, since ids come off the wire. Called on a slow
   * timer, not per frame.
   */
  prune(nowMs: number, maxAgeMs = 30_000): void {
    for (const [id, record] of this.records) {
      if (nowMs - record.lastTestedAt > maxAgeMs) this.records.delete(id)
    }
  }

  get size(): number {
    return this.records.size
  }

  clear(): void {
    this.records.clear()
    this.cursor = 0
  }
}
