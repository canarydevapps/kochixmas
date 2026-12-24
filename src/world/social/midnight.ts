/**
 * The shared moment.
 *
 * This world exists for one instant. Everything else here — emotes, tags, photo
 * mode — is a way of being in a place with other people; this is the only part
 * that is about being there at the SAME TIME as them, and it is therefore the
 * highest-value thing in the module.
 *
 * WHAT IT ACTUALLY DOES. In the last ten seconds, the count is shown over the
 * crowd and anyone can JOIN IT — one tap, one emote, four bytes. The number of
 * people counting is shown to everyone counting. At zero, every joined player's
 * avatar cheers on the same frame and releases a lantern with their name on it,
 * and the sky fills with as many lanterns as there were people who chose to be
 * part of it.
 *
 * WHY PARTICIPATION AND NOT A CUTSCENE. A cutscene plays whether you are there
 * or not; it is a thing you watched. The count asks something of you — press
 * this, now, with everyone — and what comes back is proportional to how many
 * people did. That is the difference between remembering a firework and
 * remembering a crowd. It also costs almost nothing: the only new information
 * on the wire is one emote per person, which the rate limiter already covers.
 *
 * WHAT THIS FILE DOES NOT OWN. The midnight SEQUENCE — the Pappanji burning,
 * the finale, the fireworks — belongs to another agent. This is deliberately a
 * passenger: it reads a timeline and reacts. `midnightPhaseAt` is a DEFAULT
 * derived from seconds-to-midnight so the module works standalone today, and
 * `MidnightTimeline` is the interface to be handed instead once the sequence
 * lands. Nothing here drives the clock.
 */

/**
 * Where we are in the shared moment.
 *
 *   off         nothing; more than two minutes out
 *   gathering   T-120 to T-10. The prompt appears; people drift in from the
 *               walkway. Joining is open the whole time, because somebody will
 *               be in a menu at T-10.
 *   countin     T-10 to T-0. The count is over the crowd. This is the window
 *               the whole design is built around.
 *   strike      T-0 to T+3. One frame of everybody, then the lanterns go.
 *   release     T+3 to T+30. Lanterns rise; the roar decays.
 *   afterglow   T+30 to T+150. Nothing is asked of anyone. The lanterns are
 *               still going up and the count is gone.
 */
export type MidnightPhase =
  | 'off'
  | 'gathering'
  | 'countin'
  | 'strike'
  | 'release'
  | 'afterglow'

export const MIDNIGHT_WINDOW = {
  gatheringS: 120,
  countInS: 10,
  strikeS: 3,
  releaseS: 30,
  afterglowS: 150,
} as const

/**
 * What the social layer needs to know about the moment.
 *
 * THIS IS THE INTERFACE I WANT FROM THE MIDNIGHT AGENT. One object, recomputed
 * per frame or per second, passed down as a prop. If it is absent the module
 * derives it from `secondsToMidnight` instead, so neither side blocks the
 * other and the two can land in either order.
 */
export type MidnightTimeline = {
  phase: MidnightPhase
  /** 0..1 through the current phase. */
  progress: number
  /** Seconds until midnight by the SERVER clock; negative afterwards. */
  secondsToMidnight: number
  /** 10..1 during count-in, 0 at and after the strike, -1 outside. The integer
   *  is what gets drawn, so it is computed once here rather than by each
   *  consumer rounding the same float differently and showing "3" while the
   *  person beside them sees "2". */
  count: number
}

/**
 * The default timeline, from seconds-to-midnight alone.
 *
 * Exported and pure so the midnight agent can adopt it as their own phase
 * function if it suits them — one definition of the phases is much better than
 * two that agree today.
 */
export function midnightPhaseAt(secondsToMidnight: number): MidnightTimeline {
  return midnightPhaseInto(secondsToMidnight, {
    phase: 'off',
    progress: 0,
    secondsToMidnight: 0,
    count: -1,
  })
}

/**
 * `midnightPhaseAt`, written into a caller-owned object. The render loop asks
 * this every frame, and a fresh object per frame is sixty small allocations a
 * second for a value that changes once a second.
 */
export function midnightPhaseInto(
  secondsToMidnight: number,
  out: MidnightTimeline,
): MidnightTimeline {
  const s = Number.isFinite(secondsToMidnight) ? secondsToMidnight : Number.POSITIVE_INFINITY
  const W = MIDNIGHT_WINDOW
  out.secondsToMidnight = s

  if (s > W.gatheringS) {
    out.phase = 'off'
    out.progress = 0
    out.count = -1
    return out
  }
  if (s > W.countInS) {
    out.phase = 'gathering'
    out.progress = clamp01((W.gatheringS - s) / (W.gatheringS - W.countInS))
    out.count = -1
    return out
  }
  if (s > 0) {
    // ceil, so the last whole second before zero still shows "1" rather than
    // flicking to 0 half a second early. Everyone's clock is the server's, so
    // everyone's ceil lands on the same integer.
    out.phase = 'countin'
    out.progress = clamp01((W.countInS - s) / W.countInS)
    out.count = Math.max(1, Math.min(W.countInS, Math.ceil(s)))
    return out
  }

  const after = -s
  out.count = 0
  if (after <= W.strikeS) {
    out.phase = 'strike'
    out.progress = clamp01(after / W.strikeS)
    return out
  }
  if (after <= W.strikeS + W.releaseS) {
    out.phase = 'release'
    out.progress = clamp01((after - W.strikeS) / W.releaseS)
    return out
  }
  if (after <= W.strikeS + W.releaseS + W.afterglowS) {
    out.phase = 'afterglow'
    out.progress = clamp01((after - W.strikeS - W.releaseS) / W.afterglowS)
    return out
  }
  out.phase = 'off'
  out.progress = 1
  out.count = -1
  return out
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return value < 0 ? 0 : value > 1 ? 1 : value
}

