/**
 * The Flash Tower's eight seats: the server half. Client half:
 * src/world/flashtower/wire.ts and store.ts. KEEP IN LOCKSTEP;
 * tests/unit/flashTower.test.ts runs both.
 *
 * Each seat has at most one rider. The server decides who (first claim
 * wins), relays the rider's seat state to everyone else, and frees the seat
 * when the rider gets off, leaves or drops their connection. It never runs
 * the ride: the clients evaluate the same state on the shared clock.
 *
 *   -> ft {t:'ft', k:'c', i}                         claim seat i
 *   -> ft {t:'ft', k:'r', i}                         get off seat i
 *   -> ft {t:'ft', k:'s', i, m, n, l, v, a?, d?}     seat i's state
 *   <- ft {t:'ft', k:'c', i, b, y?}                  seat i is b's (y:1 to b)
 *   <- ft {t:'ft', k:'r', i, b}                      seat i is free again
 *   <- ft {t:'ft', k:'x', i, b?}                     your claim was refused (b has it)
 *   <- ft {t:'ft', k:'s', i, b, m, n, l, v, a?, d?}  the rider's state
 *
 * State: m 'a' auto (a = the cycle's anchor, server ms), 'm' manual, 'w'
 * lowering to get off; l lift in cm and v cm/s sampled at server time n ms;
 * d 1 when a drop started at that sample.
 *
 * RULES, enforced here because a client cannot be trusted to:
 *   - a seat held by somebody still online cannot be claimed (first wins);
 *   - one seat per player: claiming another gets you off the first;
 *   - a claim must come from within FT_REACH_M of the tower;
 *   - only the rider can send a seat's state or let it go;
 *   - at most FT_RATE frames per player per second; the rest are dropped.
 */

export const FT = 'ft'
export const FT_SEATS = 8
/** The tower's face, world metres (src/world/flashtower/site.ts FLASH_TOWER). */
export const FT_CENTRE = [9, -27]
export const FT_REACH_M = 30
/** Highest lift, cm (site.ts LIFT_MAX). */
export const FT_LIFT_MAX_CM = 4000
export const FT_SPEED_MAX_CM = 4000
export const FT_RATE = 16
const FT_WINDOW_MS = 1000
/** How far a state's time may be from the server's, ms; outside it is clamped. */
export const FT_CLOCK_SLACK_MS = 3000
/** How old an auto cycle's anchor may be, ms. */
export const FT_ANCHOR_AGE_MS = 12 * 3600 * 1000
const MODES = new Set(['a', 'm', 'w'])

function int(value, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.max(min, Math.min(max, Math.round(value)))
}

/** Validates an inbound frame; null when malformed. Times are clamped later. */
export function readFlashFrame(message) {
  const k = message.k
  if (k !== 'c' && k !== 'r' && k !== 's') return null
  const i = message.i
  if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= FT_SEATS) return null
  if (k !== 's') return { k, i }
  if (typeof message.m !== 'string' || !MODES.has(message.m)) return null
  const n = int(message.n, -1e15, 1e15)
  const l = int(message.l, 0, FT_LIFT_MAX_CM)
  const v = int(message.v, -FT_SPEED_MAX_CM, FT_SPEED_MAX_CM)
  if (n === null || l === null || v === null) return null
  const out = { k, i, m: message.m, n, l, v }
  if (message.m === 'a') {
    const a = int(message.a, -1e15, 1e15)
    if (a === null) return null
    out.a = a
  }
  if (message.d === 1) out.d = 1
  return out
}

/** The outbound state frame, rebuilt field by field. `t` first: the client routes on it. */
export function encodeFlashState(rec) {
  const out = { t: FT, k: 's', i: rec.i, b: rec.b, m: rec.m, n: rec.n, l: rec.l, v: rec.v }
  if (rec.a !== undefined) out.a = rec.a
  if (rec.d) out.d = 1
  return JSON.stringify(out)
}

export function encodeFlashClaim(i, b, mine = false) {
  return JSON.stringify(mine ? { t: FT, k: 'c', i, b, y: 1 } : { t: FT, k: 'c', i, b })
}

export function encodeFlashRelease(i, b) {
  return JSON.stringify({ t: FT, k: 'r', i, b })
}

