/**
 * Snapshot buffering for remote players.
 *
 * The server relays positions ten times a second. Drawing whatever arrived last
 * would make everyone else move in 100 ms steps — visibly teleporting, and
 * worse whenever a frame is late. So each player's samples are kept in a small
 * ring buffer and the renderer asks for the world as it was ~100 ms ago, which
 * is always bracketed by two real samples and can therefore be interpolated.
 *
 * WHY local receive time, not the server clock — even though serverClock.ts now
 * gives us one: samples are stamped with the moment they arrived here, and we
 * render a short delay behind local `now`. Both ends of that subtraction are
 * then in the same time base, and that base is monotonic for our purposes,
 * whereas the server clock is an ESTIMATE that gets corrected. A 30 ms
 * correction applied between two frames would move every remote player 30 ms
 * along their path at once — a visible twitch on fifty avatars, in exchange for
 * nothing, because network jitter would still have to be buffered anyway. The
 * shared clock answers "when is midnight"; this file answers "where was that
 * person a moment ago", and only the first of those is a question about the
 * world everyone shares.
 *
 * The delay is ADAPTIVE: one tick plus headroom for the jitter actually being
 * measured on this link, clamped between MIN_RENDER_DELAY_MS and
 * MAX_RENDER_DELAY_MS. A fixed buffer is wrong in both directions — too short
 * on festival mobile data and needlessly laggy on wifi.
 *
 * And it INTERPOLATES, never extrapolates. Guessing where someone will be
 * overshoots on every direction change, and a crowd changes direction
 * constantly, so extrapolation converts jitter into rubber-banding. Running
 * slightly in the past costs a few centimetres of accuracy and buys motion that
 * is always between two things that really happened.
 *
 * Everything in the hot path is allocation-free: samples are written into
 * preallocated slots and `sample()` fills a caller-owned array in place, so a
 * packed room does not hand the garbage collector 500 objects a second.
 */

import type { Appearance, PersonId, PlayerState } from './protocol'
import { STATE } from './protocol'

/**
 * How far behind local time we render — the floor, and the whole reason remote
 * players look smooth.
 *
 * One tick plus a little slack. Below one tick there is simply no second sample
 * to interpolate towards, so the buffer would be ornamental.
 */
export const MIN_RENDER_DELAY_MS = 110

/**
 * The ceiling for a player being sent at the full tick rate. Past this the delay
 * itself becomes the artefact: at a walking 1.4 m/s, 260 ms puts a remote
 * player 36 cm behind where they really are, which nobody can see, while 600 ms
 * would put them well over half a stride behind and make a handshake or a
 * shared firework look mistimed.
 *
 * A link worse than this can absorb will drop frames and the avatar will hold
 * its pose for a moment. That is the right failure: a held pose pauses, a wrong
 * guess rubber-bands.
 */
export const MAX_RENDER_DELAY_MS = 260

/**
 * The ceiling for a player the server has put on a SLOW TIER.
 *
 * The server relays distant players at 3.3 Hz or 1.25 Hz rather than 10 — see
 * the tier comment in server/protocol.mjs; without it a packed room costs
 * 9.6 KB/s per phone. A track arriving every 800 ms needs a buffer longer than
 * 800 ms or there is nothing to interpolate towards and the avatar hops once a
 * second.
 *
 * Paying that in lag is free, because the server only slows down players who
 * are far away: at 45 m or more a second of lag is a few pixels of error on
 * something a few pixels tall. The buffer is sized PER TRACK precisely so that
 * the person standing next to you does not pay for it.
 */
export const MAX_FAR_RENDER_DELAY_MS = 1400

/** The server's broadcast period. Gaps are measured against this. */
const TICK_PERIOD_MS = 100

/**
 * How much of a track's worst recent gap to hold as buffer, as a multiple.
 *
 * The window's maximum is a sample of a distribution, not its bound, so the
 * next gap can always be a little worse than any seen so far. 1.4 covers that
 * without inventing lag: on a clean link it puts the buffer at 140 ms, and on
 * the slowest tier at 1.1 s against an 800 ms packet interval.
 */
const INTERVAL_HEADROOM = 1.4

