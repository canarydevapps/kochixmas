/**
 * How holding a direction turns into ground speed.
 *
 * Split out of `ThirdPersonController.tsx` so it can be imported and measured
 * in plain Node: the controller is a `.tsx` that pulls in react-three-fiber,
 * which makes the one genuinely testable piece of movement maths unreachable
 * from a test. Nothing here touches React, three.js, a clock or the renderer.
 *
 * FRAME: metres per second, seconds of sustained input.
 *
 * THREE LAYERS, in the order the controller applies them:
 *
 *   1. THE WIND-UP (`speedForHold`). Holding a direction lengthens from a walk
 *      into a sprint over a few seconds. Terrain-blind on purpose.
 *   2. THE TERRAIN TAX (`terrainPace`, `holdGain`). What the ground costs: the
 *      grade under your feet and the surface they are on. This is the layer
 *      that makes a hill cost something rather than merely exist.
 *   3. THE RATE LIMIT (`stepSpeed`). What a body can do about a change of
 *      target: 30 m/s^2 pushing off, 36 braking (see `BODY_ACCEL`).
 *
 * GRAVITY IS NOT IN THIS FILE and that is not an omission. `physics/gravity.ts`
 * owns the one `GRAVITY`; this file needs no copy of it because g divides
 * straight out of the only place it would appear — the trunk lean on a grade is
 * atan2(g sin phi, g cos phi) = phi, mass and gravity cancelled. Where gravity
 * does size something, the climb's cost, this layer takes it from an empirical
 * observation of travel speed rather than re-deriving it from g. Both of those
 * claims are asserted numerically against the imported `GRAVITY` in
 * `tests/unit/slopeCost.test.ts`, so neither is an opinion.
 */

import { JOG_SPEED, SPRINT_SPEED, WALK_SPEED } from './body/gait'
import { clamp, smoothstep } from './body/pose'
/*
 * The surface union is imported, not restated. `audio/sources.ts` owns the list
 * of things the ground can be made of because the footstep manifest is keyed by
 * it, and a second copy of that union here is precisely the failure this file's
 * last test already guards against for SPRINT_SPEED. It is a type-only import
 * into a module that otherwise depends on nothing, so it compiles away and
 * `pose.ts`/`gait.ts` remain the only runtime imports.
 */
import type { Surface } from '../../audio/sources'

export { JOG_SPEED, SPRINT_SPEED, WALK_SPEED }
export type { Surface }

/**
 * What the PLAYER moves at, m/s. Game speeds, not the biomechanical reference
 * gaits in `body/gait.ts` (WALK_SPEED 1.4 / JOG_SPEED 3.2 / SPRINT_SPEED 5.4),
 * which stay where they are because the procedural gait, the footstep audio
 * and Tobler's cross-check below are all measured against them.
 *
 * The site is ~1.7 km across and the owner asked, twice, for much more speed
 * ("increase the speed more more more"). History: 1.4 -> 5.4 over 5.4 s
 * originally; then 2.0 / 4.2 / 5.6 / 7.5; now:
 *
 *   walk    3.0    the first tenth of a second, and a light touch on the stick
 *   jog     6.0    0.45 s into holding a direction
 *   cruise  8.5    holding a direction, no run key — reached in ~1 s
 *   sprint  13.5   holding Shift / pad A / the stick at its edge — ~0.5 s
 *
 * These are arcade speeds (13.5 m/s is above a world-record sprint), on
 * purpose: the owner wants to cross the maidan, not hike it. Water is the
 * exception and stays slow — see `PLAYER_WADE_SPEED`.
 */
export const PLAYER_SPEED = {
  walk: 3.0,
  jog: 6.0,
  cruise: 8.5,
  sprint: 13.5,
} as const

/** The fastest the player is ever asked to go on the level: the camera's
 *  framing, the turn spring and anything normalising "how fast" read this. */
export const PLAYER_TOP_SPEED = PLAYER_SPEED.sprint

/**
 * Ceiling on ground speed while WADING (feet on a floor under the water,
 * `playerNav`'s beach shallows). Wading is slow whatever the run key says:
 * an absolute cap rather than a percentage, because 60 % of a 13.5 m/s sprint
 * is still a speedboat.
 */
