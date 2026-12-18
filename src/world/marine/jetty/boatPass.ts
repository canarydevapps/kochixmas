/**
 * The boat pass: one piece of state, and whether you are close enough to the
 * kiosk to be offered one.
 *
 * SCOPE, because the temptation here is enormous. The brief is "people want to
 * go and take pass, that only for now" — so this is a flag and a serial
 * number. There is no payment, no inventory, no queue simulation, no boarding,
 * no ride, no expiry and no server round trip. When boarding arrives it will
 * want all of those; none of them should be invented before it does, because
 * every one of them is a guess about a mechanic nobody has specified.
 *
 * WHY A MUTABLE MODULE AND NOT REACT STATE. The only authority on where the
 * player is, is `localPose`, which the third-person controller writes inside
 * the Canvas sixty times a second and deliberately does not publish through
 * React. Proximity therefore has to be POLLED, on a slow timer, the same
 * pattern `social/bus.ts` and `useSocialReadout` already set — and the result
 * has to be readable by a DOM overlay that must not re-render at 60 Hz. So:
 * one object, written here, read through `useSyncExternalStore`, and a version
 * number that only moves when something a human would notice changes.
 *
 * Pure TypeScript, no React and no three.js, so the proximity rule can be
 * checked in a plain Node script along with the rest of the pier.
 */

import { TICKET_POINT } from './jettySite'

/** The boats the pass is issued for — the client's 4, 6 and 8 seaters. */
export const BOAT_CLASSES: readonly { seats: number; label: string }[] = [
  { seats: 4, label: 'Four-seat launch' },
  { seats: 6, label: 'Six-seat launch' },
  { seats: 8, label: 'Eight-seat launch' },
]

export type BoatPassState = {
  /** Whether the visitor is holding a pass. */
  readonly held: boolean
  /** 0 until the first pass is taken, then counts up. Shown on the pass. */
  readonly serial: number
  /** Which launch the pass names. */
  readonly seats: number
  readonly label: string
  /** Within `TICKET_POINT.radius` of the kiosk window. */
  readonly near: boolean
  /** Metres to the kiosk window, for a debug readout. */
  readonly distance: number
}

const IDLE: BoatPassState = {
  held: false,
  serial: 0,
  seats: BOAT_CLASSES[0].seats,
  label: BOAT_CLASSES[0].label,
  near: false,
  distance: Infinity,
}

let state: BoatPassState = IDLE
const listeners = new Set<() => void>()

function publish(next: BoatPassState): void {
  state = next
  for (const listener of listeners) listener()
}

/** The current state. Stable between changes, so it is safe as a store snapshot. */
export function boatPassState(): BoatPassState {
  return state
}

export function subscribeBoatPass(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Metres from a world point to the kiosk window.
 *
 * Plan distance only. The window is at deck level and so is everyone who can
 * reach it — the pontoon is 1.55 m down but it is 40 m away, far outside the
 * radius, so height would only ever make this answer worse.
 */
export function distanceToKiosk(x: number, z: number): number {
  return Math.hypot(x - TICKET_POINT.at[0], z - TICKET_POINT.at[1])
}

/**
 * Tell the store where the player is. Called on the overlay's own slow timer.
 *
 * Notifies only when the boolean flips or the rounded distance moves, so
 * walking past the kiosk costs one re-render, not one per tick.
 */
export function updateKioskProximity(x: number, z: number): void {
  const distance = distanceToKiosk(x, z)
  const near = distance <= TICKET_POINT.radius
  const rounded = Math.round(distance * 2) / 2
  if (near === state.near && rounded === state.distance) return
  publish({ ...state, near, distance: rounded })
}

/**
 * Take a pass. Refused away from the kiosk, so the keyboard shortcut cannot
 * hand one out from the far side of the park.
 *
 * Returns whether a pass was issued, which is what the button needs to decide
 * between "here you are" and nothing at all.
 */
export function takeBoatPass(): boolean {
  if (!state.near) return false
  if (state.held) return false
  const serial = state.serial + 1
  // Rotating rather than random: a pass that reads "Six-seat launch" on one
  // press and "Four-seat" on the next looks like a bug, and there is no fleet
  // state to ask yet.
  const boat = BOAT_CLASSES[(serial - 1) % BOAT_CLASSES.length]
  publish({ ...state, held: true, serial, seats: boat.seats, label: boat.label })
  return true
}

/** Give the pass back. The visitor may take another. */
export function returnBoatPass(): void {
  if (!state.held) return
  publish({ ...state, held: false })
}

/** Forget everything. For a session teardown and for tests. */
export function resetBoatPass(): void {
  publish(IDLE)
}
