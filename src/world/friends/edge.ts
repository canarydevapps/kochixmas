/**
 * Where an off-screen pointer goes: the point on the screen's edge in the
 * direction of something you cannot see, and the angle to point it at.
 *
 * Pure arithmetic over plain numbers so it can be tested without a camera.
 */

export type EdgePlacement = {
  /** CSS pixels from the top-left of the viewport. */
  x: number
  y: number
  /** Radians, screen space: 0 points right, PI/2 points down. */
  angle: number
  /** True when the target is on screen (no edge arrow needed). */
  onScreen: boolean
}

export function emptyPlacement(): EdgePlacement {
  return { x: 0, y: 0, angle: 0, onScreen: false }
}

/**
 * @param ndcX, ndcY  the target projected to normalised device coordinates
 * @param behind      the target is behind the camera (its projection is
 *                    mirrored through the centre, so it is flipped back here)
 * @param width, height  viewport in CSS pixels
 * @param margin      how far in from the edge the pointer sits, in pixels
 */
export function placeOnEdge(
  ndcX: number,
  ndcY: number,
  behind: boolean,
  width: number,
  height: number,
  margin: number,
  out: EdgePlacement,
): EdgePlacement {
  const halfW = Math.max(1, width / 2)
  const halfH = Math.max(1, height / 2)

  if (!behind && ndcX >= -1 && ndcX <= 1 && ndcY >= -1 && ndcY <= 1) {
    out.onScreen = true
    out.x = halfW + ndcX * halfW
    out.y = halfH - ndcY * halfH
    out.angle = Math.PI / 2
    return out
  }

  // Direction from the centre, in pixels, y down.
  let dx = (Number.isFinite(ndcX) ? ndcX : 0) * halfW
  let dy = -(Number.isFinite(ndcY) ? ndcY : 0) * halfH
  if (behind) {
    dx = -dx
    dy = -dy
    // Straight behind: there is no left or right to prefer, so point down —
    // "turn around" reads best as an arrow at the bottom.
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) dy = 1
    // Something behind you is never "on screen", even if it projects to the
    // middle: push it out to the edge.
  }
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) dy = 1

  const limitX = Math.max(1, halfW - margin)
  const limitY = Math.max(1, halfH - margin)
  const scaleX = Math.abs(dx) > 1e-9 ? limitX / Math.abs(dx) : Infinity
  const scaleY = Math.abs(dy) > 1e-9 ? limitY / Math.abs(dy) : Infinity
  const scale = Math.min(scaleX, scaleY)

  out.onScreen = false
  out.x = halfW + dx * scale
  out.y = halfH + dy * scale
  out.angle = Math.atan2(dy, dx)
  return out
}

/** "40 m", "1.2 km". Whole metres below a kilometre. */
export function formatDistance(metres: number): string {
  if (!Number.isFinite(metres) || metres < 0) return ''
  if (metres < 1000) return `${Math.max(1, Math.round(metres))} m`
  return `${(metres / 1000).toFixed(1)} km`
}
