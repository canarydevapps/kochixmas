/**
 * How many people are cheering at once, and how loud that should look.
 *
 * This is the module the whole social layer exists for. One person cheering is
 * an emote. Two hundred people cheering in the same two seconds is the reason
 * this world is multiplayer, and it has to be VISIBLE as a single phenomenon —
 * not as two hundred separate plumes that happen to overlap.
 *
 * So emotes are counted, not just drawn. The count over a trailing window
 * becomes `roar`, 0..1, and roar is the single scalar every other system reads:
 * the plumes grow, the ground rings widen, the lantern release triggers, and —
 * once the other agents are wired — the fireworks swell, the crowd joins in and
 * the mix ducks. One number, computed in one place, so nothing can disagree
 * about how big the moment is.
 *
 * WHY A TRAILING WINDOW AND NOT A LEVEL. A level needs a decay constant and
 * then "how loud is it" depends on what happened a minute ago. A window asks
 * exactly the question that matters — how many people cheered in the last two
 * seconds — and answers it the same way for everyone, which is what makes the
 * moment shared rather than per-client.
 *
 * Pure arithmetic, fixed storage, no clock of its own.
 */

/**
 * The window over which simultaneity counts.
 *
 * 2.2 s. Short enough that a cheer at 23:59:58 and one at 00:00:04 are not the
 * same event; long enough to absorb the 110-260 ms interpolation buffer plus a
 * second of human reaction time, which is the real spread between two people
 * reacting to the same firework.
 */
export const UNISON_WINDOW_MS = 2200

/**
 * How many simultaneous cheerers count as "full".
 *
 * 36. Not the room capacity: a room of 50 would need near-perfect participation
 * to ever hit 1.0, and the point is for a good midnight to SATURATE. 36 is
 * roughly three quarters of a full room, which is what a real crowd does when
 * it is counting down together. The ambient crowd's contribution is folded in
 * separately below.
 */
export const ROAR_FULL_COUNT = 36

/**
 * Smoothing on the way up and on the way down, per second.
 *
 * Asymmetric on purpose. A roar should ARRIVE — the attack is nearly immediate,
 * because the whole feeling of a crowd is that it happens to you all at once —
 * and then fall away over about a second, like sound in air. Symmetric smoothing
 * made midnight feel like a dimmer being turned up.
 */
export const ROAR_ATTACK_PER_SEC = 14
export const ROAR_RELEASE_PER_SEC = 2.2

/** Ring capacity. At the sustained emote rate a full room cannot put more than
 *  ~110 emotes into a 2.2 s window, so 192 is headroom even under a flood that
 *  got past both rate limiters. */
const EVENT_CAPACITY = 192

export type UnisonReading = {
  /** 0..1. The one number everything else reads. */
  roar: number
  /** Distinct people seen cheering inside the window. */
  cheerers: number
  /** Cheerers reported room-wide by the server, including people outside the
   *  interest radius. Equals `cheerers` with no server. */
  roomCheerers: number
  /** Unsmoothed roar, for anything that needs the instantaneous value (an audio
   *  trigger that must fire on the first frame rather than the fifth). */
  instant: number
}

type Event = {
  at: number
  /** Hash of the player id, so distinctness is counted without storing strings
   *  or allocating a Set every frame. */
  who: number
  live: boolean
}

export class UnisonMeter {
  private readonly events: Event[] = []
  private head = -1
  private smoothed = 0
  /** Most recent room-wide count from the server, and when it arrived. */
  private roomCount = 0
  private roomCountAt = 0
  /** Scratch for distinctness, reused. Holding ids as numbers means counting
   *  distinct cheerers costs no allocation at all. */
  private readonly seen = new Int32Array(EVENT_CAPACITY)

  constructor() {
    for (let i = 0; i < EVENT_CAPACITY; i++) {
      this.events.push({ at: 0, who: 0, live: false })
    }
  }

  /**
   * Records that `who` (a hashed player id) cheered at `atMs`.
   *
   * Every emote counts, not just 'cheer' — clapping along at the end of a set
   * is a crowd doing the same thing at the same time, which is what this
   * measures. The CALLER decides what to feed in; the midnight sequence feeds
   * only cheers, the stage feeds claps.
   */
  record(who: number, atMs: number): void {
    if (!Number.isFinite(atMs)) return
    this.head = (this.head + 1) % EVENT_CAPACITY
    const slot = this.events[this.head]
    slot.at = atMs
    slot.who = who
    slot.live = true
  }

