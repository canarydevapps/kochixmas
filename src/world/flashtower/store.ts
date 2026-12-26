/**
 * The Flash Tower's one piece of shared state, outside React, and its socket.
 *
 *   seats    who is in each of the eight seats (nobody, a visitor of the
 *            tower's own, another player, or you) and how high each is now
 *   local    your ride: which seat, auto or manual, what you are pressing
 *
 * The room hook (`src/net/useRoom.ts`) binds a sender, hands inbound 'ft'
 * frames to `receiveFlashFrame` and reports players who leave. The tower
 * (`FlashTower.tsx`) calls `stepFlashTower` once a frame and draws the
 * seats from `flashSeats()`; the nav (`nav.ts`) puts your body in your seat;
 * the HUD (`components/flashtower`) drives `local` from the keys and buttons.
 *
 * Every seat's height comes from a `SeatRecord` evaluated on the shared world
 * clock (`motion.ts`), so the seat somebody else rides is where they see it.
 */

import { holdInteractions } from '../interact/registry'
import {
  AT_BOTTOM,
  CYCLE_S,
  DROP_MIN,
  LIFT_S,
  HANG_S,
  LIFT_MAX,
  LOWER_SPEED,
  MANUAL_BRAKE,
  NPC_SEATS,
  REST_S,
  autoAnchorFor,
  autoAt,
  createLiftSample,
  createSeatRecord,
  dropAt,
  dropProfile,
  lowerAt,
  manualStep,
  npcAnchor,
  seatAt,
  type LiftSample,
  type Phase,
  type SeatMode,
  type SeatRecord,
} from './motion'
import { SEAT_COUNT } from './site'
import { decodeFlashFrame, encodeClaim, encodeRelease, encodeState, quantiseRecord } from './wire'

/** Who holds a seat: nobody, you, or another player's id. */
export const SELF = '@self'

export type SeatView = {
  /** null: free (an NPC may be riding it); SELF: you; else a player id. */
  holder: string | null
  /** The record the seat is moving by (yours, or relayed). */
  rec: SeatRecord
  /** Lift now, metres, as drawn. */
  l: number
  v: number
  phase: Phase
  /** A visitor of the tower's own is riding it. */
  npc: boolean
  /** Restraint: 0 up (open) .. 1 down (closed), eased. */
  restraint: number
  /** Drawn minus true lift, metres: a correction being eased out. */
  err: number
}

export type LocalRide = {
  /** Your seat, or -1. */
  seat: number
  /** For the nav, consumed on its next carry: put the body in the seat, or on the walkway. */
  pending: 'board' | 'leave' | null
  pendingSeat: number
  /** Auto (the ride cycle), manual (you drive), lower (going down to get off). */
  mode: SeatMode
  /** Held keys / buttons: +1 up, -1 down. */
  up: boolean
  down: boolean
  /** Asked to get off while up in the air: going down first. */
  leaving: boolean
  /** A drop was started from auto: rejoin the cycle when it stops. */
  autoAfterDrop: boolean
  /** The server said yes (or there is no server). */
  confirmed: boolean
  /** Shared-clock ms you boarded at. */
  boardedAt: number
  /** One-line notice for the HUD ("Seat 3 is taken"), and when it was set. */
  notice: string
  noticeAt: number
  /** Last time a manual sample went out, ms. */
  sentAt: number
  /** Input last time a sample went out. */
  sentInput: number
}

const seats: SeatView[] = Array.from({ length: SEAT_COUNT }, () => ({
  holder: null,
  rec: createSeatRecord(),
  l: 0,
  v: 0,
  phase: 'rest' as Phase,
  npc: false,
  restraint: 0,
  err: 0,
}))

export const local: LocalRide = {
  seat: -1,
  pending: null,
  pendingSeat: -1,
  mode: 'auto',
  up: false,
  down: false,
  leaving: false,
  autoAfterDrop: false,
  confirmed: false,
  boardedAt: 0,
  notice: '',
  noticeAt: 0,
  sentAt: 0,
  sentInput: 0,
}

let rawSend: ((text: string) => boolean) | null = null
let releaseHold: (() => void) | null = null
const listeners = new Set<() => void>()
let version = 0