export const PLAYER_WADE_SPEED = 2.2

/**
 * How long you have to keep moving before each stage arrives, in seconds.
 * Holding a direction is a body getting going — a step at a walk, then a jog,
 * then flat out — but QUICKLY: the original 0.9 / 2.6 / 5.4 s ramp read as the
 * game holding the player back. With Shift the build-up accrues
 * `runMultiplier` times faster, so the sprint stage arrives at 0.5 s.
 */
export const SPEED_RAMP = {
  /** Walk only, no build-up at all. Long enough that nudging a key is a walk. */
  walkUntil: 0.1,
  /** Reaches jog speed here. */
  jogAt: 0.45,
  /** Reaches the top (cruise, or sprint with Shift) here. */
  sprintAt: 1.0,
  /** Shift multiplies how fast the build-up accrues; it does not skip stages. */
  runMultiplier: 2.0,
  /** Momentum bleeds off this many times faster than it builds. */
  decayRate: 2.2,
  /** Stand still longer than this and you start from a walk again. */
  resetAfter: 0.7,
} as const

/**
 * Ground speed for a given amount of sustained movement. Smoothstep between
 * stages rather than linear, so there is no detectable corner as you cross
 * from walking into jogging -- you feel it lengthen, you do not see it switch.
 */
export function speedForHold(
  heldSeconds: number,
  walk: number = PLAYER_SPEED.walk,
  jog: number = PLAYER_SPEED.jog,
  sprint: number = PLAYER_SPEED.sprint,
): number {
  if (heldSeconds <= SPEED_RAMP.walkUntil) return walk
  if (heldSeconds >= SPEED_RAMP.sprintAt) return sprint

  if (heldSeconds < SPEED_RAMP.jogAt) {
    const t = (heldSeconds - SPEED_RAMP.walkUntil) / (SPEED_RAMP.jogAt - SPEED_RAMP.walkUntil)
    return walk + (jog - walk) * t * t * (3 - 2 * t)
  }

  const t = (heldSeconds - SPEED_RAMP.jogAt) / (SPEED_RAMP.sprintAt - SPEED_RAMP.jogAt)
  return jog + (sprint - jog) * t * t * (3 - 2 * t)
}

/* ------------------------------------------------------------------ *
 * Getting going, and pulling up
 * ------------------------------------------------------------------ */

/**
 * How hard a body may change its ground speed, metres per second squared.
 *
 * Not a tuning preference — a measurement. A person accelerating from a stand
 * gets about 4.5 m/s^2 out of the first couple of steps, and braking from a run
 * is the harder of the two at around 6: you can plant a heel and pull up faster
 * than you can push off. Anything past that is not a body, it is a cursor.
 *
 * WHY THIS IS A RATE LIMIT AND NOT A DAMPING CONSTANT. The exponential this
 * replaces reached 0.02 m/s from a 5.4 m/s sprint in 0.35 s and 0.46 m — that
 * is 15 m/s^2, one and a half g, and it stopped the body inside a SINGLE SPRINT
 * STRIDE. No cadence, no settle and no amount of foot pinning can make that
 * look like a person stopping, because a person stopping takes two or three
 * steps to do it. With the limit, the same stop takes 0.9 s and 2.5 m, which is
 * two sprint strides, which is what it costs.
 */
export const BODY_ACCEL = {
  /**
   * Pushing off. Was 4.5 (a measured human figure) and that made every start
   * feel like wading. 30 reaches the 13.5 m/s sprint about half a second after
   * the run key goes down, which is arcade-responsive while still a visible
   * acceleration rather than a switch.
   */
  accelerate: 30,
  /** Pulling up. Braking beats pushing off: a 13.5 m/s sprint stops in about
   *  0.45 s and ~3 m, so letting go is crisp, not a skid. */
  brake: 36,
  /** The exponential underneath, so small corrections stay smooth. */
  accelDamping: 14,
  decelDamping: 20,
} as const

