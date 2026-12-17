/**
 * The small amount of statistics a frame-time measurement actually needs.
 *
 * WHY MEDIAN AND P95 AND NOT THE MEAN. Frame times are not normally
 * distributed. They are a tight floor with a long tail of garbage collection,
 * shader compilation, texture uploads and -- on this machine today -- nine
 * other agents' builds. A mean of such a sample is pulled around by the tail
 * and is a number no frame ever took. The median says what a typical frame
 * costs; p95 says what the stutter costs; the pair is what you budget against.
 *
 * WHY A TRIMMED MINIMUM IS REPORTED TOO. On a contended machine the *floor* is
 * the most transferable figure you have: it is the cost when nothing else was
 * competing, which is the closest this box can get to a quiet measurement.
 * p05 rather than the raw minimum, because a single absurdly low sample is
 * usually a disjointed GPU clock or a frame that drew nothing.
 */

export type Summary = {
  /** How many samples went into this. */
  n: number
  /** 5th percentile -- the uncontended floor. */
  p05: number
  median: number
  /** 95th percentile -- the stutter. */
  p95: number
  mean: number
}

const EMPTY: Summary = { n: 0, p05: 0, median: 0, p95: 0, mean: 0 }

export function summarise(samples: readonly number[]): Summary {
  if (samples.length === 0) return EMPTY
  const sorted = [...samples].sort((a, b) => a - b)
  let total = 0
  for (const value of sorted) total += value
  return {
    n: sorted.length,
    p05: quantile(sorted, 0.05),
    median: quantile(sorted, 0.5),
    p95: quantile(sorted, 0.95),
    mean: total / sorted.length,
  }
}

/** Linear-interpolated quantile of an ALREADY SORTED array. */
export function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0
  if (sorted.length === 1) return sorted[0]
  const pos = (sorted.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return sorted[lo]
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

/** Round to `places` decimals for reporting. Keeps logs readable. */
export function round(value: number, places = 2): number {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}
