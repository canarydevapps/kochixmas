/**
 * The carnival's rides (carousel, mini train, bumper cars): the server half.
 * Client half: src/world/carnival/wire.ts and store.ts. KEEP IN LOCKSTEP;
 * tests/unit/carnival.test.ts runs both.
 *
 * Every seat is numbered (src/world/carnival/seats.ts): 0..15 the carousel,
 * 16..27 the train, 28..37 the bumper cars. The server decides who has each
 * (first claim wins), stamps WHEN they got it on its own clock, and tells
 * everyone. It never runs a ride: every client turns the carousel and runs the
 * train from the shared clock, and a bumper-car driver's car is wherever their
 * body is, which the ordinary player pose stream already carries.
 *
 *   -> cv {t:'cv', k:'c', i}               claim seat i
 *   -> cv {t:'cv', k:'r', i}               get off seat i
 *   <- cv {t:'cv', k:'c', i, b, n, y?}     seat i is b's since server ms n (y:1 to b)
 *   <- cv {t:'cv', k:'r', i, b}            seat i is free again
 *   <- cv {t:'cv', k:'x', i, b?}           your claim was refused (b has it)
 *
 * RULES, enforced here because a client cannot be trusted to:
 *   - a seat held by somebody still online cannot be claimed (first wins);
 *   - one seat per player: claiming another gets you off the first;
 *   - a claim must come from within CV_REACH_M of the carnival;
 *   - a go lasts at most its ride's CV_RIDE_MS; older than that plus
 *     CV_GRACE_MS it has lapsed (a client that never sent its release), and
 *     anyone may take the seat;
 *   - only the holder can let a seat go;
 *   - at most CV_RATE frames per player per second; the rest are dropped.
 */

export const CV = 'cv'
/** SEAT_COUNT in seats.ts, and where each ride's seats begin (TRAIN_FIRST, BUMPER_FIRST). */
export const CV_SEATS = 38
export const CV_TRAIN_FIRST = 16
export const CV_BUMPER_FIRST = 28
/** The zone's centre, world metres (zone.ts CARNIVAL_CENTRE), and how far from it a claim may come. */
export const CV_CENTRE = [-26.5, -77.5]
export const CV_REACH_M = 45
/** RIDE_MAX_S in seats.ts, ms: carousel, train (one whole cycle), bumper cars. */
export const CV_RIDE_MS = { carousel: 50_000, train: 81_000, bumper: 50_000 }
export const CV_GRACE_MS = 5_000
export const CV_RATE = 8
const CV_WINDOW_MS = 1000

export function cvRideOf(i) {
  return i < CV_TRAIN_FIRST ? 'carousel' : i < CV_BUMPER_FIRST ? 'train' : 'bumper'
}

/** Validates an inbound frame; null when malformed. */
export function readCarnivalFrame(message) {
  const k = message.k
  if (k !== 'c' && k !== 'r') return null
  const i = message.i
  if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= CV_SEATS) return null
  return { k, i }
}

/** `t` first: the client routes on it. */
export function encodeCarnivalClaim(i, b, n, mine = false) {
  return JSON.stringify(mine ? { t: CV, k: 'c', i, b, n, y: 1 } : { t: CV, k: 'c', i, b, n })
}

export function encodeCarnivalRelease(i, b) {
  return JSON.stringify({ t: CV, k: 'r', i, b })
}

export function encodeCarnivalRefusal(i, b) {
  return JSON.stringify(b ? { t: CV, k: 'x', i, b } : { t: CV, k: 'x', i })
}

/** The room's seats: index -> { b: holder id, n: server ms granted }. */
function seatsOf(room) {
  if (!(room.carnivalSeats instanceof Map)) room.carnivalSeats = new Map()
  return room.carnivalSeats
}

function online(room, id) {
  const p = room.players.get(id)
  return p !== undefined && !p.offline
}

function lapse(i) {
  return CV_RIDE_MS[cvRideOf(i)] + CV_GRACE_MS
}

function live(room, i, seat, now) {
  return seat !== undefined && online(room, seat.b) && now - seat.n <= lapse(i)
}

function broadcast(room, exceptId, frame) {
  for (const other of room.players.values()) if (other.id !== exceptId && !other.offline) other.send(frame)
}

/** Which seat `id` holds in `room`, or -1. */
export function carnivalSeatOf(room, id) {
  for (const [i, seat] of seatsOf(room)) if (seat.b === id) return i
  return -1
}

function release(room, i, exceptId = null) {
  const seats = seatsOf(room)
  const seat = seats.get(i)
  if (seat === undefined) return
  seats.delete(i)
  broadcast(room, exceptId, encodeCarnivalRelease(i, seat.b))
}

/** Applies one validated frame for `player`. Returns 'ok' or why it was refused. */
export function applyCarnivalFrame(room, player, f, now) {
  if (player.cvWindow === undefined || now - player.cvWindow > CV_WINDOW_MS) {
    player.cvWindow = now
    player.cvCount = 0
  }
  if (player.cvCount >= CV_RATE) return 'rate'
  player.cvCount++

  const seats = seatsOf(room)
  const seat = seats.get(f.i)

  if (f.k === 'c') {
    if (seat !== undefined && seat.b === player.id && now - seat.n <= lapse(f.i)) {
      // Already theirs (a repeat after a reconnect): confirm it, same start.
      player.send(encodeCarnivalClaim(f.i, player.id, seat.n, true))
      return 'ok'
    }
    if (seat !== undefined && seat.b !== player.id && live(room, f.i, seat, now)) {
      player.send(encodeCarnivalRefusal(f.i, seat.b))
      return 'taken'
    }
    if (
      typeof player.x !== 'number' ||
      typeof player.z !== 'number' ||
      Math.hypot(player.x - CV_CENTRE[0], player.z - CV_CENTRE[1]) > CV_REACH_M
    ) {
      player.send(encodeCarnivalRefusal(f.i, seat?.b))
      return 'far'
    }
    // One seat each: claiming another gets you off the first.
    const held = carnivalSeatOf(room, player.id)
    if (held >= 0 && held !== f.i) release(room, held)
    // A seat whose holder went offline, or whose go lapsed, is simply free.
    if (seat !== undefined) release(room, f.i, player.id)
    seats.set(f.i, { b: player.id, n: now })
    player.send(encodeCarnivalClaim(f.i, player.id, now, true))
    broadcast(room, player.id, encodeCarnivalClaim(f.i, player.id, now))
    return 'ok'
  }

  // 'r'
  if (seat === undefined || seat.b !== player.id) return 'not-yours'
  release(room, f.i, player.id)
  return 'ok'
}

/** Handles a client 'cv' frame. False only for a MALFORMED frame (a strike). */
export function handleCarnivalMessage(room, player, message, now) {
  const f = readCarnivalFrame(message)
  if (f === null) return false
  applyCarnivalFrame(room, player, f, now)
  return true
}

/** A player dropped their connection or left: their seat is free. */
export function carnivalPlayerGone(room, player) {
  const held = carnivalSeatOf(room, player.id)
  if (held >= 0) release(room, held, player.id)
}

/** Every live seat, for a newcomer: who has it, and since when. */
export function carnivalBacklog(room, now = Date.now()) {
  const frames = []
  for (const [i, seat] of seatsOf(room)) {
    if (!live(room, i, seat, now)) continue
    frames.push(encodeCarnivalClaim(i, seat.b, seat.n))
  }
  return frames
}
