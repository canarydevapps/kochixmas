/**
 * THE BODY'S VERTICAL DYNAMICS — gravity, falling, landing, and steps.
 *
 * Until this module existed the player had no vertical state at all. The
 * controller read `nav.groundAt(...).y` and wrote it straight onto
 * `position.y`, every frame, unconditionally. That is not "no gravity": it is
 * INFINITE gravity and infinite legs at the same time. Walk off a ledge and
 * the body does not fall, it TELEPORTS to the surface below, in one frame, and
 * arrives with no speed, no sound and no compression. Walk onto a plinth and
 * it teleports up. There was no number anywhere in the tree that said how hard
 * the world pulls — `grep -rn 'GRAVITY\|9\.81' src/world/avatar src/world/navigation`
 * returned nothing.
 *
 * So: one constant, one state, one step function, measured rather than
 * asserted. No React, no three.js, no clock — this file runs in bare Node, is
 * allocation-free per frame, and every claim in this header is checked in
 * `tests/unit/bodyGravity.test.ts`.
 *
 * FRAME: world metres, +y up. `y` is the WALKING SURFACE under the feet, the
 * same quantity `GroundSample.y` and `PlayerMove.y` carry, so a grounded body
 * reads exactly as it did before this module landed.
 *
 * ---------------------------------------------------------------------------
 * WHAT THE INTEGRATOR IS, AND WHY IT IS NOT SEMI-IMPLICIT EULER
 *
 * Under constant acceleration the trapezoid update
 *
 *     v1 = v0 - g dt
 *     y1 = y0 + (v0 + v1)/2 * dt      ==   y0 + v0 dt - g dt^2 / 2
 *
 * is the exact Taylor expansion of the true solution, and the acceleration IS
 * constant, so the truncation error is zero — not small, zero. Semi-implicit
 * Euler (`y1 = y0 + v1 dt`) is the usual choice and is what the brief asked for
 * as a minimum, but it accumulates `-g t dt / 2` of position error, i.e. it is
 * FIRST order: halve the timestep and the error only halves. The trapezoid
 * costs one extra add.
 *
 * MEASURED, not claimed, because this tree has just been through a camera
 * whose header said exact and whose error said first order. A 2.40 m fall
 * integrated at dt from 1/30 s down to 1/960 s lands within 7.6e-15 m of the
 * closed form at EVERY dt, and the error does not scale with dt at all — it is
 * float noise, 0 at the coarsest step and 1e-14 at the finest, because more
 * steps means more roundings. Semi-implicit Euler on the same fall is 114.5 mm
 * out at 1/30 s, and its error ratio per halving measures 2.00, 2.00, 2.00,
 * 2.00 against the 2.0 a first-order scheme predicts. The test asserts both,
 * so nobody can quietly swap one for the other: 114 mm is the body landing a
 * tenth of a second early on a 30 fps machine.
 *
 * ---------------------------------------------------------------------------
 * LANDING IS SOLVED, NOT DETECTED
 *
 * The frame that lands is the frame that would have put the feet BELOW the
 * surface. Stopping there and reporting the end-of-frame velocity makes the
 * impact speed a function of the framerate: the overshoot is up to `g dt` of
 * extra speed, 33 cm/s at 30 fps. Since the ground is flat over one frame (the
 * body covers at most 0.27 m horizontally at a sprint), the contact time
 * inside the frame has a closed form:
 *
 *     h + v0 t - g t^2 / 2 = 0   =>   t = (v0 + sqrt(v0^2 + 2 g h)) / g
 *
 * with `h` the height of the feet above the surface. The impact speed is then
 * `g t - v0`, which is identically `sqrt(v0^2 + 2 g h)` — conservation of
 * energy, to machine precision, at any framerate. Measured: a 2.40 m fall
 * reports 6.8621 m/s at every one of eight framerates from 1/30 to 1/960 and
 * the controller's own 0.05 s cap — total spread 2.9e-14 m/s.
 *
 * DEPARTURE is not solved the same way, on purpose. The body leaves an edge at
 * the frame boundary, not at the instant its centre of mass crossed: that
 * instant is a HORIZONTAL question, it belongs to `playerNav`'s substep solver,
 * and the solver does not publish where inside the frame the crossing
 * happened. Guessing it here would be a second opinion about geometry, which is
 * the mistake this file exists to stop. The cost is bounded and small — at
 * most one frame of fall not yet begun, 1.4 mm at 60 fps — and it only ever
 * delays a fall, never shortens one.
 *
 * ---------------------------------------------------------------------------
 * THE IMPACT CONTRACT — read this before consuming it
 *
 * `impactSpeed` is the DOWNWARD speed of the body at the instant of contact,
 * in metres per second, positive. It is published for EXACTLY ONE FRAME, the
 * one on which `landed` is true, and is 0 on every other frame. It is a real
 * physical quantity and not a curve: it is `sqrt(v0^2 + 2 g h)` for the fall
 * that just ended, so
 *
 *     a 0.20 m step-down lands at      0.00 m/s   (it never left the ground)
 *     a 0.25 m drop lands at           2.2147 m/s
 *     the jetty head to pontoon,
 *       1.55 m, lands at               5.5146 m/s
 *     the bridge deck, 2.40 m, at      6.8621 m/s
 *
 * Consumers (footstep gain, stance compression) should scale off this rather
 * than off a scheduled curve. Two notes that matter for that:
 *
 *   1. A LANDING IS NOT A FOOTSTEP. `landed` fires once per fall, from the
 *      body's own dynamics; the gait emits its own plants. Treat them as two
 *      events with two gains, or a landing at the end of a stride will be
 *      counted twice.
 *   2. SCALE BY ENERGY, NOT BY SPEED, if you want it to sound right. The work
 *      the legs absorb goes as v^2, so a 6.86 m/s landing is not twice a
 *      3.43 m/s one, it is four times. `impactEnergyScale` below does that
 *      conversion once, so the same curve is not re-derived in audio and in
 *      the pose layer.
 *
 * Also published, for the same consumers: `fallHeight` (metres descended in
 * the bout that just ended — the honest input to a camera shake), `airTime`
 * (seconds, including the solved sub-frame tail) and `leftGround` (one frame,
 * when the body steps off an edge, for a scuff or a held breath).
 *
 * ---------------------------------------------------------------------------
 * WHERE THE STEP THRESHOLDS COME FROM
 *
 * A body walking down a kerb does not become a projectile, and a body walking
 * down a RAMP must not flicker between the two. The threshold is the height
 * below which the foot simply finds the new ground.
 *
 * STEP_DOWN_LIMIT = 0.20 m, on the stair. During the second half of swing the
 * heel is already descending at 0.3-0.5 m/s with the ankle, knee and hip free
 * to absorb more travel than they are being given; a person descending a
 * flight of stairs has no flight phase at all. The National Building Code of
 * India caps a riser at 190 mm and the IRC kerb it also covers is 150 mm, so
 * 0.20 m is "one riser, and nothing taller": every stair and every kerb in any
 * world built to that code is WALKED, and the first thing that is not a stair
 * is FALLEN. It is also comfortably above this world's own declared largest
 * join, `jettySite.MAX_STEP` = 0.18 m — the test asserts that ordering rather
 * than trusting it, because a step the world calls legitimate and the body
 * calls a cliff would show up as the body falling at a doorway.
 *
 * And it has to clear the only real grade in the world by a wide margin. The
 * jetty gangway runs 1 : 5.16 (measured off the nav: 0.1938 m per metre). At
 * the 5.4 m/s sprint and the controller's 0.05 s delta cap, one frame covers
 * 0.27 m of ground and therefore 0.0523 m of fall. Measured on the real nav,
 * walking the real gangway down at the real sprint: 52.3 mm worst per-frame
 * drop at the 0.05 s cap, 34.9 mm at 30 fps, 17.4 mm at 60, 7.3 mm at 144 —
 * 26% of the threshold in the worst case, a 3.8x margin, and zero airborne
 * frames at every one of the four.
 *
 * For scale, the whole play volume was surveyed for the same quantity: the
 * largest vertical step between any standable point and its neighbour 50 mm
 * away is 9.69 mm, and it is a point on that same gangway. There is no ledge
 * anywhere a player can reach — every real drop is guarded by a solid or by
 * the nav's standable gate — so gravity changes nothing visible TODAY. That is
 * the point of having the number rather than inheriting the behaviour: it is
 * what makes the first plinth, stage or boat deck somebody adds behave like a
 * thing you step off, instead of teleporting the player onto it.
 *
 * STEP_UP_LIMIT = 0.45 m is not a gate — the body does not own its own XZ, the
 * nav does, so it cannot refuse to rise — it is a TRIPWIRE. 0.45 m is about
 * knee height on a 1.7 m adult and the usual limit for stepping up without
 * hands. `stepUp` reports the rise, so a surface that lifts the body further
 * than a person could step onto is a number a test can fail against. That is
 * exactly the bug this project has already shipped once: a hand-copied bridge
 * deck height left the player walking 2.4 m in mid air for a whole cycle,
 * silently, because nothing ever looked at how far the feet moved vertically.
 *
 * NO COYOTE TIME. The platformer affordance — a few frames of grace after
 * leaving an edge — is deliberately absent. The brief is realism; a real body
 * starts falling the moment its centre of mass passes the edge.
 */