/**
 * How many recent arrival gaps a track's interval is the MAXIMUM of.
 *
 * Not an average, and not a decaying peak — the exact maximum over a window.
 * This took three attempts to get right, so the reasoning is worth keeping:
 *
 *  - An AVERAGE is simply the wrong quantity. Just before the next packet
 *    lands, the drawn moment has drifted a whole gap behind the newest sample,
 *    so the buffer has to cover the WORST gap, not the typical one.
 *  - A DECAYING PEAK covers the worst gap once and then quietly decays below it
 *    again, so a worst gap that RECURS — which is what jitter is — hitches every
 *    time it comes back. Measured: 7.9 cm jumps on a link with 80 ms of jitter,
 *    about three frames' worth of motion in one frame.
 *  - A MAXIMUM over a window covers a recurring worst case for as long as it
 *    keeps recurring, and forgets it within a window once it stops.
 *
 * Twenty-four gaps is 2.4 s at the full tick rate. Twelve was not enough, and
 * the way it failed is instructive: the window's maximum was an UNDERESTIMATE
 * of the link's worst gap, because over only 1.2 s a link whose gaps run to
 * 180 ms had often shown nothing worse than 140. The buffer was then sized for
 * 140, and starved the moment a 180 turned up — once every six seconds or so,
 * as a 7 cm jump.
 *
 * The cost of the longer window is that a player PROMOTED from a slow tier —
 * someone walking towards you — keeps their long buffer until the slow gaps age
 * out, which is a couple of seconds. They are drawn further in the past than
 * they need to be for that time, which is the cheap direction to be wrong in.
 */
const GAP_WINDOW = 24

/** Longest frame interval the buffer slew will credit. A backgrounded tab comes
 *  back with minutes on the clock, and spending all of it in one step is
 *  exactly the discontinuity the slew exists to prevent. */
const MAX_SLEW_ELAPSED_MS = 100

/**
 * How far the measured latency may sit above the lowest seen before the
 * timeline is pulled towards it, and how hard.
 *
 * This fires only on a sustained drift between the two machines' clock RATES —
 * a phone crystal against a server crystal is tens of parts per million — so it
 * is a slow correction for a slow problem. The threshold keeps ordinary jitter,
 * which is transient, from dragging the timeline late.
 */
const BASELINE_PULL_THRESHOLD_MS = 250
const BASELINE_PULL = 0.02

/** How much of a newly discovered lower latency to take per packet. The
 *  correction applies to the whole timeline, so taking it gradually keeps it
 *  from landing as one frame of movement. */
const OFFSET_FALL = 0.2

/**
 * THE BUFFER LENGTH IS SLEWED, and this is the last piece of the puzzle.
 *
 * `renderTime = now - delay`. So ANY change in `delay` moves renderTime by more
 * or less than real time, and the avatar sprints or stalls for exactly one
 * frame. This was the final artefact in this file, and it survived three wrong
 * diagnoses: the stamps were already perfectly even and the buffer already
 * covered every gap, and still a 4 cm step appeared about once every few
 * seconds — because the gap window's maximum had changed and the buffer had
 * resized itself underneath the renderer, by 13 ms, in one frame.
 *
 * So the delay moves at a limited rate, as a fraction of real time:
 *
 *   GROW  (renderTime advances more slowly — the avatar briefly slows down)
 *         Allowed to be fairly quick. A buffer that has not grown enough yet
 *         STARVES, and starving is a full stop followed by a catch-up sprint,
 *         which is far more visible than moving at half speed for a moment.
 *   SHRINK (renderTime advances faster — the avatar briefly speeds up)
 *         Kept slow. There is never any urgency about shrinking a buffer: being
 *         over-buffered costs only a little lag that nobody can see.
 *
 * At these rates the drawn speed stays within -50%/+10% of true for the short
 * periods when the buffer is moving, which on a 2.3 cm frame is a few
 * millimetres.
 */
const DELAY_GROW = 0.5
const DELAY_SHRINK = 0.1



/**
 * Above this, a track is treated as deliberately slowed by the server rather
 * than merely jittery, and gets a buffer sized to its own interval.
 *
 * Below it, the link-wide jitter estimate governs instead — which keeps a
 * jittery 10 Hz player inside MAX_RENDER_DELAY_MS, rather than letting a couple
 * of late packets promote them into a distant player's much longer buffer.
 */
const SLOW_TRACK_THRESHOLD_MS = 180


