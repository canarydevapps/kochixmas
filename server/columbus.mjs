/**
 * The Columbus ride's 40 seats: the server half. Client half:
 * src/world/columbus/wire.ts and store.ts. KEEP IN LOCKSTEP;
 * tests/unit/columbusRide.test.ts runs both.
 *
 * The boat swings on the shared clock and every client draws it from that
 * (src/world/columbus/motion.ts); the server never runs it. It only decides
 * who sits where: first claim wins, one seat each, claims only while boarding
 * is open, and a seat is held for that one ride (it lapses when the next
 * boarding opens). It tells everyone, and frees a seat when its rider gets
 * off, leaves or drops their connection.
 *
 *   -> cb {t:'cb', k:'c', i}               claim seat i
 *   -> cb {t:'cb', k:'r', i}               get off seat i
 *   <- cb {t:'cb', k:'c', i, b, c, y?}     seat i is b's for cycle c (y:1 to b)
 *   <- cb {t:'cb', k:'r', i, b}            seat i is free again
 *   <- cb {t:'cb', k:'x', i, b?, w?}       refused: b has it, or w 'closed' / 'far'
 *
 * RULES, enforced here because a client cannot be trusted to:
 *   - a seat held by somebody still online, for this ride, cannot be claimed;
 *   - one seat per player: claiming another gets you off the first;
 *   - a claim must come from within CB_REACH_M of the ride;
 *   - a claim must come while boarding is open (CB_BOARD_MS from each cycle's
 *     start, give or take CB_SLACK_MS for the trip over the wire);
 *   - only the rider can let a seat go;
 *   - at most CB_RATE frames per player per second; the rest are dropped.
 */

export const CB = 'cb'
/** SEAT_COUNT in src/world/columbus/site.ts. */
export const CB_SEATS = 40
/** The ride's centre, world metres (src/world/columbus/plot.ts COLUMBUS_PLOT x, z). */
export const CB_CENTRE = [-66.1, -59.7]
export const CB_REACH_M = 40
/** The cycle (motion.ts CYCLE_S, BOARD_S, EPOCH_MS), ms. */
export const CB_CYCLE_MS = 104_000
export const CB_BOARD_MS = 15_000
export const CB_EPOCH_MS = 7_000
/** How far either side of the boarding window a claim may arrive, ms. */
export const CB_SLACK_MS = 1_500
export const CB_RATE = 8
const CB_WINDOW_MS = 1000

/** The cycle a time falls in. */
export function columbusCycleOf(now) {
  return Math.floor((now - CB_EPOCH_MS) / CB_CYCLE_MS)
}

/**
 * The ride a claim at `now` is for, or null when boarding is not open. A
 * claim a moment before a cycle starts is for that cycle.
 */
export function columbusBoardingCycle(now) {
  const early = now + CB_SLACK_MS
  const c = columbusCycleOf(early)
  const into = early - CB_EPOCH_MS - c * CB_CYCLE_MS
  return into <= CB_BOARD_MS + 2 * CB_SLACK_MS ? c : null
}

/** Validates an inbound frame; null when malformed. */
export function readColumbusFrame(message) {
  const k = message.k
  if (k !== 'c' && k !== 'r') return null
  const i = message.i
  if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= CB_SEATS) return null
  return { k, i }
}

/** `t` first: the client routes on it. */
export function encodeColumbusClaim(i, b, c, mine = false) {
  return JSON.stringify(mine ? { t: CB, k: 'c', i, b, c, y: 1 } : { t: CB, k: 'c', i, b, c })
}

export function encodeColumbusRelease(i, b) {
  return JSON.stringify({ t: CB, k: 'r', i, b })
}

export function encodeColumbusRefusal(i, b, why) {
  const out = { t: CB, k: 'x', i }
  if (b) out.b = b
  if (why) out.w = why
  return JSON.stringify(out)
}

/** The room's seats: index -> { b: holder id, c: the cycle it is held for }. */
function seatsOf(room) {
  if (!(room.columbusSeats instanceof Map)) room.columbusSeats = new Map()
  return room.columbusSeats
}