/**
 * Advance a ground speed one frame toward `target`.
 *
 * Exponential approach, rate-limited. The exponential is what keeps a small
 * correction — easing round a corner, crossing onto sand — from arriving as a
 * ramp; the limit is what stops a sprint dead. Pure, so the whole stopping
 * distance is a thing a test can assert rather than a thing a player notices.
 */
export function stepSpeed(current: number, target: number, dt: number): number {
  if (!(dt > 0) || !Number.isFinite(dt)) return current
  const rising = target > current
  const damping = rising ? BODY_ACCEL.accelDamping : BODY_ACCEL.decelDamping
  const limit = (rising ? BODY_ACCEL.accelerate : BODY_ACCEL.brake) * dt
  const eased = (target - current) * (1 - Math.exp(-damping * dt))
  return current + clamp(eased, -limit, limit)
}

/* ------------------------------------------------------------------ *
 * What the ground costs: grade and surface
 * ------------------------------------------------------------------ */

/**
 * TOBLER'S HIKING FUNCTION, which is where every slope number below comes from.
 *
 * `W = 6 exp(-3.5 |S + 0.05|)` km/h, S = dh/dx, the signed tangent of the
 * grade along the direction of travel. Tobler (1993) fitted it to Imhof's
 * observations of how fast people ACTUALLY travel over ground of a given
 * steepness, which is exactly the question a locomotion model has to answer —
 * not "how much oxygen does it cost", which is the question the ACSM walking
 * equation answers and which gives a very different (and wrong for us) answer.
 *
 * WHY NOT THE METABOLIC EQUATION. ACSM's `VO2 = 0.1 S + 1.8 S G + 3.5` makes
 * the vertical term 18x the horizontal one per unit grade, so holding power
 * constant gives `v(G)/v(0) = 1/(1 + 18 G)` — 0.22 on this world's gangway,
 * a crawl. Naismith's rule (1892: 5 km/h plus an hour per 600 m of ascent)
 * gives `1/(1 + 8.33 G)` = 0.38, still a labour. Both describe a loaded walker
 * sustaining a climb for an hour. Tobler describes someone getting somewhere,
 * which is what the player is doing, and it has the two properties the other
 * two lack and that a person on a ramp genuinely has:
 *
 *   - A GENTLE DOWNHILL IS FASTER THAN LEVEL. The peak is at S = -0.05, where
 *     you travel 1.19x your level speed. Monotone models cannot express this.
 *   - A STEEP DOWNHILL IS SLOWER THAN LEVEL AGAIN, because past about -10% you
 *     are braking rather than falling. That is the "downhill is faster but
 *     braked" behaviour, and it is a consequence of the model rather than two
 *     multipliers glued together.
 *
 * THE CROSS-CHECK THAT MADE ME TRUST IT: at S = 0 Tobler gives
 * 6 exp(-0.175) = 5.036 km/h = 1.399 m/s, and `WALK_SPEED` in body/gait.ts —
 * authored years apart and against a walk cycle, not against a hiking curve —
 * is 1.4. Two independent answers to "how fast is a walk" agreeing to 0.06%
 * is not nothing. `slopeCost.test.ts` asserts it, so if either moves we find
 * out.
 */
export const TOBLER = {
  /** km/h at the peak. */
  peakSpeedKph: 6,
  /** Decay per unit grade either side of the peak. */
  decay: 3.5,
  /** The grade you travel fastest on: 5% DOWNhill, not level. */
  peakGrade: -0.05,
} as const

/**
 * Steepest grade the factors are evaluated at, as a tangent.
 *
 * 0.6 is 31 degrees. The steepest thing in this world is the jetty gangway at
 * 1 : 5.16 (0.194, 11 degrees) and nothing in `playerNav` will let you stand on
 * anything like 0.6, so this is not a gameplay limit — it is a guard, so that a
 * grade computed across a seam or from a one-frame teleport cannot produce a
 * factor of 1e-9 and park the player. At the clamp the factor is 0.12: still
 * moving, just barely.
 */
export const GRADE_LIMIT = 0.6

