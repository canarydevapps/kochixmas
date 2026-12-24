/**
 * RING TOSS: the rules and the throw, with no drawing in them.
 *
 * The table is described in its own flat coordinates:
 *   u  across the table, -1 (left) .. +1 (right)
 *   v  into the table,    0 (front edge, by your hands) .. 1 (back edge)
 * It is a stepped table, three steps of pegs (bottle necks) rising to the
 * prize shelf, and the higher the step the more a ringer is worth.
 *
 * A throw is: hold to build power (it swings up and back down, so holding
 * forever is not a strategy), release to throw. Power sets how far into the
 * table the ring lands, the aim sets where across. The hand shakes a little,
 * so two identical throws do not land in the same spot.
 *
 * Landing: inside RINGER of a peg is a clean ringer. Inside RIM it catches the
 * rim, wobbles, and either drops on or slides off — the nearer the middle, the
 * likelier it drops on. Everything takes an injected `rng` so tests are exact.
 */

export const RINGS_PER_ROUND = 5

/** Distance (table units) inside which a ring drops cleanly over a peg. */
export const RINGER = 0.075
/** Distance inside which it catches the rim and wobbles. */
export const RIM = 0.14
/** Best chance a wobbling ring drops on, at the inner edge of the rim band. */
export const RIM_SETTLE_CHANCE = 0.5
/** Depth counts this much more than width: the table is seen foreshortened. */
export const DEPTH_WEIGHT = 1.6
/** Standard-ish deviation of the hand's shake, table units. */
export const HAND_SHAKE = 0.022
/** Seconds for power to climb from 0 to full (then it falls back again). */
export const POWER_RISE_SECONDS = 0.9
/** Nearest and furthest a throw can land, v. */
export const NEAR_V = 0.1
export const FAR_V = 0.98
/** How far across the table the aim can go. */
export const AIM_LIMIT = 0.9

export type Peg = {
  u: number
  v: number
  /** Which step it stands on, 0 front .. 2 back. */
  step: number
  /** Points for a ringer on it. */
  points: number
}

/** Rows of pegs, front to back: 4 worth 1, 3 worth 2, 2 worth 3. */
export const PEGS: readonly Peg[] = [
  { u: -0.6, v: 0.3, step: 0, points: 1 },
  { u: -0.2, v: 0.3, step: 0, points: 1 },
  { u: 0.2, v: 0.3, step: 0, points: 1 },
  { u: 0.6, v: 0.3, step: 0, points: 1 },
  { u: -0.4, v: 0.56, step: 1, points: 2 },
  { u: 0, v: 0.56, step: 1, points: 2 },
  { u: 0.4, v: 0.56, step: 1, points: 2 },
  { u: -0.2, v: 0.8, step: 2, points: 3 },
  { u: 0.2, v: 0.8, step: 2, points: 3 },
]

/** The highest score a round can make: every ring on a back peg. */
export const RING_TOSS_MAX_SCORE = RINGS_PER_ROUND * 3

/**
 * Power for how long the button has been held. Climbs to 1 over
 * POWER_RISE_SECONDS, falls back to 0 over the same, and repeats.
 */
export function powerAt(heldSeconds: number): number {
  if (!(heldSeconds > 0)) return 0
  const cycle = (heldSeconds / POWER_RISE_SECONDS) % 2
  return cycle <= 1 ? cycle : 2 - cycle
}

export function clampAim(u: number): number {
  return Math.max(-AIM_LIMIT, Math.min(AIM_LIMIT, u))
}

/** Where a throw of this power and aim WOULD land with a perfectly still hand. */
export function idealLanding(aim: number, power: number): { u: number; v: number } {
  const p = Math.max(0, Math.min(1, power))
  return { u: clampAim(aim), v: NEAR_V + (FAR_V - NEAR_V) * p }
}

/** A cheap bell-ish number in about -1..1 from two uniform draws. */
function shake(rng: () => number): number {
  return rng() + rng() - 1
}

/** Where it actually lands: the ideal spot plus the hand's shake. */
export function landingFor(
  aim: number,
  power: number,
  rng: () => number = Math.random,
): { u: number; v: number } {
  const ideal = idealLanding(aim, power)
  return {
    u: ideal.u + shake(rng) * HAND_SHAKE * 2,
    v: Math.max(0, Math.min(1.05, ideal.v + shake(rng) * HAND_SHAKE * 2)),
  }
}

/** Distance from a landing spot to a peg, in table units, depth weighted. */
export function pegDistance(u: number, v: number, peg: Peg): number {
  return Math.hypot(u - peg.u, (v - peg.v) * DEPTH_WEIGHT)
}

export type TossResult = {
  kind: 'ringer' | 'rim-on' | 'rim-off' | 'miss'
  /** Index into PEGS, or -1 for a miss. */
  peg: number
  points: number
}

/**
 * Judge a landing. A peg already wearing a ring still takes another (they
 * stack on a bottle neck), so `occupied` is not needed.
 */
export function judgeToss(u: number, v: number, rng: () => number = Math.random): TossResult {
  let best = -1
  let bestDistance = Infinity
  for (let i = 0; i < PEGS.length; i++) {
    const d = pegDistance(u, v, PEGS[i])
    if (d < bestDistance) {
      bestDistance = d
      best = i
    }
  }
  if (best < 0 || bestDistance >= RIM) return { kind: 'miss', peg: -1, points: 0 }
  const peg = PEGS[best]
  if (bestDistance < RINGER) return { kind: 'ringer', peg: best, points: peg.points }
  // On the rim: the further out, the less likely it drops on.
  const t = (bestDistance - RINGER) / (RIM - RINGER)
  const chance = RIM_SETTLE_CHANCE * (1 - t)
  return rng() < chance
    ? { kind: 'rim-on', peg: best, points: peg.points }
    : { kind: 'rim-off', peg: best, points: 0 }
}

/** Seconds a throw is in the air: harder throws go further and take longer. */
export function flightSeconds(power: number): number {
  return 0.45 + 0.35 * Math.max(0, Math.min(1, power))
}

/** Height of the ring above the table during its flight, table units. */
export function arcHeight(t: number, power: number): number {
  const k = Math.max(0, Math.min(1, t))
  return 4 * (0.18 + 0.22 * Math.max(0, Math.min(1, power))) * k * (1 - k)
}