function emit(): void {
  version++
  for (const l of listeners) l()
}

/** For the HUD: a change counter, and a subscription. */
export function flashVersion(): number {
  return version
}

export function subscribeFlash(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function flashSeats(): readonly SeatView[] {
  return seats
}

/** Sends; false when there is no open socket (playing alone: the ride still works). */
function send(text: string): boolean {
  return rawSend !== null && rawSend(text)
}

/** The room hook binds its socket's sender here. Returns an unbind. */
export function bindFlashSender(fn: (text: string) => boolean): () => void {
  rawSend = fn
  return () => {
    if (rawSend === fn) rawSend = null
  }
}

/* ------------------------------------------------------------- queries --- */

const probe = createLiftSample()

function npcSample(i: number, nowMs: number, out: LiftSample): LiftSample {
  return autoAt(nowMs / 1000 - npcAnchor(i), out)
}

/** May seat `i` be boarded at `nowMs`? Free, and resting at the bottom. */
export function seatFree(i: number, nowMs: number): boolean {
  const s = seats[i]
  if (s === undefined || s.holder !== null) return false
  if (NPC_SEATS.includes(i) && s.npc) {
    npcSample(i, nowMs, probe)
    // The NPC gets off for you only in the rest, and not in its last second.
    const into = ((nowMs / 1000 - npcAnchor(i)) % CYCLE_S + CYCLE_S) % CYCLE_S
    return probe.phase === 'rest' && into < REST_S - 1
  }
  return s.l <= AT_BOTTOM + 0.05
}

/** The boarding prompt's words for seat `i`. */
export function seatLabel(i: number, nowMs: number): string {
  const s = seats[i]
  const name = `seat ${i + 1}`
  if (s.holder !== null) return `Flash Tower ${name} is taken`
  if (seatFree(i, nowMs)) return `Ride the Flash Tower – ${name}`
  return `Flash Tower ${name} is riding – wait for it to come down`
}

/** The lift you are at, or 0. */
export function localLift(): number {
  return local.seat >= 0 ? seats[local.seat].l : 0
}

/* -------------------------------------------------------------- record --- */

function setLocalRecord(rec: SeatRecord): void {
  const s = seats[local.seat]
  quantiseRecord(rec)
  s.rec = rec
  send(encodeState(local.seat, rec))
}

function autoRecord(l: number, nowMs: number, restLeft = 3): SeatRecord {
  return { m: 'auto', n: nowMs, l, v: 0, a: autoAnchorFor(l, nowMs / 1000, restLeft) * 1000, d: false }
}

/* ------------------------------------------------------------- actions --- */

/** Board seat `i` (the E prompt). False when it is not free. */
export function boardSeat(i: number, nowMs: number): boolean {
  if (local.seat >= 0 || local.pending !== null || !seatFree(i, nowMs)) return false
  const s = seats[i]
  local.seat = i
  local.pending = 'board'
  local.pendingSeat = i
  local.mode = 'auto'
  local.up = false
  local.down = false
  local.leaving = false
  local.autoAfterDrop = false
  local.boardedAt = nowMs
  local.sentAt = 0
  local.sentInput = 0
  s.holder = SELF
  s.npc = false
  s.l = 0
  s.v = 0
  s.err = 0
  // Offline, nobody can refuse: the claim is as good as granted.
  local.confirmed = !send(encodeClaim(i))
  setLocalRecord(autoRecord(0, nowMs))
  releaseHold?.()
  releaseHold = holdInteractions()
  emit()
  return true
}

/** Off you get, now (at the bottom) or after lowering (`requestLeave`). */
function leaveNow(): void {
  const i = local.seat
  if (i < 0) return
  const s = seats[i]
  if (s.holder === SELF) {
    s.holder = null
    s.rec = createSeatRecord()
    send(encodeRelease(i))
  }
  local.seat = -1
  local.pending = 'leave'
  local.pendingSeat = i
  local.leaving = false
  local.up = false
  local.down = false
  releaseHold?.()
  releaseHold = null
  emit()
}

/** E while seated: off at the bottom; up in the air, down first, then off. */
export function requestLeave(nowMs: number): void {
  if (local.seat < 0) return
  const s = seats[local.seat]
  if (s.l <= AT_BOTTOM && s.phase !== 'fall' && s.phase !== 'brake') {
    leaveNow()
    return
  }
  if (local.leaving) return
  local.leaving = true
  // A drop in progress finishes first; `stepLocal` starts the lowering after it.
  if (s.phase !== 'fall' && s.phase !== 'brake') {
    local.mode = 'lower'
    setLocalRecord({ m: 'lower', n: nowMs, l: s.l, v: s.v, a: 0, d: false })
  }
  emit()
}

/** Auto <-> manual (M, or the HUD's toggle). Not while falling: it applies when the drop stops. */
export function toggleMode(nowMs: number): void {
  if (local.seat < 0 || local.leaving) return
  const s = seats[local.seat]
  if (s.phase === 'fall' || s.phase === 'brake') return
  if (local.mode === 'auto') {
    local.mode = 'manual'
    setLocalRecord({ m: 'manual', n: nowMs, l: s.l, v: 0, a: 0, d: false })
  } else {
    local.mode = 'auto'
    setLocalRecord(autoRecord(s.l, nowMs, 1))
  }
  emit()
}

/** F: a free fall from wherever the seat is, braking safely at the bottom. */
export function requestDrop(nowMs: number): boolean {
  if (local.seat < 0 || local.leaving) return false
  const s = seats[local.seat]
  if (s.l < DROP_MIN || s.phase === 'fall' || s.phase === 'brake') return false
  local.autoAfterDrop = local.mode === 'auto'
  local.mode = 'manual'
  setLocalRecord({ m: 'manual', n: nowMs, l: s.l, v: Math.max(0, s.v), a: 0, d: true })
  emit()
  return true
}

/** Up / down held (W/S, arrows, Space, the HUD's buttons). In auto, pressing either takes over. */
export function setLocalInput(up: boolean, down: boolean, nowMs: number): void {
  local.up = up
  local.down = down
  if (local.seat < 0 || local.leaving) return
  const s = seats[local.seat]
  if ((up || down) && local.mode === 'auto' && s.phase !== 'fall' && s.phase !== 'brake') {
    local.mode = 'manual'
    setLocalRecord({ m: 'manual', n: nowMs, l: s.l, v: s.v, a: 0, d: false })
    emit()
  }
}

/** The nav's word that the body is no longer in the seat (teleported, respawned). */
export function rideLost(): void {
  if (local.seat >= 0) leaveNow()
}

/* --------------------------------------------------------------- frame --- */

const sample = createLiftSample()
/** Manual samples go out this often while moving, ms. */
const SEND_EVERY_MS = 125
/** Corrections to a relayed seat are eased out at this rate, 1/s. */
const ERR_RATE = 6
/** Restraint swing, per second. */
const RESTRAINT_RATE = 1.4

function stepLocal(s: SeatView, nowMs: number, dt: number): void {
  const rec = s.rec
  if (local.mode === 'manual' && !rec.d) {
    const input = local.up && !local.down ? 1 : local.down && !local.up ? -1 : 0
    manualStep(s.l, s.v, input, dt, sample)
    const moving = Math.abs(sample.v) > 1e-3
    const due = nowMs - local.sentAt >= SEND_EVERY_MS
    // A sample: while moving (8 Hz), and once when it stops or the input changes.
    if ((moving && due) || input !== local.sentInput || (!moving && Math.abs(rec.v) > 1e-3)) {
      local.sentAt = nowMs
      local.sentInput = input
      setLocalRecord({ m: 'manual', n: nowMs, l: sample.l, v: sample.v, a: 0, d: false })
    }
  } else if (local.mode === 'manual' && rec.d) {
    const done = dropAt(dropProfile(rec.l, rec.v), (nowMs - rec.n) / 1000, sample)
    if (done) {
      if (local.leaving) {
        local.mode = 'lower'
        setLocalRecord({ m: 'lower', n: nowMs, l: sample.l, v: 0, a: 0, d: false })
      } else if (local.autoAfterDrop) {
        // Back into the cycle at the start of its settle, from the brake stop.
        local.mode = 'auto'
        local.autoAfterDrop = false
        const settleStart = REST_S + LIFT_S + HANG_S + dropProfile(LIFT_MAX, 0).tEnd
        setLocalRecord({ m: 'auto', n: nowMs, l: sample.l, v: 0, a: nowMs - settleStart * 1000, d: false })
      } else {
        setLocalRecord({ m: 'manual', n: nowMs, l: sample.l, v: 0, a: 0, d: false })
      }
      emit()
    }
  } else if (local.mode === 'lower') {
    const done = lowerAt(rec.l, (nowMs - rec.n) / 1000, sample, rec.v)
    if (done && local.leaving) {
      s.l = 0
      s.v = 0
      leaveNow()
      return
    }
  } else {
    autoAt((nowMs - rec.a) / 1000, sample)
    // Asked to get off during an auto drop: lower once it has stopped.
    if (local.leaving && sample.phase !== 'fall' && sample.phase !== 'brake') {
      local.mode = 'lower'
      setLocalRecord({ m: 'lower', n: nowMs, l: sample.l, v: sample.v, a: 0, d: false })
    }
  }
  s.l = sample.l
  s.v = sample.v
  s.phase = sample.phase
  s.err = 0
}

/**
 * Once a frame, before anything reads the seats: every seat's lift and
 * restraint at `nowMs` (the shared clock). `dt` seconds since the last call.
 */
export function stepFlashTower(nowMs: number, dt: number): void {
  for (let i = 0; i < SEAT_COUNT; i += 1) {
    const s = seats[i]
    if (s.holder === SELF && local.seat === i) {
      stepLocal(s, nowMs, dt)
      s.npc = false
    } else if (s.holder !== null) {
      seatAt(s.rec, nowMs, sample)
      s.err *= Math.exp(-ERR_RATE * dt)
      if (Math.abs(s.err) < 1e-4) s.err = 0
      s.l = Math.max(0, sample.l + s.err)
      s.v = sample.v
      s.phase = sample.phase
      s.npc = false
    } else if (NPC_SEATS.includes(i) && s.l <= 0.05 + (s.npc ? Infinity : 0)) {
      // A visitor of the tower's own rides it on its own cycle.
      npcSample(i, nowMs, sample)
      if (!s.npc && sample.l > 0.05) {
        // Not at the bottom: wait for the cycle to come round to its rest.
        s.phase = 'rest'
      } else {
        s.npc = true
        s.l = sample.l
        s.v = sample.v
        s.phase = sample.phase
      }
    } else {
      // Empty: rest on the deck. A seat a rider has just left comes down gently.
      s.npc = false
      if (s.l > 0) {
        // At the lowering's speed, braking (as manual does) to land softly.
        const speed = Math.min(LOWER_SPEED, Math.sqrt(2 * MANUAL_BRAKE * s.l))
        s.l = Math.max(0, s.l - speed * dt)
        s.v = s.l > 0 ? -speed : 0
        s.phase = s.l > 0 ? 'lower' : 'rest'
      } else {
        s.v = 0
        s.phase = 'rest'
      }
    }
    const closed = s.holder !== null || s.npc ? 1 : 0
    const step = RESTRAINT_RATE * dt
    s.restraint = Math.abs(closed - s.restraint) <= step ? closed : s.restraint + Math.sign(closed - s.restraint) * step
  }
}

/*
 * ONE STEP A FRAME, AND THE SAME ONE FOR THE BODY AND THE SEAT. The player's
 * nav steps the tower from `carry` (the first thing the controller does each
 * frame) and the tower's own frame steps it only when nobody else has lately
 * (the map, the lobby). Each step hands the tower's meshes the new heights at
 * once (`setFlashApplier`), so a rider is never drawn a frame off their seat
 * however the two frame callbacks happen to be ordered.
 */
let lastPerf = -1
let applier: ((dt: number) => void) | null = null

/** Step the seats to `nowMs` (the shared clock) at real time `perfMs`. */
export function frameFlashTower(nowMs: number, perfMs: number): void {
  const dt = lastPerf < 0 ? 0 : Math.min(0.1, Math.max(0, (perfMs - lastPerf) / 1000))
  lastPerf = perfMs
  stepFlashTower(nowMs, dt)
  applier?.(dt)
}

/** Has a step run within `ms` of `perfMs`? */
export function flashSteppedWithin(perfMs: number, ms: number): boolean {
  return lastPerf >= 0 && perfMs - lastPerf < ms
}

/** The tower's meshes take each step's heights here. Returns an unbind. */
export function setFlashApplier(fn: (dt: number) => void): () => void {
  applier = fn
  return () => {
    if (applier === fn) applier = null
  }
}

const live = createLiftSample()

/**
 * Seat `i`'s lift at `nowMs`, evaluated afresh (not the last step's): for
 * another player's figure, drawn by a frame callback that may run before or
 * after the step. Yours and the empty seats read the step.
 */
export function liveLift(i: number, nowMs: number): number {
  const s = seats[i]
  if (s === undefined) return 0
  if (s.holder !== null && s.holder !== SELF) return Math.max(0, seatAt(s.rec, nowMs, live).l + s.err)
  if (s.npc) return npcSample(i, nowMs, live).l
  return s.l
}

/* ------------------------------------------------------------- inbound --- */

/** An inbound 'ft' frame. Never throws. */
export function receiveFlashFrame(text: string, nowMs: number): boolean {
  const f = decodeFlashFrame(text)
  if (f === null) return false
  const s = seats[f.i]
  switch (f.k) {
    case 'c': {
      if (f.mine) {
        if (local.seat === f.i) local.confirmed = true
        return true
      }
      if (s.holder === SELF && local.seat === f.i) {
        // Somebody else got it first after all (the server would have refused us).
        refused(f.i)
      }
      s.holder = f.b
      s.npc = false
      // Until their state arrives: where the seat is now, held.
      s.rec = { m: 'manual', n: nowMs, l: s.l, v: 0, a: 0, d: false }
      s.err = 0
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
      if (local.seat === f.i) refused(f.i)
      if (f.b !== null) s.holder = f.b
      emit()
      return true
    }
    case 's': {
      if (s.holder === SELF) return true
      const before = s.holder === f.b ? s.l : null
      s.holder = f.b
      s.npc = false
      s.rec = f.rec
      seatAt(f.rec, nowMs, sample)
      // Ease from where it was drawn to where it now is, rather than jump.
      s.err = before === null ? 0 : before - sample.l
      return true
    }
  }
}

function refused(i: number): void {
  const s = seats[i]
  if (local.seat !== i) return
  s.holder = null
  local.seat = -1
  local.pending = 'leave'
  local.pendingSeat = i
  local.leaving = false
  local.notice = `Seat ${i + 1} was just taken by someone else`
  local.noticeAt = Date.now()
  releaseHold?.()
  releaseHold = null
}

/** Somebody left the room: their seat is free. */
export function flashPlayerLeft(id: string): void {
  let changed = false
  for (const s of seats) {
    if (s.holder === id) {
      s.holder = null
      changed = true
    }
  }
  if (changed) emit()
}

/**
 * A (re)connect: the room will send who holds what afresh. Forget the other
 * riders; if you are riding, claim your seat again and say where it is.
 */
export function flashWelcome(): void {
  for (const s of seats) if (s.holder !== null && s.holder !== SELF) s.holder = null
  if (local.seat >= 0) {
    send(encodeClaim(local.seat))
    send(encodeState(local.seat, seats[local.seat].rec))
  }
  emit()
}

/** For tests. */
export function resetFlashTower(): void {
  for (const s of seats) {
    s.holder = null
    s.rec = createSeatRecord()
    s.l = 0
    s.v = 0
    s.phase = 'rest'
    s.npc = false
    s.restraint = 0
    s.err = 0
  }
  Object.assign(local, {
    seat: -1,
    pending: null,
    pendingSeat: -1,
    mode: 'auto',
    up: false,
    down: false,
    leaving: false,
    autoAfterDrop: false,
    confirmed: false,
    boardedAt: 0,
    notice: '',
    noticeAt: 0,
    sentAt: 0,
    sentInput: 0,
  })
  releaseHold?.()
  releaseHold = null
  rawSend = null
  emit()
}
