/**
 * Who rides what at the carnival, outside React, and its socket.
 *
 *   seats   every seat (`seats.ts`): nobody, you, or another player, and the
 *           shared-clock ms their go began (the server's stamp)
 *   ride    your go: which seat, which ride, since when, until when, whether
 *           the server said yes, and the board / leave hand-offs the nav
 *           consumes
 *
 * The room hook (`src/net/useRoom.ts`) binds a sender, hands inbound 'cv'
 * frames to `receiveCarnivalFrame` and reports players who leave. The nav
 * (`nav.ts`) puts your body on its seat and ends the go when its time is up;
 * the HUD (`components/carnival/CarnivalHud.tsx`) offers the prompts and the
 * "Get off" button. With no server a claim is granted at once.
 */

import { holdInteractions } from '../interact/registry'
import { CAROUSEL_RIDE_S } from './carousel'
import { BUMPER_RIDE_S } from './bumper'
import { RIDE_MAX_S, SEAT_COUNT, rideOf, seatRange } from './seats'
import { RIDE_DOORS, type RideKind } from './site'
import { DWELL_S, RUN_S, trainBoarding, trainCycleStart } from './train'
import { decodeCarnivalFrame, encodeCarnivalClaim, encodeCarnivalRelease } from './wire'

/** The holder id that means "you". */
export const SELF = '@self'
/** The server's grace past a ride's longest go. */
export const GRACE_MS = 5000

export type SeatView = { holder: string | null; n: number }

export type LocalRide = {
  seat: number
  kind: RideKind | null
  startMs: number
  /** Shared ms the go ends (the train: when it is back at the station). */
  endMs: number
  confirmed: boolean
  pending: 'board' | 'leave' | null
  pendingSeat: number
  boardedPerf: number
  notice: string
  noticeAt: number
}

const seats: SeatView[] = Array.from({ length: SEAT_COUNT }, () => ({ holder: null, n: 0 }))

export const ride: LocalRide = {
  seat: -1,
  kind: null,
  startMs: 0,
  endMs: 0,
  confirmed: false,
  pending: null,
  pendingSeat: -1,
  boardedPerf: 0,
  notice: '',
  noticeAt: 0,
}

let rawSend: ((text: string) => boolean) | null = null
let releaseHold: (() => void) | null = null
const listeners = new Set<() => void>()
let version = 0

function emit(): void {
  version++
  for (const l of listeners) l()
}

function send(text: string): boolean {
  return rawSend !== null && rawSend(text)
}

export function carnivalVersion(): number {
  return version
}

