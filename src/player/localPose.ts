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
}

export const localPose: LocalPose = { x: 0, z: 0, heading: 0, speed: 0 }

export function setLocalPose(x: number, z: number, heading: number, speed: number): void {
  localPose.x = x
  localPose.z = z
  localPose.heading = heading
  localPose.speed = speed
}