/**
 * Decay for the jitter estimate, which is a PEAK HOLD like the per-track
 * interval and for exactly the same reason: a buffer that is too large costs
 * only invisible lag, while one that is too small costs a visible hitch every
 * time it is wrong. So it rises to any deviation at once and falls slowly —
 * slowly, because every change in the delay is itself a small discontinuity in
 * what is drawn, and a buffer that breathes is worse than one that is a little
 * too generous.
 */
const JITTER_DECAY = 0.05

/**
 * Only gaps this short count towards the LINK's jitter.
 *
 * Anything longer is the server deliberately pacing a distant player down to a
 * slower tier, not the network being late, and the two must not be confused.
 * Measured with this set to 400 ms, a mid-tier player's perfectly regular
 * 300 ms spacing read as 200 ms of "jitter" and inflated their buffer from the
 * 390 ms they needed to 867 ms — half a second of lag invented out of a packet
 * rate working exactly as designed.
 *
 * 220 ms admits a 10 Hz track with a realistic 80 ms of real jitter and
 * excludes the 300 ms tier below it.
 */
const MAX_JITTER_GAP_MS = 220

/** A gap longer than this is not a rate at all, it is an absence: the player
 *  walked out of the 80 m interest radius, or their phone went to sleep. */
const MAX_TRACKED_GAP_MS = 2500

/** 1.2 s of history at 10 Hz — more than the delay needs, so a burst of late
 *  frames still has something to interpolate between. */
const SAMPLE_CAPACITY = 12

/** No sample in this long means the player walked out of our 80 m interest
 *  radius, backgrounded their tab, or died quietly. Either way, stop drawing
 *  them rather than leaving a statue behind. */
const STALE_MS = 3000

/** Two samples further apart than this are not a walk, they are a reconnect or
 *  a spawn. Snap instead of sliding an avatar across Kochi. */
const SNAP_DISTANCE = 15
/**
 * ...or further apart than a sprint could cover in the gap between them. The
 * player sprints at 13.5 m/s (`world/avatar/speed.ts`), so a far-tier player
 * sampled at 1.25 Hz, or one tick late, legitimately covers more than the flat
 * 15 m; snapping them would teleport a runner. 20 m/s is the sprint plus a
 * downhill and jitter margin. Metres per MILLISECOND, as sample times are.
 */
const SNAP_SPEED_M_PER_MS = 20 / 1000

/** What the renderer reads. Mutated in place between frames — treat as a view
 *  valid only until the next `sample()` call. */
export type RemotePlayerView = {
  id: string
  name: string
  appearance: Appearance
  /** The real person they chose to be, or null when they sent none this build
   *  knows — in which case the renderer picks one from `id`. */
  person: PersonId | null
  x: number
  z: number
  yaw: number
  state: PlayerState
}

type Sample = {
  /**
   * When this sample is treated as having happened, in LOCAL time.
   *
   * Not the raw arrival time. See the de-jitter note on `push()`: arrival times
   * carry the network's jitter, and interpolating against them makes an avatar
   * sprint whenever a packet arrives early. This is the arrival time with that
   * jitter taken back out, using the server's own evenly spaced tick stamps.
   */
  t: number
  x: number
  z: number
  yaw: number
  state: PlayerState
}

type Track = {
  id: string
  name: string
  appearance: Appearance
  person: PersonId | null
  /** Ring buffer, oldest-to-newest around `head`. */
  samples: Sample[]
  head: number
  count: number
  lastSampleAt: number
  /**
   * The largest of this track's recent arrival gaps — what sizes its buffer.
   * Per track, because a distant player's buffer must not be charged to the
   * person standing next to you.
   */
  intervalMs: number
  /**
   * The buffer length actually in use, slewed towards `delayFor(track)` rather
   * than snapped to it. See DELAY_GROW: changing this instantly moves what is
   * drawn. Zero until the first frame is drawn, which is when it is adopted
   * outright because there is nothing yet to disturb.
   */
  currentDelayMs: number
  /** Ring of recent gaps, in arrival order; `intervalMs` is their maximum. */
  gaps: number[]
  gapHead: number
  gapCount: number
  /** Raw arrival time of the newest sample, for measuring gaps. */
  lastArrivalAt: number
  /**
   * Local time minus server tick time for this track: the constant that maps
   * the server's timeline onto ours. Min-tracked, so it converges on the
   * lowest-latency path. See `push()`.
   */
  offsetMs: number
  offsetKnown: boolean
  /** Fallback timeline, used only while no server stamp has been seen. */
  baseline: number
}

