/**
 * Single source of truth for the event. Change the year, moment or place names
 * here — nothing in the 3D world hard-codes them.
 */
export const EVENT = {
  city: 'Kochi',
  venue: 'Marine Drive',
  year: 2027,
  /** Midnight IST on 1 Jan 2027. IST is UTC+5:30, so that is 18:30 UTC on 31 Dec. */
  target: new Date('2026-12-31T18:30:00Z'),
} as const

/** How long the finale keeps going after midnight before easing back. */
export const FINALE_DURATION_MS = 10 * 60 * 1000