/**
 * Standard gravity, metres per second squared, as a positive magnitude.
 * Down is -y, so the acceleration applied is `-GRAVITY`.
 *
 * THE ONLY COPY. Import it; do not type 9.81 again. This tree has been bitten
 * three times by a hand-copied constant going stale — LAND_RADIUS, the bridge
 * deck height, LANE_HALF_WIDTH — and the gait's ballistic arc, the footstep
 * gain and the stance compression all need this same number. A second copy
 * that drifts by a few percent is a body that falls at one rate and lands at
 * another.
 */
export const GRAVITY = 9.81

/** Step thresholds and the backstops. Metres, metres per second. */
export const BODY_GRAVITY = {
  /**
   * Below this, a drop in the surface is absorbed by the leg and the feet
   * simply find the new ground. At or above it, the body leaves the ground.
   * See the header: one stair riser.
   */
  stepDown: 0.2,
  /**
   * A rise the body is reported as having been lifted by. Not enforced — see
   * the header — but measured, so a bad surface fails a test instead of
   * popping the avatar.
   */
  stepUp: 0.45,
  /**
   * Human terminal velocity, belly to earth. Nothing in this world is tall
   * enough to approach it (the bridge deck, 2.40 m, lands at 6.86 m/s) — it is
   * here so that a surface that reports `standable: false` forever cannot run
   * the velocity off to infinity and put NaN on the avatar's transform.
   */
  terminalSpeed: 53,
  /**
   * The floor of the play volume. Still water is at -2.40 m and the lowest
   * walking surface in the world is the pontoon at -1.55 m, so a body 50 m
   * down has escaped the world, not fallen through a gap. It is held here and
   * flagged `voided` for the caller to recover; falling for ever is the one
   * failure mode that cannot be seen in a screenshot.
   */
  fallFloor: -50,
  /**
   * Feet within this of the surface count as touching it. One tenth of a
   * millimetre: big enough to swallow float noise in the sub-frame solve,
   * small enough to be invisible.
   */
  contactEpsilon: 1e-4,
} as const