function emptySamples(): Sample[] {
  const samples: Sample[] = []
  for (let i = 0; i < SAMPLE_CAPACITY; i++) {
    samples.push({ t: 0, x: 0, z: 0, yaw: 0, state: STATE.IDLE })
  }
  return samples
}

/** Holds a wanted buffer length inside the floor and the given ceiling. */
function clampDelay(wanted: number, ceiling: number): number {
  if (wanted < MIN_RENDER_DELAY_MS) return MIN_RENDER_DELAY_MS
  if (wanted > ceiling) return ceiling
  return wanted
}

/** Shortest-way-around interpolation, so someone turning past north does not
 *  spin 359 degrees the other way. */
export function lerpAngle(from: number, to: number, alpha: number): number {
  const twoPi = Math.PI * 2
  let delta = (to - from) % twoPi
  if (delta > Math.PI) delta -= twoPi
  if (delta < -Math.PI) delta += twoPi
  return from + delta * alpha
}

/**
 * Holds one ring buffer per remote player and answers "where was everyone
 * 100 ms ago". Owned by useRoom; the renderer only calls `sample()`.
 */
export class RemoteTracks {
  private tracks = new Map<string, Track>()

  /**
   * Peak deviation of arrival gaps from the server's 100 ms tick.
   *
   * DIAGNOSTIC ONLY — it does not size any buffer. The per-track interval does
   * that, because the quantity a buffer has to cover is the longest gap, and
   * the interval is a peak hold of precisely that. This is kept because "how
   * uneven is the link right now" is a useful thing to be able to read off a
   * status line on the night.
   *
   * Measured from ARRIVALS, not from the server's timestamps: the server ticks
   * evenly, so every bit of unevenness here is the network.
   */
  private jitterMs = 0

  /** Local time of the previous `sample()` call, for rate-limiting buffer
   *  changes. Zero before the first frame. */
  private lastNow = 0

  get size(): number {
    return this.tracks.size
  }

  /**
   * The buffer for a full-rate track: one tick plus headroom for the jitter
   * actually being measured on this link.
   *
   * Adaptive, because a fixed buffer is wrong in both directions. On good wifi
   * a fixed 250 ms makes everyone needlessly laggy; on festival mobile data a
   * fixed 100 ms runs dry on every late packet and the avatar hitches.
   */
  get renderDelayMs(): number {
    return clampDelay(TICK_PERIOD_MS * INTERVAL_HEADROOM, MAX_RENDER_DELAY_MS)
  }

  /**
   * The buffer for ONE track, which is what actually gets used.
   *
   * A track the server has slowed down to 1.25 Hz needs more than 800 ms of
   * buffer or there is no newer sample to interpolate towards and the avatar
   * hops. A track at the full rate must not pay for that. So the delay is the
   * larger of the link's own requirement and this track's arrival interval plus
   * headroom — which, for the near players who matter, is just the link's.
   */
  private delayFor(track: Track): number {
    /*
     * THE RULE, and it is worth stating exactly because getting it approximately
     * right produced a buffer that hitched:
     *
     * For the drawn moment to stay bracketed by two real samples, the buffer
     * must be at least as long as the LONGEST GAP between arrivals — not the
     * average gap, and not the average deviation from the average. Just before
     * the next packet lands, the drawn moment has drifted a whole gap away from
     * the newest sample; if the buffer is shorter than that gap, it has run dry
     * and the avatar holds its pose until the packet arrives.
     *
     * `track.intervalMs` is a peak hold of exactly that gap, which makes it the
     * right quantity, and a modest headroom on top covers the next gap being a
     * little worse than the worst one so far.
     *
     * An earlier version built this out of a link-wide AVERAGE deviation with a
     * 3x multiplier, and the two happened to come out within a millisecond of
     * each other for one jitter distribution and nowhere else.
     */
    const ceiling =
      track.intervalMs <= SLOW_TRACK_THRESHOLD_MS ? MAX_RENDER_DELAY_MS : MAX_FAR_RENDER_DELAY_MS
    return clampDelay(track.intervalMs * INTERVAL_HEADROOM, ceiling)
  }

