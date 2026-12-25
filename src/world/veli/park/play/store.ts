/**
 * Who is playing on what in the park, outside React, and its socket.
 *
 *   slots   every play slot (`slots.ts`): nobody, you, or another player, and
 *           the shared-clock ms their go began (the server's stamp)
 *   ride    your go: which slot, since when, whether the server said yes, and
 *           the board / leave hand-offs the nav consumes
 *
 * The room hook (`src/net/useRoom.ts`) binds a sender, hands inbound 'pp'
 * frames to `receiveParkFrame` and reports players who leave. The nav
 * (`nav.ts`) puts your body on its slot and steps the 30 s timer; the HUD
 * (`components/park/ParkPlayHud.tsx`) offers the prompts and the "Get off"
 * button; `PlayEquipment.tsx` moves the swing, plank or deck a rider is on.
 *
 * With no server (offline, or a solo dev run) a claim is granted at once.
 */

import { holdInteractions } from '../../../interact/registry'
import { PLAY_SLOTS, PLAY_SLOT_COUNT, RIDE_S, slotsOfPiece } from './slots'
import { decodeParkFrame, encodeParkClaim, encodeParkRelease } from './wire'

/** The holder id that means "you". */
export const SELF = '@self'

/** A held slot whose go began longer ago than this has lapsed (the server's grace too). */
export const LAPSE_MS = RIDE_S * 1000 + 5000

export type SlotView = {
  /** null: free; SELF: you; else a player id. */
  holder: string | null
  /** Shared-clock ms the go began. */
  n: number
}

export type LocalRide = {
  /** Your slot, or -1. */
  slot: number
  /** Shared-clock ms your go began (the server's stamp once it has answered). */
  startMs: number
  /** The server said yes (or there is no server). */
  confirmed: boolean
  /** For the nav, consumed on its next carry: on to the slot, or off it. */
  pending: 'board' | 'leave' | null
  pendingSlot: number
  /** performance.now() when you got on: the E that sat you down is not the E that gets you off. */
  boardedPerf: number
  /** One-line notice for the HUD, and when it was set (Date.now()). */
  notice: string
  noticeAt: number
}

const slots: SlotView[] = Array.from({ length: PLAY_SLOT_COUNT }, () => ({ holder: null, n: 0 }))

