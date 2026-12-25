/**
 * The step chart for one round of the dance game.
 *
 * A chart is a list of notes, each a lane (0..3) and a time in BEATS from the
 * start of the round. Beats, not seconds, because the round plays against the
 * DJ's own beat clock (`veli/dj/beat.ts`): a note on beat 8 lands on the ninth
 * kick of the round whatever the tempo is at that hour.
 *
 * Seeded and pure. A dance-off sends both players nothing but a seed, so the
 * same seed must give the same chart on every phone and every build. The RNG
 * is integer-only for that reason (no Math.random, no float drift).
 */

export const LANES = 4

export type Note = {
  /** Beats from the round's first beat. Whole beats or half beats. */
  readonly beat: number
  /** 0..LANES-1, left to right. */
  readonly lane: number
}

export type Chart = {
  readonly seed: number
  readonly bars: number
  /** Sorted by beat; never two notes at the same beat. */
  readonly notes: readonly Note[]
  /** Length of the round in beats (bars x 4). */
  readonly lengthBeats: number
}

export const BEATS_PER_BAR = 4

/** A solo round aims for this many seconds, whatever the tempo: short and
 *  snappy, then play again. */
export const SOLO_TARGET_SECONDS = 10
/** Dance-offs are fixed in bars so both players get the identical chart:
 *  five bars is 9-12.5 s at 96-132 BPM. */
export const DUEL_BARS = 5
export const MIN_BARS = 4
export const MAX_BARS = 24

/** mulberry32: small, fast, and identical on every JS engine. */
export function createChartRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Bars for a solo round at this tempo: about 10 s, i.e. 8-12 s at 96-132 BPM. */
export function barsForRound(bpm: number, seconds = SOLO_TARGET_SECONDS): number {
  const safeBpm = Number.isFinite(bpm) && bpm > 1 ? bpm : 120
  const bars = Math.round((seconds * safeBpm) / 60 / BEATS_PER_BAR)
  return Math.min(MAX_BARS, Math.max(MIN_BARS, bars))
}

/** How long a round of `bars` lasts at `bpm`, in seconds. */
export function roundSeconds(bars: number, bpm: number): number {
  return (bars * BEATS_PER_BAR * 60) / bpm
}

/**
 * Builds the chart. Shape of a round:
 *   - the first bar is gentle (beats 1 and 3 only) so nobody misses the start;
 *   - density climbs through the round: more beats filled, then off-beats;
 *   - the last bar of every four is a fill (more off-beats);
 *   - the final bar ends on its downbeat, so the round finishes on the kick.
 * Lanes wander rather than jump about, and never hit one lane three times in a
 * row, which is what keeps it playable with four fingers.
 */
export function generateChart(seed: number, bars: number): Chart {
  const safeBars = Math.min(MAX_BARS, Math.max(1, Math.floor(bars)))
  const rng = createChartRng(seed)
  const notes: Note[] = []
  let lastLane = Math.floor(rng() * LANES)
  let sameRun = 0

  const pickLane = (): number => {
    let lane: number
    const roll = rng()
    if (roll < 0.45) lane = lastLane + (rng() < 0.5 ? -1 : 1)
    else if (roll < 0.6) lane = lastLane
    else lane = Math.floor(rng() * LANES)
    lane = ((lane % LANES) + LANES) % LANES
    if (lane === lastLane) {
      sameRun++
      if (sameRun >= 2) {
        lane = (lane + 1 + Math.floor(rng() * (LANES - 1))) % LANES
        sameRun = 0
      }
    } else {
      sameRun = 0
    }
    lastLane = lane
    return lane
  }

  for (let bar = 0; bar < safeBars; bar++) {
    const base = bar * BEATS_PER_BAR
    const progress = safeBars > 1 ? bar / (safeBars - 1) : 0
    const isLast = bar === safeBars - 1
    const isFill = bar % 4 === 3 && !isLast

    if (bar === 0) {
      notes.push({ beat: base, lane: pickLane() })
      notes.push({ beat: base + 2, lane: pickLane() })
      continue
    }
    if (isLast) {
      notes.push({ beat: base, lane: pickLane() })
      notes.push({ beat: base + 2, lane: pickLane() })
      continue
    }

    const onBeatChance = 0.7 + 0.25 * progress
    const offBeatChance = isFill ? 0.35 + 0.35 * progress : 0.05 + 0.25 * progress
    for (let beat = 0; beat < BEATS_PER_BAR; beat++) {
      // The downbeat is always a note: it is what the player locks on to.
      if (beat === 0 || rng() < onBeatChance) {
        notes.push({ beat: base + beat, lane: pickLane() })
      }
      if (rng() < offBeatChance) {
        notes.push({ beat: base + beat + 0.5, lane: pickLane() })
      }
    }
  }

  return { seed, bars: safeBars, notes, lengthBeats: safeBars * BEATS_PER_BAR }
}

/** A seed for a solo round. Not shared with anyone, so any source will do. */
export function randomSeed(): number {
  return (Math.floor(Math.random() * 0x7fffffff) + 1) >>> 0
}