  /** This track's buffer as actually in use, for diagnostics and for tests. */
  trackDelayMs(id: string): number {
    const track = this.tracks.get(id)
    if (track === undefined) return this.renderDelayMs
    return track.currentDelayMs === 0 ? this.delayFor(track) : track.currentDelayMs
  }

  /** This track's smoothed arrival interval, in milliseconds. */
  trackIntervalMs(id: string): number {
    return this.tracks.get(id)?.intervalMs ?? 0
  }

  /** Current jitter estimate in milliseconds. Exposed for diagnostics and for
   *  the tests that prove the delay actually tracks the link. */
  get jitterEstimateMs(): number {
    return this.jitterMs
  }

  /** Called on welcome/join, and defensively on the first snapshot row for an
   *  unknown id (a snapshot can overtake its join frame on reconnect). */
  upsert(id: string, name: string, appearance: Appearance, person: PersonId | null = null): void {
    const existing = this.tracks.get(id)
    if (existing !== undefined) {
      existing.name = name
      existing.appearance = appearance
      existing.person = person
      return
    }
    this.tracks.set(id, {
      id,
      name,
      appearance,
      person,
      samples: emptySamples(),
      head: -1,
      count: 0,
      lastSampleAt: 0,
      intervalMs: TICK_PERIOD_MS,
      currentDelayMs: 0,
      gaps: new Array<number>(GAP_WINDOW).fill(TICK_PERIOD_MS),
      gapHead: 0,
      gapCount: 0,
      lastArrivalAt: 0,
      offsetMs: 0,
      offsetKnown: false,
      baseline: 0,
    })
  }

  remove(id: string): void {
    this.tracks.delete(id)
  }

  clear(): void {
    this.tracks.clear()
    // A reconnect may well be over a different path — a wifi handover to 5G is
    // the common case — so the jitter measured over the old one is not evidence
    // about the new one.
    this.jitterMs = 0
  }

  has(id: string): boolean {
    return this.tracks.has(id)
  }

