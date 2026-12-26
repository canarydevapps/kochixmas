/**
 * The Columbus ride's one piece of shared state, outside React, and its socket.
 *
 *   swing    where the boat is THIS FRAME (angle, phase, bars, gates), stepped
 *            once a frame from the shared clock (`frameColumbus`), so the boat,
 *            the riders on it and the lens all read the same numbers
 *   seats    who holds each of the 40 seats (nobody, you, another player) and
 *            which of the free ones the ride's own visitors fill this cycle
 *   ride     your ride: your seat, the queue, the board / leave hand-offs the
 *            nav consumes, and a notice for the HUD
 *
 * The room hook (`src/net/useRoom.ts`) binds a sender, hands inbound 'cb'
 * frames to `receiveColumbusFrame` and reports players who leave. The nav
 * (`nav.ts`) steps the swing and puts your body in your seat; the ride
 * (`ColumbusRide.tsx`) draws from `swing` through `setColumbusApplier`; the
 * HUD (`components/columbus`) shows the wait and the phase.
 *
 * With no server (offline, a solo dev run) a claim is granted at once.
 */

import { holdInteractions } from '../interact/registry'
import {
  boardingOpenAt,
  createSwingSample,
  getOffDue,
  npcCrew,
  npcSeated,
  swingAt,
  type NpcCrew,
  type SwingSample,
} from './motion'
import { SEATS, SEAT_COUNT } from './site'
import { decodeColumbusFrame, encodeColumbusClaim, encodeColumbusRelease } from './wire'

/** The holder id that means "you". */
export const SELF = '@self'

export type LeaveKind = 'unload' | 'boarding' | 'lost'

export type LocalRide = {
  /** Your seat, or -1. */
  seat: number
  /** The cycle your seat is for. */
  cycle: number
  /** The server said yes (or there is no server). */
  confirmed: boolean
  /** Waiting at the gate for the next boarding. */
  queued: boolean
  /** For the nav, consumed on its next carry: into the seat, or off it. */
  pending: 'board' | 'leave' | null
  pendingSeat: number
  leaveKind: LeaveKind
  /** performance.now() when you sat down: the E that sat you is not the E that gets you off. */
  boardedPerf: number
  /** One-line notice for the HUD, and when it was set (Date.now()). */
  notice: string
  noticeAt: number
}

export const ride: LocalRide = {
  seat: -1,
  cycle: -1,
  confirmed: false,
  queued: false,
  pending: null,
  pendingSeat: -1,
  leaveKind: 'unload',
  boardedPerf: 0,
  notice: '',
  noticeAt: 0,
}

/** The boat this frame. */
export const swing: SwingSample = createSwingSample()
/** For decisions taken between frames (a key press), so `swing` stays this frame's. */
const probe: SwingSample = createSwingSample()

const holders: (string | null)[] = Array.from({ length: SEAT_COUNT }, () => null)
const holderCycle = new Float64Array(SEAT_COUNT).fill(-1)
let crew: NpcCrew = npcCrew(0, SEAT_COUNT)

let rawSend: ((text: string) => boolean) | null = null
let releaseHold: (() => void) | null = null
const listeners = new Set<() => void>()
let version = 0
let lastPhase = ''
let lastStepPerf = -Infinity
let lastNowMs = Number.NaN
let applier: ((dt: number) => void) | null = null
let refusals = 0
let lapsedFor = Number.NaN

function emit(): void {
  version++
  for (const l of listeners) l()
}

function send(text: string): boolean {
  return rawSend !== null && rawSend(text)
}

function setNotice(text: string): void {
  ride.notice = text
  ride.noticeAt = Date.now()
}

export function columbusVersion(): number {
  return version
}