/** True while a player may join the count. Open from the first prompt right
 *  through the strike — somebody will tap at T+0.3 and they are not late. */
export function joinWindowOpen(timeline: MidnightTimeline): boolean {
  return (
    timeline.phase === 'gathering' ||
    timeline.phase === 'countin' ||
    timeline.phase === 'strike'
  )
}

/**
 * How loud the moment should be, 0..1, independent of how many people turned up.
 *
 * Separate from `roar` on purpose: roar measures PEOPLE, this measures TIME.
 * Multiplying them is what makes a well-attended midnight overwhelming and a
 * lonely one quiet but still a midnight — which is the honest outcome, and
 * better than faking a crowd.
 */
export function momentIntensity(timeline: MidnightTimeline): number {
  switch (timeline.phase) {
    case 'off':
      return 0
    case 'gathering':
      // Barely there until the last twenty seconds of the gather.
      return 0.15 * timeline.progress * timeline.progress
    case 'countin':
      // Rises through the count, then the last two seconds steepen.
      return 0.2 + 0.55 * timeline.progress * timeline.progress
    case 'strike':
      return 1
    case 'release':
      return Math.max(0.2, 1 - timeline.progress * 0.8)
    case 'afterglow':
      return Math.max(0, 0.2 * (1 - timeline.progress))
  }
}

/**
 * Tracks who has joined the count.
 *
 * Ids, not a number, because the same person pressing four times must count
 * once — and because the local player needs to know whether THEY are in, so the
 * prompt can stop asking. Bounded by the room: past MAX_JOINED further joins
 * only move the counter, which is all anybody reads at that size anyway.
 */
export const MAX_JOINED = 64

export class CountIn {
  private readonly joined = new Set<string>()
  /** Room-wide figure from the server, which includes people we cannot see. */
  private roomJoined = 0
  private selfJoined = false
  private firedAt: number | null = null
  /**
   * People who joined AFTER the release fired — the everyone-cheers-at-zero
   * moment lands a frame or two after the strike, and someone who taps at
   * T+0.3 is not late. Drained by `takeLate` so their lantern follows the rest.
   */
  private readonly late: string[] = []

  join(id: string, isSelf = false): boolean {
    if (isSelf) this.selfJoined = true
    if (this.joined.has(id)) return false
    if (this.joined.size < MAX_JOINED) {
      this.joined.add(id)
      if (this.firedAt !== null && this.late.length < MAX_JOINED) this.late.push(id)
    }
    return true
  }

  /**
   * Moves ids that joined after the release into `out`; returns how many.
   * Allocation-free once `out` has grown to its working size.
   */
  takeLate(out: string[]): number {
    const n = this.late.length
    for (let i = 0; i < n; i++) out[i] = this.late[i]
    this.late.length = 0
    return n
  }

  /** Server's room-wide count of people in the count. Replaces, never adds. */
  setRoomJoined(count: number): void {
    if (!Number.isFinite(count)) return
    this.roomJoined = Math.max(0, Math.floor(count))
  }

  get count(): number {
    return Math.max(this.joined.size, this.roomJoined)
  }

  get selfIsIn(): boolean {
    return this.selfJoined
  }

  has(id: string): boolean {
    return this.joined.has(id)
  }

  /** Every id that joined, for the lantern release. */
  forEach(visit: (id: string) => void): void {
    for (const id of this.joined) visit(id)
  }

  /**
   * True exactly once, on the first call at or after the strike.
   *
   * The release has to happen on ONE frame, and the caller is a render loop
   * that will ask every frame. Latching here rather than in the renderer keeps
   * "did we already do this" in one place, and makes the once-ness testable.
   */
  fire(nowMs: number, timeline: MidnightTimeline): boolean {
    if (this.firedAt !== null) return false
    if (timeline.phase !== 'strike') return false
    this.firedAt = nowMs
    return true
  }

  get fired(): boolean {
    return this.firedAt !== null
  }

  /** Resets for the next evening, or after a reconnect dropped the roster. */
  clear(): void {
    this.joined.clear()
    this.roomJoined = 0
    this.selfJoined = false
    this.firedAt = null
    this.late.length = 0
  }
}