/**
 * How fast you travel on a grade, relative to the same effort on the level.
 *
 * `grade` is SIGNED and is the component along your heading: positive uphill.
 * It is not the magnitude of the terrain gradient. Walking across the fall line
 * of the gangway is level walking and must cost nothing, which it does here
 * because the caller resolves the gradient onto the heading before asking.
 */
export function slopeSpeedFactor(grade: number): number {
  if (!Number.isFinite(grade)) return 1
  const g = clamp(grade, -GRADE_LIMIT, GRADE_LIMIT)
  // Normalised so that level == 1 exactly: subtracting |peakGrade| divides out
  // Tobler's own level value, whatever `decay` and `peakGrade` are set to.
  return Math.exp(-TOBLER.decay * (Math.abs(g - TOBLER.peakGrade) - Math.abs(TOBLER.peakGrade)))
}

/**
 * Terrain coefficients, and the speed factor each one implies.
 *
 * The coefficients are Soule & Goldman's (1972, "Terrain coefficients for
 * energy cost prediction"), the eta term in the Pandolf load-carriage equation:
 * treadmill and blacktop 1.0, dirt road 1.1, light brush 1.2, heavy brush 1.5,
 * swampy bog 1.8, loose sand 2.1. Energy cost per metre scales with eta, so at
 * equal effort the speed scales with 1/eta, and that division is the whole
 * derivation. Nothing here is a feel multiplier.
 *
 * WHICH SURFACE IS WHICH, and why:
 *
 *   stone, bridge, wood, tar   Made surfaces, flat and firm. eta 1.0 — the
 *                             blacktop row, by construction. A hollow box deck
 *                             sounds utterly different from a flagstone and
 *                             walks identically to it; this table is not the
 *                             footstep table and must not copy its distinctions.
 *   grass    1.1, the dirt-road row. A mown maidan is not light brush (1.2):
 *            there is nothing to push through, only slightly soft ground.
 *            151,424 m2 of the site is this, so it is the one that had better
 *            be right, and 0.909 is a 9% tax you feel over a long crossing and
 *            not at all over ten metres, which is correct.
 *   sand     1.5, the heavy-brush row, NOT loose sand's 2.1. See below.
 *   pontoon  1.1, the dirt-road row. Firm underfoot but not FIXED: timber on
 *            sealed drums with water against them, so part of each push-off
 *            heaves the float instead of moving you. That is a real loss and
 *            the dirt-road coefficient is the smallest published one that
 *            represents "firm but lossy". Marked here as the one entry reached
 *            by analogy rather than by reading a row.
 *   matting  1.0. Rubber safety surfacing is ELASTIC, not plastic: Kerdok et
 *            al. (2002) found the metabolic cost of running FELL by up to 12%
 *            on compliant tracks, because the surface gives the energy back,
 *            which is the opposite of sand (Lejeune et al. 1998: 2.1-2.7x on
 *            dry sand, energy absorbed and not returned). Playground matting is
 *            tuned for head-impact attenuation rather than for return at
 *            running stride frequency, so claiming the speed-up would be
 *            inventing; 1.0 is the honest answer and the one place a measured
 *            effect was available and deliberately not taken.
 *
 * THE SANDPIT. `audio/site.ts` reports the park's play sandpit as `sand`, the
 * same code as the 12,192 m2 wetted strip along both banks, and one number has
 * to serve both. They are not the same material: the shore band is wetted and
 * packed (heavy brush, 1.5) and a play pit is dry and loose (2.1). 1.5 is the
 * right compromise and not a close call — the shore outnumbers the pit by three
 * orders of magnitude by area, and the pit is 3 m across, so the penalty lands
 * on two steps and is invisible. It is also not WRONG for the pit, merely
 * understated: loose sand does slow a child down, and a play area that silently
 * ignored it would be the stranger result. Splitting them needs a new surface
 * code, which is `audio/sources.ts`'s to give, and is not worth it.
 *
 * NOTE for whoever wires this up: 0.667 for sand lands within 2.6% of the 0.65
 * that `Scene.tsx` has been using as a hand-set figure. That is the existing
 * number being vindicated by the coefficient rather than replaced by it.
 */
