/**
 * Where the local avatar is, right now.
 *
 * Three systems need this every tick — the room socket (10 Hz), proximity voice
 * (10 Hz) and spatial audio (per frame) — and all three live outside the Canvas
 * while the only authority on the answer, the third-person controller, lives
 * inside it. Threading it through React state would re-render the entire UI
 * sixty times a second for a number no component actually displays.
 *
 * So: one mutable module-level object. The controller writes it in its move
 * report; everyone else reads it on their own schedule. Deliberately not a
 * store, not an event emitter, and not reactive — a reader always sees the
 * latest pose, and a stale read costs at most one tick of lag.
 */
export type LocalPose = {
  x: number
  z: number
  /** Radians. Forward is (-sin heading, 0, -cos heading). */
  heading: number
  /** Metres per second. */
  speed: number
  /**
   * The body has no ground under it. A LEVEL, written every frame: a reader
   * that misses a frame still sees the right answer on the next one.
   */
  airborne: boolean
  /**
   * THE LANDING MAILBOX. Downward speed at contact in m/s, from
   * `avatar/physics`, written on the one frame the body touches down and
   * CLEARED BY ITS CONSUMER.
   *
   * An EDGE, not a level, which is why it is a mailbox and the field above is
   * not: `onMove` reports at 10 Hz and a landing is one frame, so a consumer
   * polling the pose would miss five landings in six. It has exactly one
   * consumer — spatial audio, which already ticks every frame — and the clear
   * is part of the contract rather than a liberty: leaving it set would sound
   * the same arrival on every subsequent frame.
   */
  impact: number
}

export const localPose: LocalPose = {
  x: 0,
  z: 0,
  heading: 0,
  speed: 0,
  airborne: false,
  impact: 0,
}

/**
 * Publish the body's VERTICAL state. Separate from `setLocalPose` because it
 * comes from a different place (the physics layer rather than the move solver)
 * and on a different schedule, and because `impact` is an edge: pass the
 * arrival speed on the one frame `BodyVertical.landed` is true and 0 otherwise.
 */
export function setLocalVertical(airborne: boolean, impact = 0): void {
  localPose.airborne = airborne
  if (impact > 0) localPose.impact = impact
}

export function setLocalPose(x: number, z: number, heading: number, speed: number): void {
  localPose.x = x
  localPose.z = z
  localPose.heading = heading
  localPose.speed = speed
}
