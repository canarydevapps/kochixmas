/**
 * TWO-FINGER PINCH ZOOM, as pure numbers.
 *
 * The pinch drives the same zoom offset as the scroll wheel (metres added to the
 * resting boom, `FollowCameraInput.zoom`) under the same clamp, so the two can
 * be mixed freely. Spreading the fingers zooms IN (a shorter boom), pinching
 * them together zooms OUT, the way every map and photo app does it.
 *
 * The mapping is logarithmic in the finger span: doubling the span takes
 * `PINCH_METRES_PER_DOUBLING` off the boom whatever the starting span, so a
 * pinch feels the same on a small phone and a big tablet. It is measured from
 * the span and zoom at the START of the gesture, not frame to frame, so it
 * cannot drift: open and close the fingers back to where they began and the
 * zoom is back where it began.
 */

import type { FollowCameraConfig } from './followCamera'

/** Metres of boom per doubling (or halving) of the finger span. */
export const PINCH_METRES_PER_DOUBLING = 2.5
/** A start span under this (CSS px) is two fingers on top of each other: no pinch. */
export const PINCH_MIN_SPAN = 12

type ZoomRange = Pick<FollowCameraConfig, 'distance' | 'minDistance' | 'maxDistance'>

/** The zoom offset's legal range: the boom stays in [minDistance, maxDistance]. Shared with the wheel. */
export function clampZoom(zoom: number, cfg: ZoomRange): number {
  const lo = cfg.minDistance - cfg.distance
  const hi = cfg.maxDistance - cfg.distance
  return Math.min(hi, Math.max(lo, zoom))
}

/** The zoom offset for a pinch now at `span` px that began at `startSpan` px with `startZoom`. */
export function pinchZoom(startZoom: number, startSpan: number, span: number, cfg: ZoomRange): number {
  if (!(startSpan >= PINCH_MIN_SPAN) || !(span > 0) || !Number.isFinite(span)) return clampZoom(startZoom, cfg)
  return clampZoom(startZoom - PINCH_METRES_PER_DOUBLING * Math.log2(span / startSpan), cfg)
}