  /**
   * Room-wide count for this tick, straight off the wire.
   *
   * Replaced, not accumulated: it is already a per-tick total, and adding ten
   * ticks of it together would claim ten times the crowd.
   */
  recordRoomTick(count: number, atMs: number): void {
    if (!Number.isFinite(count) || !Number.isFinite(atMs)) return
    this.roomCount = Math.max(0, Math.floor(count))
    this.roomCountAt = atMs
  }

  /**
   * Reads the meter and advances the smoothing by `dtSeconds`.
   *
   * Writes into a caller-owned object so the hot path allocates nothing.
   */
  read(nowMs: number, dtSeconds: number, out: UnisonReading): UnisonReading {
    const cutoff = nowMs - UNISON_WINDOW_MS

    let distinct = 0
    for (let i = 0; i < EVENT_CAPACITY; i++) {
      const event = this.events[i]
      if (!event.live) continue
      if (event.at < cutoff || event.at > nowMs) {
        // Past the window, or stamped in the future by a clock step. Retire it:
        // a future-stamped event would otherwise hold the roar up forever.
        event.live = false
        continue
      }
      let already = false
      for (let s = 0; s < distinct; s++) {
        if (this.seen[s] === event.who) {
          already = true
          break
        }
      }
      if (already) continue
      this.seen[distinct] = event.who
      distinct++
    }

    // The room-wide figure only counts while it is fresh. A stale one — the
    // socket dropped mid-cheer — must not keep the world roaring.
    const roomFresh = nowMs - this.roomCountAt < UNISON_WINDOW_MS ? this.roomCount : 0
    const effective = Math.max(distinct, roomFresh)

    const instant = Math.min(1, effective / ROAR_FULL_COUNT)
    const rate = instant > this.smoothed ? ROAR_ATTACK_PER_SEC : ROAR_RELEASE_PER_SEC
    const step = Number.isFinite(dtSeconds) && dtSeconds > 0 ? Math.min(0.25, dtSeconds) : 0
    // Exponential approach, frame-rate independent: vital when a phone drops to
    // 30 fps at exactly the moment everybody cheers.
    this.smoothed += (instant - this.smoothed) * (1 - Math.exp(-rate * step))
    if (this.smoothed < 0.0005) this.smoothed = 0
    if (this.smoothed > 1) this.smoothed = 1

    out.roar = this.smoothed
    out.cheerers = distinct
    out.roomCheerers = roomFresh
    out.instant = instant
    return out
  }

  /** Current smoothed roar without advancing anything. */
  get roar(): number {
    return this.smoothed
  }

  clear(): void {
    for (const event of this.events) event.live = false
    this.head = -1
    this.smoothed = 0
    this.roomCount = 0
    this.roomCountAt = 0
  }
}

export function emptyUnisonReading(): UnisonReading {
  return { roar: 0, cheerers: 0, roomCheerers: 0, instant: 0 }
}

/**
 * How hard the AMBIENT crowd should join in.
 *
 * The 880 simulated people are not on the network and cost nothing to animate,
 * so they are what turns a roar of thirty real players into the two hundred the
 * brief asks for. They should follow the real crowd, not lead it — hence the
 * curve: nothing until a few real people have started (so the ground does not
 * erupt because one person clapped), then a fast rise, saturating slightly
 * before the real roar does so the ambient crowd is already at full when the
 * players get there.
 *
 * Exported as a pure function because the crowd module is owned by another
 * agent: they read this, they do not reimplement it.
 */
export function crowdJoinIntensity(roar: number, phase: number): number {
  if (!Number.isFinite(roar) || roar <= 0) return 0
  const gated = Math.max(0, (roar - 0.08) / 0.92)
  // Crowd is sparse early in the evening; `phase` is App's 0..1 evening fill.
  const present = Number.isFinite(phase) ? Math.min(1, Math.max(0, phase)) : 1
  return Math.min(1, Math.sqrt(gated) * (0.35 + 0.65 * present))
}