export const ride: LocalRide = {
  slot: -1,
  startMs: 0,
  confirmed: false,
  pending: null,
  pendingSlot: -1,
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

export function parkVersion(): number {
  return version
}

export function subscribePark(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function bindParkSender(fn: (text: string) => boolean): () => void {
  rawSend = fn
  return () => {
    if (rawSend === fn) rawSend = null
  }
}

/* ------------------------------------------------------------- queries --- */

export function parkSlots(): readonly SlotView[] {
  return slots
}

/** Is slot `i` held at `nowMs` (by anybody, you included)? A lapsed claim is not. */
export function slotHeld(i: number, nowMs: number): boolean {
  const s = slots[i]
  if (s === undefined || s.holder === null) return false
  return s.holder === SELF || nowMs - s.n <= LAPSE_MS
}

/** May slot `i` be taken by you at `nowMs`? */
export function slotFree(i: number, nowMs: number): boolean {
  return slots[i] !== undefined && !slotHeld(i, nowMs)
}

/** The go's start on slot `i`, or NaN when nobody is on it. */
export function slotStart(i: number, nowMs: number): number {
  return slotHeld(i, nowMs) ? slots[i].n : Number.NaN
}

/** Is anyone on any slot of this piece? (The seesaw rocks and the deck spins for any rider.) */
export function pieceRidden(pieceId: string, nowMs: number): boolean {
  for (const s of slotsOfPiece(pieceId)) if (slotHeld(s.index, nowMs)) return true
  return false
}

/** A free slot of the piece, or -1. */
export function freeSlotOf(pieceId: string, nowMs: number): number {
  for (const s of slotsOfPiece(pieceId)) if (slotFree(s.index, nowMs)) return s.index
  return -1
}

/** Seconds left on your go, or 0. */
export function rideTimeLeft(nowMs: number): number {
  if (ride.slot < 0) return 0
  return Math.max(0, RIDE_S - (nowMs - ride.startMs) / 1000)
}

/* ------------------------------------------------------------- actions --- */

/** Get on slot `i` (the prompt). False when you are already playing or it is taken. */
export function boardSlot(i: number, nowMs: number): boolean {
  if (ride.slot >= 0 || ride.pending !== null || !slotFree(i, nowMs)) return false
  const s = slots[i]
  s.holder = SELF
  s.n = nowMs
  ride.slot = i
  ride.startMs = nowMs
  ride.pending = 'board'
  ride.pendingSlot = i
  ride.boardedPerf = typeof performance !== 'undefined' ? performance.now() : 0
  // Offline, nobody can refuse: the claim is as good as granted.
  ride.confirmed = !send(encodeParkClaim(i))
  releaseHold?.()
  releaseHold = holdInteractions()
  emit()
  return true
}

/** Get on the first free slot of a piece (the merry-go-round, the sand pit). */
export function boardPiece(pieceId: string, nowMs: number): boolean {
  const i = freeSlotOf(pieceId, nowMs)
  return i >= 0 && boardSlot(i, nowMs)
}

/** Off now: "Get off", E, the 30 s running out, or the body being moved away. */
export function leaveRide(): void {
  const i = ride.slot
  if (i < 0) return
  const s = slots[i]
  if (s.holder === SELF) {
    s.holder = null
    send(encodeParkRelease(i))
  }
  ride.slot = -1
  ride.pending = 'leave'
  ride.pendingSlot = i
  releaseHold?.()
  releaseHold = null
  emit()
}

/** Once a frame (the nav): ends the go when its time is up. */
export function stepParkPlay(nowMs: number): void {
  if (ride.slot >= 0 && nowMs - ride.startMs >= RIDE_S * 1000) leaveRide()
}

/** The nav's word that the body is no longer on the slot (teleported, respawned). */
export function rideLost(): void {
  if (ride.slot >= 0) {
    leaveRide()
    // Already elsewhere: nothing to put down.
    ride.pending = null
  }
}

function refused(i: number, by: string | null): void {
  if (ride.slot !== i) return
  slots[i].holder = by
  ride.slot = -1
  ride.pending = 'leave'
  ride.pendingSlot = i
  ride.notice = `Someone just got on the ${PLAY_SLOTS[i].title.toLowerCase()} first`
  ride.noticeAt = Date.now()
  releaseHold?.()
  releaseHold = null
}

/* -------------------------------------------------------------- network --- */

/** An inbound 'pp' frame. True when it was one of ours. */
export function receiveParkFrame(text: string, nowMs: number): boolean {
  const f = decodeParkFrame(text)
  if (f === null) return false
  const s = slots[f.i]
  switch (f.k) {
    case 'c': {
      if (f.mine) {
        if (ride.slot === f.i) {
          ride.confirmed = true
          // The server's stamp is the go's start for everyone; adopt it.
          ride.startMs = f.n
          s.n = f.n
          emit()
        }
        return true
      }
      if (s.holder === SELF && ride.slot === f.i) refused(f.i, f.b)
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
      if (ride.slot === f.i) refused(f.i, f.b)
      else if (f.b !== null && s.holder === null) {
        s.holder = f.b
        s.n = nowMs
      }
      emit()
      return true
    }
  }
}

/** Somebody left the room: their slot is free. */
export function parkPlayerLeft(id: string): void {
  let changed = false
  for (const s of slots) {
    if (s.holder === id) {
      s.holder = null
      changed = true
    }
  }
  if (changed) emit()
}

/**
 * A (re)connect: the room will send who holds what afresh. Forget the others;
 * if you are playing, claim your slot again (the server keeps its start).
 */
export function parkWelcome(): void {
  for (const s of slots) if (s.holder !== null && s.holder !== SELF) s.holder = null
  if (ride.slot >= 0) send(encodeParkClaim(ride.slot))
  emit()
}

/** For tests. */
export function resetParkPlay(): void {
  for (const s of slots) {
    s.holder = null
    s.n = 0
  }
  Object.assign(ride, {
    slot: -1,
    startMs: 0,
    confirmed: false,
    pending: null,
    pendingSlot: -1,
    boardedPerf: 0,
    notice: '',
    noticeAt: 0,
  })
  releaseHold?.()
  releaseHold = null
  rawSend = null
  emit()
}