export const TERRAIN_COEFFICIENT: Readonly<Record<Surface, number>> = {
  tar: 1.0,
  stone: 1.0,
  bridge: 1.0,
  wood: 1.0,
  matting: 1.0,
  // 1.02, not the dirt-road 1.1: the owner found the 9 % tax across 151,424 m2
  // of maidan read as the game dragging its feet. 2 % keeps grass a shade
  // softer than paving (the order surfaceTax.test pins) without the drag.
  grass: 1.02,
  pontoon: 1.1,
  sand: 1.5,
} as const

/** `1 / eta` for every surface: the speed factor the coefficient implies. */
export const SURFACE_SPEED_FACTOR: Readonly<Record<Surface, number>> = Object.freeze(
  Object.fromEntries(
    (Object.keys(TERRAIN_COEFFICIENT) as Surface[]).map((s) => [s, 1 / TERRAIN_COEFFICIENT[s]]),
  ) as Record<Surface, number>,
)

/** Speed factor for the ground under the feet. */
export function surfaceSpeedFactor(surface: Surface): number {
  return SURFACE_SPEED_FACTOR[surface] ?? 1
}

/**
 * The whole terrain tax: grade times surface.
 *
 * `surfaceFactor` is a number rather than a `Surface` so that this drops
 * straight into the controller's existing `surfaceSpeedAt` plumbing without
 * widening its signature. Multiplicative because the two costs are
 * independent — a coefficient is a cost per metre of PATH and a grade is a cost
 * per metre of RISE, and running up a sandy ramp genuinely costs you both.
 */
export function terrainPace(grade: number, surfaceFactor = 1): number {
  const s = Number.isFinite(surfaceFactor) ? Math.max(0, surfaceFactor) : 1
  return slopeSpeedFactor(grade) * s
}

/**
 * Multiplier on how fast the wind-up accrues, for the ground you are on.
 *
 * WHY THE RAMP NEEDS THIS AT ALL. `held` is seconds of sustained input, and
 * `speedForHold` turns it into a gait. Scale only the OUTPUT by the terrain and
 * you still reach "sprint stage" after the same 5.4 s on an 11-degree ramp as
 * on the maidan, and then get quietly divided by two — which reads as the game
 * holding you back, because the body is doing a full sprint cycle at 2.7 m/s.
 * Scale the ACCRUAL as well and you simply do not get there: eleven seconds of
 * climbing to reach a stage you reach in five on the flat, which is the right
 * story and the one a player can see.
 *
 * It is the same factor, not a second constant, and the argument for that is
 * that progress toward a run is DISTANCE, not time: if the hill has halved your
 * pace you have covered half as much ground and you are half as far into your
 * run-up. The terminal speed is untouched by this — it is set by
 * `speedForHold`'s plateau times `terrainPace` — so this changes only the
 * transient, and cannot double-count.
 */
export function holdGain(grade: number, surfaceFactor = 1): number {
  return terrainPace(grade, surfaceFactor)
}

/**
 * Signed grade along the path, from a rise and a horizontal run.
 *
 * Returns 0 rather than Infinity for a zero run, which is the frame the player
 * is standing still — the grade under a stationary body is unmeasurable from
 * two heights and must not be allowed to be a large number.
 */
export function alongGrade(rise: number, run: number): number {
  if (!Number.isFinite(rise) || !Number.isFinite(run) || !(run > 1e-6)) return 0
  return clamp(rise / run, -GRADE_LIMIT, GRADE_LIMIT)
}

/**
 * How quickly the body accepts a change of grade, per second.
 *
 * THE GRADE UNDER THE FEET IS A STEP FUNCTION. The gangway's high end is the
 * head's level by construction, so the frame you cross the seam the measured
 * grade goes 0 -> 0.194 entire, and both things that read it — the speed factor
 * and the trunk lean — would take it in one frame. 6/s settles 95% of that in
 * 0.5 s, which is one walk stride, which is how long a person takes to notice a
 * ramp and set themselves against it. At 1.4 m/s that is 0.28 m of ramp walked
 * before the tax arrives: the width of one foot placement.
 *
 * `stepGrade` is exported rather than left to each caller because there must be
 * exactly ONE smoothed grade in the frame. Two low-passes with two time
 * constants would put the lean and the speed on different hills.
 */