export function subscribeCarnival(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function bindCarnivalSender(fn: (text: string) => boolean): () => void {
  rawSend = fn
  return () => {
    if (rawSend === fn) rawSend = null
  }
}

/* ------------------------------------------------------------- queries --- */

export function carnivalSeats(): readonly SeatView[] {
  return seats
}

/** Is seat i held at `nowMs` (by anybody, you included)? A lapsed claim is not. */
export function seatHeld(i: number, nowMs: number): boolean {
  const s = seats[i]
  if (s === undefined || s.holder === null) return false
  return s.holder === SELF || nowMs - s.n <= RIDE_MAX_S[rideOf(i)] * 1000 + GRACE_MS
}

/** Held by someone other than you. */
export function seatHeldByOther(i: number, nowMs: number): boolean {
  return seats[i] !== undefined && seats[i].holder !== SELF && seatHeld(i, nowMs)
}

export function seatFree(i: number, nowMs: number): boolean {
  return seats[i] !== undefined && !seatHeld(i, nowMs)
}

/** A free seat on a ride, or -1. The carousel offers its animals first. */
export function freeSeatOf(kind: RideKind, nowMs: number): number {
  const [a, b] = seatRange(kind)
  for (let i = a; i < b; i += 1) if (seatFree(i, nowMs)) return i
  return -1
}

/** How many seats of a ride are taken. */
export function ridersOn(kind: RideKind, nowMs: number): number {
  const [a, b] = seatRange(kind)
  let n = 0
  for (let i = a; i < b; i += 1) if (seatHeld(i, nowMs)) n += 1
  return n
}

/** When a go that starts at `startMs` on `kind` ends. */
export function goEnd(kind: RideKind, startMs: number): number {
  if (kind === 'carousel') return startMs + CAROUSEL_RIDE_S * 1000
  if (kind === 'bumper') return startMs + BUMPER_RIDE_S * 1000
  // The train: one loop, back at the station at the end of this cycle's run.
  return trainCycleStart(startMs) + (DWELL_S + RUN_S) * 1000
}

/** Seconds left on your go, or 0. */
export function rideTimeLeft(nowMs: number): number {
  if (ride.seat < 0) return 0
  return Math.max(0, (ride.endMs - nowMs) / 1000)
}

/** The whole length of your go, seconds (for the HUD's bar). */
export function rideLength(): number {
  return ride.seat < 0 ? 1 : Math.max(1, (ride.endMs - ride.startMs) / 1000)
}

/* ------------------------------------------------------------- actions --- */

function setNotice(text: string): void {
  ride.notice = text
  ride.noticeAt = Date.now()
}

/** Get on a ride (the prompt). False when already riding, it is full, or (the train) not in. */
export function boardRide(kind: RideKind, nowMs: number): boolean {
  if (ride.seat >= 0 || ride.pending !== null) return false
  if (kind === 'train' && !trainBoarding(nowMs)) {
    setNotice('The train is out on its loop: wait for it at the station')
    emit()
    return false
  }
  const i = freeSeatOf(kind, nowMs)
  if (i < 0) {
    setNotice(`The ${RIDE_DOORS[kind].title.toLowerCase()} is full: try again in a moment`)
    emit()
    return false
  }
  const s = seats[i]
  s.holder = SELF
  s.n = nowMs
  ride.seat = i
  ride.kind = kind
  ride.startMs = nowMs
  ride.endMs = goEnd(kind, nowMs)
  ride.pending = 'board'
  ride.pendingSeat = i
  ride.boardedPerf = typeof performance !== 'undefined' ? performance.now() : 0
  ride.confirmed = !send(encodeCarnivalClaim(i))
  releaseHold?.()
  releaseHold = holdInteractions()
  emit()
  return true
}

/** Off now: "Get off", E, the time running out, or the body being moved away. */
export function leaveRide(): void {
  const i = ride.seat
  if (i < 0) return
  const s = seats[i]
  if (s.holder === SELF) {
    s.holder = null
    send(encodeCarnivalRelease(i))
  }
  ride.seat = -1
  ride.pending = 'leave'
  ride.pendingSeat = i
  releaseHold?.()
  releaseHold = null
  emit()
}

/** Once a frame (the nav): ends the go when its time is up. */
export function stepCarnivalRide(nowMs: number): void {
  if (ride.seat >= 0 && nowMs >= ride.endMs) leaveRide()
}

/** The nav's word that the body is no longer on the seat (teleported, respawned). */
export function rideLost(): void {
  if (ride.seat >= 0) {
    leaveRide()
    ride.pending = null
  }
}

function refused(i: number, by: string | null): void {
  if (ride.seat !== i) return
  seats[i].holder = by
  const kind = rideOf(i)
  ride.seat = -1
  ride.pending = 'leave'
  ride.pendingSeat = i
  setNotice(`Someone just took that ${kind === 'bumper' ? 'car' : 'seat'} first`)
  releaseHold?.()
  releaseHold = null
}

/* -------------------------------------------------------------- network --- */

/** An inbound 'cv' frame. True when it was one of ours. */
export function receiveCarnivalFrame(text: string, nowMs: number): boolean {
  const f = decodeCarnivalFrame(text)
  if (f === null) return false
  const s = seats[f.i]
  switch (f.k) {
    case 'c': {
      if (f.mine) {
        if (ride.seat === f.i) {
          ride.confirmed = true
          // The server's stamp is the go's start for everyone; the train keeps its own end.
          if (ride.kind !== 'train') ride.endMs = f.n + (ride.endMs - ride.startMs)
          ride.startMs = f.n
          s.n = f.n
          emit()
        }
        return true
      }
      if (s.holder === SELF && ride.seat === f.i) refused(f.i, f.b)
      s.holder = f.b
      s.n = f.n
      emit()
      return true
    }
    case 'r': {
      if (s.holder === f.b) {
        s.holder = null
        emit()
      }
      return true
    }
    case 'x': {
      if (ride.seat === f.i) refused(f.i, f.b)
      else if (f.b !== null && s.holder === null) {
        s.holder = f.b
        s.n = nowMs
      }
      emit()
      return true
    }
  }
}

/** Somebody left the room: their seat is free. */
export function carnivalPlayerLeft(id: string): void {
  let changed = false
  for (const s of seats) {
    if (s.holder === id) {
      s.holder = null
      changed = true
    }
  }
  if (changed) emit()
}

/** A (re)connect: the room resends who holds what. Forget the others; claim yours again. */
export function carnivalWelcome(): void {
  for (const s of seats) if (s.holder !== null && s.holder !== SELF) s.holder = null
  if (ride.seat >= 0) send(encodeCarnivalClaim(ride.seat))
  emit()
}

/** For tests. */
export function resetCarnival(): void {
  for (const s of seats) {
    s.holder = null
    s.n = 0
  }
  Object.assign(ride, {
    seat: -1,
    kind: null,
    startMs: 0,
    endMs: 0,
    confirmed: false,
    pending: null,
    pendingSeat: -1,
    boardedPerf: 0,
    notice: '',
    noticeAt: 0,
  })
  releaseHold?.()
  releaseHold = null
  rawSend = null
  emit()
}