export function encodeFlashRefusal(i, b) {
  return JSON.stringify(b ? { t: FT, k: 'x', i, b } : { t: FT, k: 'x', i })
}

/** The room's seats: index -> { b: holder id, s: last state record or null }. */
function seatsOf(room) {
  if (!(room.flashSeats instanceof Map)) room.flashSeats = new Map()
  return room.flashSeats
}

function online(room, id) {
  const p = room.players.get(id)
  return p !== undefined && !p.offline
}

function broadcast(room, exceptId, frame) {
  for (const other of room.players.values()) if (other.id !== exceptId && !other.offline) other.send(frame)
}

/** Which seat `id` holds in `room`, or -1. */
export function flashSeatOf(room, id) {
  for (const [i, seat] of seatsOf(room)) if (seat.b === id) return i
  return -1
}

function release(room, i, exceptId = null) {
  const seats = seatsOf(room)
  const seat = seats.get(i)
  if (seat === undefined) return
  seats.delete(i)
  broadcast(room, exceptId, encodeFlashRelease(i, seat.b))
}

/**
 * Applies one validated frame for `player` in `room`. Returns 'ok' or why it
 * was refused.
 */
export function applyFlashFrame(room, player, f, now) {
  if (player.ftWindow === undefined || now - player.ftWindow > FT_WINDOW_MS) {
    player.ftWindow = now
    player.ftCount = 0
  }
  if (player.ftCount >= FT_RATE) return 'rate'
  player.ftCount++

  const seats = seatsOf(room)
  const seat = seats.get(f.i)

  if (f.k === 'c') {
    if (seat !== undefined && seat.b !== player.id && online(room, seat.b)) {
      player.send(encodeFlashRefusal(f.i, seat.b))
      return 'taken'
    }
    if (Math.hypot(player.x - FT_CENTRE[0], player.z - FT_CENTRE[1]) > FT_REACH_M) {
      player.send(encodeFlashRefusal(f.i, seat?.b))
      return 'far'
    }
    if (seat !== undefined && seat.b === player.id) {
      // Already theirs (a repeat after a reconnect): just confirm it.
      player.send(encodeFlashClaim(f.i, player.id, true))
      return 'ok'
    }
    // One seat each: claiming another gets you off the first.
    const held = flashSeatOf(room, player.id)
    if (held >= 0) release(room, held)
    // A seat whose rider went offline is simply free.
    if (seat !== undefined) release(room, f.i, player.id)
    seats.set(f.i, { b: player.id, s: null })
    player.send(encodeFlashClaim(f.i, player.id, true))
    broadcast(room, player.id, encodeFlashClaim(f.i, player.id))
    return 'ok'
  }

  if (seat === undefined || seat.b !== player.id) return 'not-yours'

  if (f.k === 'r') {
    release(room, f.i, player.id)
    return 'ok'
  }

  // 's': the rider's state, times clamped onto the server's clock.
  const n = Math.min(now + FT_CLOCK_SLACK_MS, Math.max(now - FT_CLOCK_SLACK_MS, f.n))
  const rec = { i: f.i, b: player.id, m: f.m, n, l: f.l, v: f.v }
  if (f.m === 'a') rec.a = Math.min(now + FT_CLOCK_SLACK_MS, Math.max(now - FT_ANCHOR_AGE_MS, f.a))
  if (f.d) rec.d = 1
  seat.s = rec
  broadcast(room, player.id, encodeFlashState(rec))
  return 'ok'
}

/** Handles a client 'ft' frame. False only for a MALFORMED frame (a strike). */
export function handleFlashMessage(room, player, message, now) {
  const f = readFlashFrame(message)
  if (f === null) return false
  applyFlashFrame(room, player, f, now)
  return true
}

/** A player dropped their connection or left: their seat is free. */
export function flashPlayerGone(room, player) {
  const held = flashSeatOf(room, player.id)
  if (held >= 0) release(room, held, player.id)
}

/** Every held seat, for a newcomer: who has it, and what it is doing. */
export function flashBacklog(room) {
  const frames = []
  for (const [i, seat] of seatsOf(room)) {
    if (!online(room, seat.b)) continue
    frames.push(encodeFlashClaim(i, seat.b))
    if (seat.s !== null) frames.push(encodeFlashState(seat.s))
  }
  return frames
}