export const GRADE_SMOOTHING = 6

/**
 * Advance a smoothed grade one frame toward the measured one.
 *
 * A non-finite target reads as LEVEL rather than as a cliff. An infinite grade
 * is a divide by a near-zero run — a bad reading, not a steep hill — and the
 * safe response to a bad reading is to stop leaning, not to lean 23 degrees and
 * crawl. A finite but absurd reading is clamped to `GRADE_LIMIT` instead,
 * because that one might be real.
 */
export function stepGrade(current: number, target: number, dt: number): number {
  if (!(dt > 0) || !Number.isFinite(dt)) return current
  const from = Number.isFinite(current) ? current : 0
  const to = Number.isFinite(target) ? clamp(target, -GRADE_LIMIT, GRADE_LIMIT) : 0
  // 1 - exp(-k dt) rather than k*dt: two frames of dt land exactly where one
  // frame of 2dt does, so the lean does not depend on the framerate.
  return from + (to - from) * (1 - Math.exp(-GRADE_SMOOTHING * dt))
}

/* ------------------------------------------------------------------ *
 * Leaning on a grade
 * ------------------------------------------------------------------ */

/**
 * Radians of trunk pitch per radian of slope, uphill and downhill.
 *
 * DERIVED, then checked against measurement. At a steady speed on a grade the
 * along-slope component of gravity is `mg sin(phi)` and the normal component is
 * `mg cos(phi)`, so the ground reaction the body has to produce is tilted from
 * the surface normal by exactly `phi = atan(grade)`; to put the centre of mass
 * where that line passes through it, the trunk inclines by the same angle.
 * That is the 1.0 prediction. The ramp gait studies (Leroux et al. 2002; Lay,
 * Hass & Gregor 2006) measure about 7.5 degrees of extra trunk flexion on a
 * 10-degree incline, i.e. 0.75 of it, the rest being taken up at the hip and by
 * the legs shortening — so 0.75 is the mechanics corrected by what bodies
 * actually do.
 *
 * DOWNHILL IS NOT THE MIRROR OF IT, and that asymmetry is the whole reason this
 * is two numbers. The same derivation predicts an equal lean BACK, but the
 * measurements do not show one: descending is braked at the knee and the ankle,
 * not by hanging the trunk behind the feet, and the same studies find only
 * 2-4 degrees of extension at -10 degrees. 0.3 is that, and it is why walking
 * down the gangway looks different from walking up it rather than reversed.
 *
 * SIGN: positive is forward flexion, matching `pose.ts` (pitch positive moves
 * the far end of the segment toward the facing direction). A negative return is
 * extension — leaning back.
 */
export const SLOPE_LEAN = {
  uphill: 0.75,
  downhill: 0.3,
} as const

/**
 * Grade band over which the two gains are blended, as a tangent.
 *
 * 0.02 is 1.1 degrees, and the lean anywhere inside the band is under a degree,
 * so this changes nothing anyone can see. It exists because `uphill` and
 * `downhill` differ, which would otherwise leave a corner in lean-against-grade
 * at level ground, and the one thing this codebase has already decided it cares
 * about is that nothing the player feels has a corner in it (see the stage
 * boundaries in `speedRamp.test.ts`).
 */
export const LEAN_BLEND_GRADE = 0.02

/**
 * Trunk pitch to add for a grade, radians, positive forward.
 *
 * This is a whole-trunk angle. `body/gait.ts` composes its `lean` out of a
 * pelvis share, a spine share and a torso share that sum to it, so this value
 * is in the same units as that `lean` and is meant to be added to it.
 */
export function slopeLean(grade: number): number {
  if (!Number.isFinite(grade)) return 0
  const g = clamp(grade, -GRADE_LIMIT, GRADE_LIMIT)
  const blend = smoothstep((g + LEAN_BLEND_GRADE) / (2 * LEAN_BLEND_GRADE))
  const gain = SLOPE_LEAN.downhill + (SLOPE_LEAN.uphill - SLOPE_LEAN.downhill) * blend
  return Math.atan(g) * gain
}