function online(room, id) {
  const p = room.players.get(id)
  return p !== undefined && !p.offline
}

/** A seat counts while its holder is online and its ride is not over (the next boarding has not opened). */
function live(room, seat, now) {
  return seat !== undefined && online(room, seat.b) && columbusCycleOf(now) <= seat.c
}

function broadcast(room, exceptId, frame) {
  for (const other of room.players.values()) if (other.id !== exceptId && !other.offline) other.send(frame)
}

/** Which seat `id` holds in `room`, or -1. */
export function columbusSeatOf(room, id) {
  for (const [i, seat] of seatsOf(room)) if (seat.b === id) return i
  return -1
}

/** How many seats are held now. */
export function columbusRiders(room, now = Date.now()) {
  let n = 0
  for (const seat of seatsOf(room).values()) if (live(room, seat, now)) n++
  return n
}

function release(room, i, exceptId = null) {
  const seats = seatsOf(room)
  const seat = seats.get(i)
  if (seat === undefined) return
  seats.delete(i)
  broadcast(room, exceptId, encodeColumbusRelease(i, seat.b))
}

/** Applies one validated frame for `player`. Returns 'ok' or why it was refused. */
export function applyColumbusFrame(room, player, f, now) {
  if (player.cbWindow === undefined || now - player.cbWindow > CB_WINDOW_MS) {
    player.cbWindow = now
    player.cbCount = 0
  }
  if (player.cbCount >= CB_RATE) return 'rate'
  player.cbCount++

  const seats = seatsOf(room)
  const seat = seats.get(f.i)

  if (f.k === 'c') {
    const cycle = columbusBoardingCycle(now)
    if (seat !== undefined && seat.b === player.id && cycle !== null && seat.c === cycle) {
      // Already theirs for this ride (a repeat after a reconnect): confirm it.
      player.send(encodeColumbusClaim(f.i, player.id, seat.c, true))
      return 'ok'
    }
    if (seat !== undefined && seat.b !== player.id && live(room, seat, now) && (cycle === null || seat.c >= cycle)) {
      player.send(encodeColumbusRefusal(f.i, seat.b, 'taken'))
      return 'taken'
    }
    if (cycle === null) {
      player.send(encodeColumbusRefusal(f.i, null, 'closed'))
      return 'closed'
    }
    if (
      typeof player.x !== 'number' ||
      typeof player.z !== 'number' ||
      Math.hypot(player.x - CB_CENTRE[0], player.z - CB_CENTRE[1]) > CB_REACH_M
    ) {
      player.send(encodeColumbusRefusal(f.i, null, 'far'))
      return 'far'
    }
    // One seat each: claiming another gets you off the first.
    const held = columbusSeatOf(room, player.id)
    if (held >= 0 && held !== f.i) release(room, held)
    // A seat whose rider went offline, or whose ride is over, is simply free.
    if (seat !== undefined) release(room, f.i, player.id)
    seats.set(f.i, { b: player.id, c: cycle })
    player.send(encodeColumbusClaim(f.i, player.id, cycle, true))
    broadcast(room, player.id, encodeColumbusClaim(f.i, player.id, cycle))
    return 'ok'
  }

  // 'r'
  if (seat === undefined || seat.b !== player.id) return 'not-yours'
  release(room, f.i, player.id)
  return 'ok'
}

/** Handles a client 'cb' frame. False only for a MALFORMED frame (a strike). */
export function handleColumbusMessage(room, player, message, now) {
  const f = readColumbusFrame(message)
  if (f === null) return false
  applyColumbusFrame(room, player, f, now)
  return true
}

/** A player dropped their connection or left: their seat is free. */
export function columbusPlayerGone(room, player) {
  const held = columbusSeatOf(room, player.id)
  if (held >= 0) release(room, held, player.id)
}

/** Every live seat, for a newcomer: who has it, for which ride. */
export function columbusBacklog(room, now = Date.now()) {
  const frames = []
  for (const [i, seat] of seatsOf(room)) {
    if (!live(room, seat, now)) continue
    frames.push(encodeColumbusClaim(i, seat.b, seat.c))
  }
  return frames
}
