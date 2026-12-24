/**
 * BALLOON SHOOT: the board and the shot, with no drawing in them.
 *
 * The board is described in its own flat coordinates, 0..1 across (x) and
 * 0..1 down (y), so the canvas can draw it at any size. Balloons are tied to
 * the board in a grid and sway a little on their strings, which is the whole
 * challenge with a toy air gun at two metres: you aim where the balloon is
 * going to be. Two smaller gold balloons are worth three each.
 *
 * Everything takes an injected `rng` and an explicit time so tests are exact.
 */

export const SHOTS_PER_ROUND = 8
export const BALLOON_COLS = 6
export const BALLOON_ROWS = 4
/** Radius of an ordinary balloon, board units (of the board's width). */
export const BALLOON_RADIUS = 0.052
export const GOLD_RADIUS = 0.04
export const GOLD_POINTS = 3
export const GOLD_COUNT = 2
/** Most a balloon sways sideways on its string, board units. */
export const SWAY = 0.018
/** Sway speed, radians a second. */
export const SWAY_RATE = 1.7
/** The highest score a round can make: both golds and six more. */
export const BALLOON_MAX_SCORE = GOLD_COUNT * GOLD_POINTS + (SHOTS_PER_ROUND - GOLD_COUNT)

/** Plain festival balloon colours: red, yellow, blue, green, pink, orange. */
export const BALLOON_COLOURS = ['#e53935', '#fdd835', '#1e88e5', '#43a047', '#ec407a', '#fb8c00'] as const
export const GOLD_COLOUR = '#ffcf40'

export type Balloon = {
  /** Rest position, board units. */
  x: number
  y: number
  radius: number
  /** Index into BALLOON_COLOURS, or -1 for gold. */
  colour: number
  points: number
  /** Sway phase, radians. */
  phase: number
  popped: boolean
}

/** A fresh board: a grid with a few random gaps and two gold balloons. */
export function makeBoard(rng: () => number = Math.random): Balloon[] {
  const balloons: Balloon[] = []
  const left = 0.16
  const right = 0.84
  const top = 0.18
  const bottom = 0.72
  for (let row = 0; row < BALLOON_ROWS; row++) {
    for (let col = 0; col < BALLOON_COLS; col++) {
      // Every other row is offset half a step, like a real board.
      const stagger = row % 2 === 1 ? 0.5 : 0
      const cols = row % 2 === 1 ? BALLOON_COLS - 1 : BALLOON_COLS
      if (col >= cols) continue
      const x = left + ((right - left) * (col + 0.5 + stagger)) / BALLOON_COLS
      const y = top + ((bottom - top) * row) / (BALLOON_ROWS - 1)
      balloons.push({
        x,
        y,
        radius: BALLOON_RADIUS,
        colour: Math.floor(rng() * BALLOON_COLOURS.length) % BALLOON_COLOURS.length,
        points: 1,
        phase: rng() * Math.PI * 2,
        popped: false,
      })
    }
  }
  // Two distinct balloons turn gold.
  const picked = new Set<number>()
  let guard = 0
  while (picked.size < GOLD_COUNT && guard++ < 100) {
    picked.add(Math.floor(rng() * balloons.length) % balloons.length)
  }
  for (const i of picked) {
    balloons[i].colour = -1
    balloons[i].radius = GOLD_RADIUS
    balloons[i].points = GOLD_POINTS
  }
  return balloons
}

/** Where a balloon is drawn at time `t` seconds: its rest spot plus its sway. */
export function balloonX(b: Balloon, t: number): number {
  return b.x + Math.sin(t * SWAY_RATE + b.phase) * SWAY
}

export function balloonY(b: Balloon, t: number): number {
  return b.y + Math.sin(t * SWAY_RATE * 0.7 + b.phase * 1.3) * SWAY * 0.4
}

/**
 * Which balloon a shot at (x, y) hits at time `t`: the nearest whole balloon
 * whose circle contains the point, or -1. `aspect` is the board's
 * height / width, so a circle drawn round on a wide board is tested round.
 */
export function shotHit(balloons: readonly Balloon[], x: number, y: number, t: number, aspect = 1): number {
  let best = -1
  let bestD = Infinity
  for (let i = 0; i < balloons.length; i++) {
    const b = balloons[i]
    if (b.popped) continue
    const dx = x - balloonX(b, t)
    const dy = (y - balloonY(b, t)) * aspect
    const d = Math.hypot(dx, dy)
    if (d <= b.radius && d < bestD) {
      bestD = d
      best = i
    }
  }
  return best
}

/** Fire one shot: pops what it hits and returns the points it scored. */
export function fireShot(balloons: Balloon[], x: number, y: number, t: number, aspect = 1): { hit: number; points: number } {
  const hit = shotHit(balloons, x, y, t, aspect)
  if (hit < 0) return { hit, points: 0 }
  balloons[hit].popped = true
  return { hit, points: balloons[hit].points }
}

/**
 * The little drift of a hand holding a toy gun out, board units. Not random:
 * two slow sines, so a steady player can learn to time it.
 */
export function handDrift(t: number, out: { x: number; y: number }): { x: number; y: number } {
  out.x = Math.sin(t * 1.9) * 0.008 + Math.sin(t * 0.73 + 1) * 0.006
  out.y = Math.cos(t * 1.4 + 0.5) * 0.007
  return out
}