/**
 * The body's vertical state. Reused every frame and allocation-free; the
 * event fields (`landed`, `leftGround`, `impactSpeed`, `stepUp`, `stepDown`)
 * describe THIS FRAME ONLY and are cleared at the top of the next step.
 */
export type BodyVertical = {
  /** Walking surface under the feet, world metres. What to draw the body at. */
  y: number
  /** Vertical velocity, m/s, positive up. Zero whenever grounded. */
  vy: number
  /** True when the feet are on the surface. */
  grounded: boolean
  /** The surface height last sampled under the feet — where the ground IS. */
  groundY: number
  /** Seconds in the air: accumulating while airborne, total of the last fall
   *  on the landing frame. Includes the solved sub-frame tail. */
  airTime: number
  /** Metres descended: so far while airborne, total on the landing frame. */
  fallHeight: number
  /** Downward speed at contact, m/s, positive. Non-zero ONLY on `landed`. */
  impactSpeed: number
  /** True for exactly one frame: the body touched down. */
  landed: boolean
  /** True for exactly one frame: the body walked off an edge. */
  leftGround: boolean
  /** Metres the surface lifted the feet this frame (a step up). */
  stepUp: number
  /** Metres the surface lowered the feet this frame without a fall. */
  stepDown: number
  /** The body fell past `fallFloor`. It is out of the world; recover it. */
  voided: boolean
  /** Height the current (or last) fall started from, world metres. */
  fallFrom: number
}

export function createBodyVertical(y = 0): BodyVertical {
  return {
    y,
    vy: 0,
    grounded: true,
    groundY: y,
    airTime: 0,
    fallHeight: 0,
    impactSpeed: 0,
    landed: false,
    leftGround: false,
    stepUp: 0,
    stepDown: 0,
    voided: false,
    fallFrom: y,
  }
}

/**
 * Put the body on the ground at `y` with no velocity and no pending events.
 *
 * For a teleport, a respawn, or the frame `PlayerNav` reports `recovered` —
 * the body was pushed out of geometry it had no business inside, and the
 * vertical state it had belongs to wherever it used to be. Without this, a
 * recovery that moves the body 6 m uphill publishes a 6 m step-up and a
 * recovery that drops it publishes a fall nobody took.
 */
export function resetBodyVertical(state: BodyVertical, y: number): BodyVertical {
  state.y = y
  state.vy = 0
  state.grounded = true
  state.groundY = y
  state.airTime = 0
  state.fallHeight = 0
  state.impactSpeed = 0
  state.landed = false
  state.leftGround = false
  state.stepUp = 0
  state.stepDown = 0
  state.voided = false
  state.fallFrom = y
  return state
}