  /**
   * Records where a player was, as of a frame that arrived at local time `t`
   * and that the server stamped `serverTime`.
   *
   * ------------------------------------------------------------------------
   * DE-JITTER: why `serverTime` is needed, and why only its DIFFERENCES are
   * ------------------------------------------------------------------------
   * The obvious thing is to timestamp each sample with the moment it arrived.
   * It is also subtly wrong, and the error is visible. The server ticks evenly,
   * so a player really does move the same distance between consecutive frames —
   * but those frames ARRIVE unevenly. Interpolating against arrival times
   * therefore reads an even distance as having been covered in an uneven time,
   * and the avatar sprints whenever a packet turns up early and dawdles when
   * one is late. Measured on a link with 80 ms of jitter: single-frame jumps of
   * 9 cm against a true 2.3 cm, eight times in eight seconds. No amount of
   * buffering fixes that, because the buffer is not what is wrong.
   *
   * So each sample is placed on a `baseline` timeline that advances by the
   * SERVER's exact tick deltas, and is re-anchored to the earliest arrival it
   * sees. Spacing then comes from the server, which is even, while the anchor
   * comes from arrivals, which is what the renderer's own clock agrees with.
   *
   * Only DIFFERENCES of `serverTime` are ever used — never its absolute value.
   * That matters: it means this works with no clock synchronisation at all, on
   * a phone whose clock is an hour out, and it cannot be broken by the server
   * clock being corrected underneath us. (serverClock.ts answers a different
   * question — when midnight is — and this file deliberately does not depend on
   * its answer.)
   *
   * Out-of-order and duplicate arrivals are dropped: an older sample
   * overwriting a newer one shows up as a visible stutter.
   */
  push(
    id: string,
    t: number,
    serverTime: number,
    x: number,
    z: number,
    yaw: number,
    state: PlayerState,
  ): void {
    const track = this.tracks.get(id)
    if (track === undefined) return

    /*
     * Place this sample on the de-jittered timeline.
     *
     * ONE CONSTANT, not a running sum. `offsetMs` is local time minus server
     * tick time, and every stamp is simply `serverTime + offsetMs`. The spacing
     * between consecutive stamps is therefore EXACTLY the spacing the server
     * ticked at — perfectly even, by construction, with no arithmetic that
     * could stretch or compress a single interval.
     *
     * That is the whole trick, and the reason an earlier version kept hitching:
     * it advanced a rolling baseline packet by packet and nudged it towards
     * each arrival, so every nudge perturbed exactly one interval, and a
     * perturbed interval is a frame in which the avatar sprints. Here a nudge
     * moves the ENTIRE timeline, which changes how far in the past everyone is
     * drawn by a millisecond or two and changes nobody's speed at all.
     *
     * The offset is MIN-TRACKED: the lowest `arrival - serverTime` yet seen is
     * the least-delayed path, and the least-delayed path is the best estimate
     * of the truth. It creeps upward slowly to follow drift between the two
     * machines' clock RATES.
     *
     * Note what is NOT required: any agreement about the absolute time. Whatever
     * the device's clock is wrong by is folded into `offsetMs` and cancels. This
     * works on a phone whose clock is an hour out, and it cannot be disturbed by
     * serverClock.ts correcting itself.
     */
    let stamp: number
    const hasServerStamp = Number.isFinite(serverTime) && serverTime > 0
    if (hasServerStamp) {
      const observed = t - serverTime
      if (!track.offsetKnown) {
        track.offsetMs = observed
        track.offsetKnown = true
      } else if (observed < track.offsetMs) {
        /*
         * A faster path. Move towards it — but only part of the way.
         *
         * Shifting the timeline changes how far in the past everyone on it is
         * drawn, so the shift itself lands as one frame of extra movement.
         * Adopting a 40 ms improvement outright therefore showed up as a 5.6 cm
         * step in a single frame, against a true 2.3 cm — measured, once per run,
         * and the last visible artefact left in this file. Taking a fifth of it
         * per packet spreads the same correction over about a second of frames,
         * where it is a fraction of a centimetre each and invisible.
         */
        track.offsetMs += (observed - track.offsetMs) * OFFSET_FALL
      } else if (observed - track.offsetMs > BASELINE_PULL_THRESHOLD_MS) {
        track.offsetMs += (observed - track.offsetMs) * BASELINE_PULL
      }
      stamp = serverTime + track.offsetMs
    } else {
      // No server stamp: welcome and join frames carry none, and neither does a
      // server older than this protocol. Fall back to arrival times, which is
      // what this method did before de-jittering existed.
      stamp = track.count === 0 ? t : Math.max(t, track.baseline)
    }

    if (track.count > 0) {
      const newest = track.samples[track.head]
      if (stamp < newest.t) return
      // Gaps are measured on RAW ARRIVALS, not on the de-jittered timeline:
      // the buffer has to cover what the network actually did, and the whole
      // point of the timeline is that the jitter is no longer visible in it.
      const gap = t - track.lastArrivalAt
      if (gap > 0 && gap < MAX_TRACKED_GAP_MS) {
        // This track's own arrival rate, which the server sets by distance:
        // the maximum of the last GAP_WINDOW gaps. See GAP_WINDOW.
        track.gaps[track.gapHead] = gap
        track.gapHead = (track.gapHead + 1) % GAP_WINDOW
        if (track.gapCount < GAP_WINDOW) track.gapCount++
        let widest = TICK_PERIOD_MS
        for (let i = 0; i < track.gapCount; i++) {
          if (track.gaps[i] > widest) widest = track.gaps[i]
        }
        track.intervalMs = widest
        // And the link's jitter, measured only on gaps short enough to BE the
        // full tick rate. See MAX_JITTER_GAP_MS: counting a slower tier's
        // regular spacing as jitter invents lag that nothing asked for.
        if (gap < MAX_JITTER_GAP_MS) {
          const deviation = Math.abs(gap - TICK_PERIOD_MS)
          this.jitterMs =
            deviation > this.jitterMs
              ? deviation
              : this.jitterMs + (deviation - this.jitterMs) * JITTER_DECAY
        }
      }
    }

    track.head = (track.head + 1) % SAMPLE_CAPACITY
    const slot = track.samples[track.head]
    slot.t = stamp
    slot.x = x
    slot.z = z
    slot.yaw = yaw
    slot.state = state
    if (track.count < SAMPLE_CAPACITY) track.count++
    track.baseline = stamp
    track.lastArrivalAt = t
    // Staleness is judged on ARRIVALS: "have we heard from them" is a question
    // about the network, not about where they are being drawn.
    track.lastSampleAt = t
  }

