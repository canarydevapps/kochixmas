/**
 * The carnival's per-frame state outside React: the bumper-car simulation,
 * the driving input, and the other players seen driving cars.
 *
 * STEPPED ONCE A FRAME by whoever asks first (`frameCarnival`): the player's
 * nav does, before it carries the body to its car, so the body, the camera
 * and the drawn car all use the same step; when there is no player (the map,
 * the loading screen) the renderer's own frame does.
 */

import { BumperSim, CAR_COUNT, DRIVER_NPC, DRIVER_REMOTE, DRIVER_SELF, onArenaFloor, worldToArena, type BumperInput } from './bumper'
import { BUMPER_FIRST } from './seats'
import { carnivalSeats, ride, seatHeldByOther } from './store'

export const sim = new BumperSim()

/** WASD / joystick, fed by the controller every frame. */
export const driveInput: BumperInput = { throttle: 0, steer: 0 }

/** The controller's input this frame: forward (W +1, S -1) and strafe (D +1, A -1). */
export function feedCarnivalInput(forward: number, strafe: number): void {
  driveInput.throttle = forward
  driveInput.steer = strafe
}

let lastPerf = -1
let lastStepPerf = -1

/** Did someone step the carnival within `ms` of `perf`? */
export function carnivalSteppedWithin(perf: number, ms: number): boolean {
  return lastStepPerf >= 0 && perf - lastStepPerf < ms
}

/* ------------------------------------------- other players' bumper cars --- */

type Seen = { x: number; z: number; h: number; frame: number }
const seenDrivers: Seen[] = []
let seenCount = 0
let frameNo = 0
/** performance ms a held car was last given a position, per car. */
const carSeenAt = new Float64Array(CAR_COUNT)

/**
 * A remote figure is on the arena's floor (only a driver can be: the arena is
 * walled): note where, for the simulation's next step. Called from the remote
 * figures' pose hook.
 */
export function noteRemoteDriver(x: number, z: number, heading: number): void {
  if (!onArenaFloor(x, z, 0.3)) return
  if (seenCount >= seenDrivers.length) seenDrivers.push({ x: 0, z: 0, h: 0, frame: 0 })
  const s = seenDrivers[seenCount++]
  const [ax, az] = worldToArena(x, z)
  s.x = ax
  s.z = az
  s.h = heading
  s.frame = frameNo
}

/** Assigns each seen driver to the held car nearest its last position. */
function assignRemoteCars(perf: number, nowMs: number): void {
  const taken = new Uint8Array(CAR_COUNT)
  for (let k = 0; k < seenCount; k += 1) {
    const s = seenDrivers[k]
    let best = -1
    let bestD = Infinity
    for (let c = 0; c < CAR_COUNT; c += 1) {
      if (taken[c] || !seatHeldByOther(BUMPER_FIRST + c, nowMs)) continue
      // A car not yet driven by them sits where its NPC left it: still the best guess.
      const d = Math.hypot(sim.x[c] - s.x, sim.z[c] - s.z)
      if (d < bestD) {
        bestD = d
        best = c
      }
    }
    if (best < 0) continue
    taken[best] = 1
    sim.seenX[best] = s.x
    sim.seenZ[best] = s.z
    sim.seenH[best] = s.h
    carSeenAt[best] = perf
  }
  seenCount = 0
}

/** Who drives each car this step. */
function assignDrivers(perf: number, nowMs: number): void {
  const seats = carnivalSeats()
  for (let c = 0; c < CAR_COUNT; c += 1) {
    const i = BUMPER_FIRST + c
    const mine = ride.seat === i
    let d = DRIVER_NPC
    if (mine) d = DRIVER_SELF
    else if (seatHeldByOther(i, nowMs) && seats[i].holder !== null) {
      // Theirs: a moving wall where their body was last seen (parked there while out of view).
      d = DRIVER_REMOTE
      if (carSeenAt[c] === 0) {
        sim.seenX[c] = sim.x[c]
        sim.seenZ[c] = sim.z[c]
        sim.seenH[c] = sim.h[c]
        carSeenAt[c] = perf
      }
    } else carSeenAt[c] = 0
    // A car whose driver got out simply coasts on as an empty one.
    sim.driver[c] = d
  }
}

/** Step everything time-driven at the carnival for this frame. Idempotent within a frame. */
export function frameCarnival(nowMs: number, perf: number): void {
  if (lastStepPerf >= 0 && perf - lastStepPerf < 1) return
  const dt = lastPerf < 0 ? 0 : Math.min(0.25, (perf - lastPerf) / 1000)
  lastPerf = perf
  lastStepPerf = perf
  frameNo += 1
  assignRemoteCars(perf, nowMs)
  assignDrivers(perf, nowMs)
  sim.step(dt, nowMs, driveInput)
}

/** For tests. */
export function resetCarnivalRuntime(): void {
  lastPerf = -1
  lastStepPerf = -1
  seenCount = 0
  carSeenAt.fill(0)
  driveInput.throttle = 0
  driveInput.steer = 0
}