export function subscribeColumbus(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function bindColumbusSender(fn: (text: string) => boolean): () => void {
  rawSend = fn
  return () => {
    if (rawSend === fn) rawSend = null
  }
}

/** The ride's meshes, handed each step (dt seconds) so they move in the same frame as the riders. */
export function setColumbusApplier(fn: ((dt: number) => void) | null): () => void {
  applier = fn
  return () => {
    if (applier === fn) applier = null
  }
}

/* ------------------------------------------------------------- queries --- */

/** Who holds seat `i`: null free, SELF you, else a player id. */
export function seatHolder(i: number): string | null {
  return holders[i] ?? null
}

/** May you take seat `i` now? Free of players (the ride's own visitors make room). */
export function seatFree(i: number): boolean {
  return i >= 0 && i < SEAT_COUNT && holders[i] === null
}

/** This cycle's own visitors. */
export function columbusCrew(): NpcCrew {
  return crew
}

/** Is one of the ride's own visitors sitting in seat `i` this frame? */
export function npcInSeat(i: number): boolean {
  return holders[i] === null && crew.cycle === swing.cycle && npcSeated(crew, i, swing.t)
}

/** How many seats are taken this frame (players and visitors). */
export function seatsTaken(): number {
  let n = 0
  for (let i = 0; i < SEAT_COUNT; i += 1) if (holders[i] !== null || npcInSeat(i)) n++
  return n
}

/** Did anything step the swing within `ms` of `perfMs`? */
export function columbusSteppedWithin(perfMs: number, ms: number): boolean {
  return perfMs - lastStepPerf < ms
}

/** The seat a new rider would get on ride `cycle`: the front rows first, the platform side first, a free one. */
export function pickSeat(cycle: number = swing.cycle): number {
  let fallback = -1
  for (const i of SEAT_ORDER) {
    if (!seatFree(i)) continue
    // A seat one of the ride's own visitors is in (or will be) only if nothing else is left.
    if (crew.cycle === cycle && crew.on[i] === 1) {
      if (fallback < 0) fallback = i
      continue
    }
    return i
  }
  return fallback
}

/** Front rows first, the platform side first, the two halves in turn. */
export const SEAT_ORDER: readonly number[] = [...SEATS]
  .sort((a, b) => a.row - b.row || a.col - b.col || a.side - b.side)
  .map((s) => s.index)

/* --------------------------------------------------------------- frame --- */

/**
 * Once a frame (the nav, or the ride when nobody else did): the boat on the
 * shared clock, the cycle's visitors, the seats whose ride is over, and your
 * own getting off when the ride stops. Then the meshes.
 */
export function frameColumbus(nowMs: number, perfMs: number): SwingSample {
  const dt = Number.isFinite(lastNowMs) ? Math.min(0.25, Math.max(0, (nowMs - lastNowMs) / 1000)) : 0
  lastNowMs = nowMs
  lastStepPerf = perfMs
  swingAt(nowMs, swing)
  let changed = false
  if (crew.cycle !== swing.cycle) crew = npcCrew(swing.cycle, SEAT_COUNT, crew)
  if (lapsedFor !== swing.cycle) {
    lapsedFor = swing.cycle
    // Other players' seats were for a ride that is over.
    for (let i = 0; i < SEAT_COUNT; i += 1) {
      if (holders[i] !== null && holders[i] !== SELF && holderCycle[i] < swing.cycle) {
        holders[i] = null
        changed = true
      }
    }
  }
  if (ride.seat >= 0 && ride.pending === null && (ride.cycle < swing.cycle || getOffDue(swing.t))) {
    leaveColumbus('unload')
    changed = false
  }
  if (swing.phase !== lastPhase) {
    lastPhase = swing.phase
    changed = true
  }
  if (changed) emit()
  applier?.(dt)
  return swing
}

/* ------------------------------------------------------------- actions --- */

export type BoardResult = 'seated' | 'queued' | 'busy'

/**
 * E at the entry gate. Boarding open: a seat now. The ride running (or the
 * boat full): in the queue for the next boarding, which the nav turns into a
 * seat when it opens.
 */
export function boardColumbus(nowMs: number): BoardResult {
  if (ride.seat >= 0 || ride.pending !== null) return 'busy'
  swingAt(nowMs, probe)
  if (crew.cycle !== probe.cycle) crew = npcCrew(probe.cycle, SEAT_COUNT, crew)
  if (!boardingOpenAt(probe.t)) {
    if (!ride.queued) {
      ride.queued = true
      setNotice('In the queue: you get on at the next boarding')
      emit()
    }
    return 'queued'
  }
  const i = pickSeat(probe.cycle)
  if (i < 0) {
    ride.queued = true
    setNotice('The boat is full: you are first on the next one')
    emit()
    return 'queued'
  }
  holders[i] = SELF
  holderCycle[i] = probe.cycle
  ride.seat = i
  ride.cycle = probe.cycle
  ride.queued = false
  ride.pending = 'board'
  ride.pendingSeat = i
  ride.boardedPerf = typeof performance !== 'undefined' ? performance.now() : 0
  // Offline, nobody can refuse: the claim is as good as granted.
  ride.confirmed = !send(encodeColumbusClaim(i))
  releaseHold?.()
  releaseHold = holdInteractions()
  emit()
  return 'seated'
}

/** Out of the queue (walked away, or the HUD's button). */
export function leaveQueue(notice = ''): void {
  if (!ride.queued) return
  ride.queued = false
  if (notice !== '') setNotice(notice)
  emit()
}

/** May the rider get off by choice now? Only while the boat is boarding. */
export function canLeaveNow(): boolean {
  return ride.seat >= 0 && ride.pending === null && swing.phase === 'boarding'
}

/** Off the seat: at unloading, by choice while boarding, or the body moved away. */
export function leaveColumbus(kind: LeaveKind): void {
  const i = ride.seat
  if (i < 0) return
  if (holders[i] === SELF) {
    holders[i] = null
    send(encodeColumbusRelease(i))
  }
  ride.seat = -1
  ride.pending = 'leave'
  ride.pendingSeat = i
  ride.leaveKind = kind
  releaseHold?.()
  releaseHold = null
  emit()
}

/** E while seated: off if the boat is boarding; else a word to hold on. */
export function requestLeave(): boolean {
  if (ride.seat < 0) return false
  if (canLeaveNow()) {
    leaveColumbus('boarding')
    return true
  }
  setNotice('Hold on! You get off when the boat stops')
  emit()
  return false
}

/** The nav's word that the body is no longer in the seat (teleported, respawned). */
export function rideLost(): void {
  if (ride.seat >= 0) {
    leaveColumbus('lost')
    // Already elsewhere: nothing to put down.
    ride.pending = null
  }
  leaveQueue()
}

function refused(i: number, by: string | null, why: 'taken' | 'closed' | 'far', nowMs: number): void {
  if (ride.seat !== i) return
  if (by !== null) {
    holders[i] = by
    holderCycle[i] = swing.cycle
  } else {
    holders[i] = null
  }
  // Already swinging (a reconnect mid-ride): the server lost the seat, but
  // nobody can take it before the next boarding. Ride on.
  if (why === 'closed' && swing.phase !== 'boarding') return
  ride.seat = -1
  ride.pending = 'leave'
  ride.pendingSeat = i
  ride.leaveKind = 'boarding'
  releaseHold?.()
  releaseHold = null
  if (why === 'taken' && boardingOpenAt(swing.t) && refusals < 3) {
    // Someone sat there a moment first: the next free seat, at once.
    refusals++
    ride.pending = null
    if (boardColumbus(nowMs) === 'seated') return
  }
  refusals = 0
  if (why === 'closed') {
    ride.queued = true
    setNotice('The ride just started: you are first on the next one')
  } else if (why === 'far') {
    setNotice('Come to the entry gate to ride')
  } else {
    setNotice('Every seat just went: you are first on the next one')
    ride.queued = true
  }
}

/* -------------------------------------------------------------- network --- */

/** An inbound 'cb' frame. True when it was one of ours. */
export function receiveColumbusFrame(text: string, nowMs: number): boolean {
  const f = decodeColumbusFrame(text)
  if (f === null) return false
  switch (f.k) {
    case 'c': {
      if (f.mine) {
        if (ride.seat === f.i) {
          ride.confirmed = true
          refusals = 0
          emit()
        }
        return true
      }
      if (holders[f.i] === SELF && ride.seat === f.i) refused(f.i, f.b, 'taken', nowMs)
      holders[f.i] = f.b
      holderCycle[f.i] = f.c
      emit()
      return true
    }
    case 'r': {
      if (holders[f.i] === f.b) {
        holders[f.i] = null
        emit()
      }
      return true
    }
    case 'x': {
      if (ride.seat === f.i) refused(f.i, f.b, f.why, nowMs)
      else if (f.b !== null && holders[f.i] === null) {
        holders[f.i] = f.b
        holderCycle[f.i] = swing.cycle
      }
      emit()
      return true
    }
  }
}

/** Somebody left the room: their seat is free. */
export function columbusPlayerLeft(id: string): void {
  let changed = false
  for (let i = 0; i < SEAT_COUNT; i += 1) {
    if (holders[i] === id) {
      holders[i] = null
      changed = true
    }
  }
  if (changed) emit()
}

/**
 * A (re)connect: the room will send who holds what afresh. Forget the others;
 * if you are riding, claim your seat again (refused mid-swing, you ride on).
 */
export function columbusWelcome(): void {
  for (let i = 0; i < SEAT_COUNT; i += 1) if (holders[i] !== null && holders[i] !== SELF) holders[i] = null
  if (ride.seat >= 0) send(encodeColumbusClaim(ride.seat))
  emit()
}

/** For tests. */
export function resetColumbus(): void {
  holders.fill(null)
  holderCycle.fill(-1)
  Object.assign(ride, {
    seat: -1,
    cycle: -1,
    confirmed: false,
    queued: false,
    pending: null,
    pendingSeat: -1,
    leaveKind: 'unload',
    boardedPerf: 0,
    notice: '',
    noticeAt: 0,
  })
  releaseHold?.()
  releaseHold = null
  rawSend = null
  lastPhase = ''
  lastStepPerf = -Infinity
  lastNowMs = Number.NaN
  refusals = 0
  lapsedFor = Number.NaN
  crew = npcCrew(0, SEAT_COUNT)
  emit()
}