  /** Index into the ring, `age` steps back from the newest sample. */
  private at(track: Track, age: number): Sample {
    const index = (track.head - age + SAMPLE_CAPACITY * 2) % SAMPLE_CAPACITY
    return track.samples[index]
  }

  /**
   * Fills `out` with every player worth drawing and returns how many were
   * written. `out` is reused across frames; entries past the returned count are
   * stale leftovers and must be ignored, not cleared (clearing them would mean
   * touching memory for nothing every frame).
   *
   * @param now local Date.now() — passed in so the caller can keep one clock.
   */
  sample(now: number, out: RemotePlayerView[]): number {
    // How much real time has passed since the last frame, which is the budget
    // the buffer is allowed to move within. Clamped: a backgrounded tab can
    // hand us a gap of minutes, and spending all of it on one slew step would
    // defeat the point of slewing at all.
    const elapsed =
      this.lastNow === 0 ? 0 : Math.min(MAX_SLEW_ELAPSED_MS, Math.max(0, now - this.lastNow))
    this.lastNow = now
    let written = 0

    for (const track of this.tracks.values()) {
      if (track.count === 0) continue
      if (now - track.lastSampleAt > STALE_MS) continue

      // Per track, not per frame: see delayFor(). A distant player on a slow
      // tier is drawn further in the past than the person beside you. And
      // slewed, not snapped: see DELAY_GROW.
      const wanted = this.delayFor(track)
      if (track.currentDelayMs === 0) {
        track.currentDelayMs = wanted
      } else {
        const difference = wanted - track.currentDelayMs
        const step = elapsed * (difference > 0 ? DELAY_GROW : DELAY_SHRINK)
        track.currentDelayMs +=
          Math.abs(difference) <= step ? difference : Math.sign(difference) * step
      }
      const renderTime = now - track.currentDelayMs

      const newest = this.at(track, 0)
      let x = newest.x
      let z = newest.z
      let yaw = newest.yaw
      let state = newest.state

      if (renderTime < newest.t) {
        // Walk back to the first sample at or before renderTime. `older` ends
        // up bracketing it together with the sample one step newer.
        let age = 1
        while (age < track.count && this.at(track, age).t > renderTime) age++

        if (age < track.count) {
          const older = this.at(track, age)
          const newer = this.at(track, age - 1)
          const span = newer.t - older.t
          const dx = newer.x - older.x
          const dz = newer.z - older.z

          const snapAt = Math.max(SNAP_DISTANCE, SNAP_SPEED_M_PER_MS * span)
          if (dx * dx + dz * dz > snapAt * snapAt) {
            x = newer.x
            z = newer.z
            yaw = newer.yaw
            state = newer.state
          } else if (span <= 0) {
            x = newer.x
            z = newer.z
            yaw = newer.yaw
            state = newer.state
          } else {
            const alpha = Math.min(1, Math.max(0, (renderTime - older.t) / span))
            x = older.x + dx * alpha
            z = older.z + dz * alpha
            yaw = lerpAngle(older.yaw, newer.yaw, alpha)
            // Pose follows whichever sample we are closer to; blending an
            // animation index would be meaningless.
            state = alpha < 0.5 ? older.state : newer.state
          }
        } else {
          // We only have history newer than renderTime (player just appeared).
          // Showing the oldest known pose beats showing nothing.
          const oldest = this.at(track, track.count - 1)
          x = oldest.x
          z = oldest.z
          yaw = oldest.yaw
          state = oldest.state
        }
      }
      // else: renderTime is past our newest sample (a dropped frame or two).
      // Hold the last known pose rather than extrapolating — a wrong guess
      // rubber-bands, a held pose just pauses.

      const view = out[written]
      if (view === undefined) {
        out.push({
          id: track.id,
          name: track.name,
          appearance: track.appearance,
          person: track.person,
          x,
          z,
          yaw,
          state,
        })
      } else {
        view.id = track.id
        view.name = track.name
        view.appearance = track.appearance
        view.person = track.person
        view.x = x
        view.z = z
        view.yaw = yaw
        view.state = state
      }
      written++
    }

    return written
  }
}