/**
 * Seconds until a body at height `h` above the surface, moving at `v0`
 * (positive up), reaches it under gravity. `null` if it does not within `dt`.
 *
 * Exported because it is the whole of the landing claim and deserves to be
 * tested directly against `sqrt(2 g h) / g` rather than only through the
 * integrator.
 */
export function contactTime(h: number, v0: number, dt: number): number | null {
  if (!(dt > 0)) return null
  // Already at or under the surface: contact is now.
  if (h <= BODY_GRAVITY.contactEpsilon) return 0
  const disc = v0 * v0 + 2 * GRAVITY * h
  if (disc < 0) return null
  const t = (v0 + Math.sqrt(disc)) / GRAVITY
  return t <= dt ? t : null
}

/**
 * Impact scaled as the ENERGY the legs absorb, normalised so that 1 is a
 * landing from the bridge deck's 2.40 m (6.86 m/s).
 *
 * One conversion in one place. Footstep gain and stance compression both want
 * "how hard was that, 0..1", both would otherwise write `v / 6.86` — which is
 * wrong, because the work goes as v^2 — and would then write two different
 * wrong versions of it.
 */
export const IMPACT_REFERENCE_SPEED = Math.sqrt(2 * GRAVITY * 2.4)

export function impactEnergyScale(impactSpeed: number): number {
  if (!(impactSpeed > 0)) return 0
  const r = impactSpeed / IMPACT_REFERENCE_SPEED
  return r * r
}

/**
 * Advance the body's vertical state one frame.
 *
 * `groundY` and `standable` come STRAIGHT off `nav.groundAt(x, z)` (or
 * `PlayerMove.y`) at the body's new horizontal position. No height is derived
 * here and none may be: the navigation layer owns what the surface is and
 * whether a person may stand on it, and this module has already seen what
 * happens when a second opinion about a deck height exists.
 *
 * `standable: false` means there is NO surface — over water, off the terrain.
 * The body keeps falling rather than landing on a phantom floor at y = 0,
 * which is what `groundAt` reports over open water.
 */
export function stepBodyVertical(
  state: BodyVertical,
  groundY: number,
  standable: boolean,
  dt: number,
): BodyVertical {
  // This frame's events, cleared before anything can set them.
  state.impactSpeed = 0
  state.landed = false
  state.leftGround = false
  state.stepUp = 0
  state.stepDown = 0
  state.groundY = groundY

  if (!(dt > 0) || !Number.isFinite(dt) || !Number.isFinite(groundY)) return state

  if (state.grounded) {
    if (!standable) {
      // The ground under a standing body stopped existing. Nothing in the
      // world does this today — the nav refuses to move a body onto water —
      // but a composition change could, and a body hanging in the air over
      // the channel is worse than one that falls into it.
      state.grounded = false
      state.leftGround = true
      state.vy = 0
      state.airTime = 0
      state.fallHeight = 0
      state.fallFrom = state.y
    } else {
      const rise = groundY - state.y
      if (rise > -BODY_GRAVITY.stepDown) {
        // The foot finds the new ground: a kerb, a ramp, the flat.
        state.y = groundY
        state.vy = 0
        if (rise > 0) state.stepUp = rise
        else state.stepDown = -rise
        return state
      }
      // Walked off an edge. The centre of mass carries on with the vertical
      // velocity it had, which is zero: a step off a kerb is not a jump.
      state.grounded = false
      state.leftGround = true
      state.vy = 0
      state.airTime = 0
      state.fallHeight = 0
      state.fallFrom = state.y
    }
  }

  /* --- airborne ------------------------------------------------------- */

  const y0 = state.y
  const v0 = state.vy

  if (standable) {
    const tau = contactTime(y0 - groundY, v0, dt)
    if (tau !== null) {
      // sqrt(v0^2 + 2 g h) by construction — exact, framerate-independent.
      const impact = GRAVITY * tau - v0
      state.y = groundY
      state.vy = 0
      state.grounded = true
      state.landed = true
      state.impactSpeed = impact > 0 ? impact : 0
      state.airTime += tau
      state.fallHeight = Math.max(0, state.fallFrom - groundY)
      return state
    }
  }

  let v1 = v0 - GRAVITY * dt
  if (v1 < -BODY_GRAVITY.terminalSpeed) v1 = -BODY_GRAVITY.terminalSpeed
  // Trapezoid: exact for constant acceleration, and still sane once the
  // terminal clamp has bent the velocity.
  state.y = y0 + (v0 + v1) * 0.5 * dt
  state.vy = v1
  state.airTime += dt
  state.fallHeight = Math.max(0, state.fallFrom - state.y)

  if (state.y < BODY_GRAVITY.fallFloor) {
    state.y = BODY_GRAVITY.fallFloor
    state.vy = 0
    state.voided = true
  }
  return state
}
