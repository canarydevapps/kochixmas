/**
 * Playing in the Veli park (swings, seesaws, slides, the merry-go-round, the
 * spring riders, the fort's tubes, the jungle gym, the sand pit): the server
 * half. Client half: src/world/veli/park/play/wire.ts and store.ts. KEEP IN
 * LOCKSTEP; tests/unit/parkPlay.test.ts runs both.
 *
 * Every place to play is a numbered SLOT (src/world/veli/park/play/slots.ts).
 * The server decides who has each (first claim wins), stamps WHEN they got it
 * on its own clock, and tells everyone. It never runs a ride: every client
 * draws the same swing arc, plank and spin from that stamp and the shared clock.
 *
 *   -> pp {t:'pp', k:'c', i}               claim slot i
 *   -> pp {t:'pp', k:'r', i}               get off slot i
 *   <- pp {t:'pp', k:'c', i, b, n, y?}     slot i is b's since server ms n (y:1 to b)
 *   <- pp {t:'pp', k:'r', i, b}            slot i is free again
 *   <- pp {t:'pp', k:'x', i, b?}           your claim was refused (b has it)
 *
 * RULES, enforced here because a client cannot be trusted to:
 *   - a slot held by somebody still online cannot be claimed (first wins);
 *   - one slot per player: claiming another gets you off the first;
 *   - a claim must come from within PP_REACH_M of the park;
 *   - a go lasts PP_RIDE_MS; a claim older than that plus PP_GRACE_MS has
 *     lapsed (a client that never sent its release), and anyone may take it;
 *   - only the holder can let a slot go;
 *   - at most PP_RATE frames per player per second; the rest are dropped.
 */

export const PP = 'pp'
/** PLAY_SLOT_COUNT in slots.ts. */
export const PP_SLOTS = 27
/** The park's play area, world metres (slots.ts PLAY_AREA), and how far from it a claim may come. */
export const PP_CENTRE = [35.3, -77.8]
export const PP_REACH_M = 75
/** RIDE_S in slots.ts, ms. */
export const PP_RIDE_MS = 30_000
export const PP_GRACE_MS = 5_000
export const PP_RATE = 8
const PP_WINDOW_MS = 1000

/** Validates an inbound frame; null when malformed. */
export function readParkFrame(message) {
  const k = message.k
  if (k !== 'c' && k !== 'r') return null
  const i = message.i
  if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= PP_SLOTS) return null
  return { k, i }
}

/** `t` first: the client routes on it. */
export function encodeParkClaim(i, b, n, mine = false) {
  return JSON.stringify(mine ? { t: PP, k: 'c', i, b, n, y: 1 } : { t: PP, k: 'c', i, b, n })
}

export function encodeParkRelease(i, b) {
  return JSON.stringify({ t: PP, k: 'r', i, b })
}

export function encodeParkRefusal(i, b) {
  return JSON.stringify(b ? { t: PP, k: 'x', i, b } : { t: PP, k: 'x', i })
}

/** The room's slots: index -> { b: holder id, n: server ms granted }. */
function slotsOf(room) {
  if (!(room.parkSlots instanceof Map)) room.parkSlots = new Map()
  return room.parkSlots
}

function online(room, id) {
  const p = room.players.get(id)
  return p !== undefined && !p.offline
}

function live(room, slot, now) {
  return slot !== undefined && online(room, slot.b) && now - slot.n <= PP_RIDE_MS + PP_GRACE_MS
}

function broadcast(room, exceptId, frame) {
  for (const other of room.players.values()) if (other.id !== exceptId && !other.offline) other.send(frame)
}

/** Which slot `id` holds in `room`, or -1. */
export function parkSlotOf(room, id) {
  for (const [i, slot] of slotsOf(room)) if (slot.b === id) return i
  return -1
}

function release(room, i, exceptId = null) {
  const slots = slotsOf(room)
  const slot = slots.get(i)
  if (slot === undefined) return
  slots.delete(i)
  broadcast(room, exceptId, encodeParkRelease(i, slot.b))
}

/** Applies one validated frame for `player`. Returns 'ok' or why it was refused. */
export function applyParkFrame(room, player, f, now) {
  if (player.ppWindow === undefined || now - player.ppWindow > PP_WINDOW_MS) {
    player.ppWindow = now
    player.ppCount = 0
  }
  if (player.ppCount >= PP_RATE) return 'rate'
  player.ppCount++

  const slots = slotsOf(room)
  const slot = slots.get(f.i)

  if (f.k === 'c') {
    if (slot !== undefined && slot.b === player.id && now - slot.n <= PP_RIDE_MS + PP_GRACE_MS) {
      // Already theirs (a repeat after a reconnect): confirm it, same start.
      player.send(encodeParkClaim(f.i, player.id, slot.n, true))
      return 'ok'
    }
    if (slot !== undefined && slot.b !== player.id && live(room, slot, now)) {
      player.send(encodeParkRefusal(f.i, slot.b))
      return 'taken'
    }
    if (
      typeof player.x !== 'number' ||
      typeof player.z !== 'number' ||
      Math.hypot(player.x - PP_CENTRE[0], player.z - PP_CENTRE[1]) > PP_REACH_M
    ) {
      player.send(encodeParkRefusal(f.i, slot?.b))
      return 'far'
    }
    // One slot each: claiming another gets you off the first.
    const held = parkSlotOf(room, player.id)
    if (held >= 0 && held !== f.i) release(room, held)
    // A slot whose holder went offline, or whose go lapsed, is simply free.
    if (slot !== undefined) release(room, f.i, player.id)
    slots.set(f.i, { b: player.id, n: now })
    player.send(encodeParkClaim(f.i, player.id, now, true))
    broadcast(room, player.id, encodeParkClaim(f.i, player.id, now))
    return 'ok'
  }

  // 'r'
  if (slot === undefined || slot.b !== player.id) return 'not-yours'
  release(room, f.i, player.id)
  return 'ok'
}

/** Handles a client 'pp' frame. False only for a MALFORMED frame (a strike). */
export function handleParkMessage(room, player, message, now) {
  const f = readParkFrame(message)
  if (f === null) return false
  applyParkFrame(room, player, f, now)
  return true
}

/** A player dropped their connection or left: their slot is free. */
export function parkPlayerGone(room, player) {
  const held = parkSlotOf(room, player.id)
  if (held >= 0) release(room, held, player.id)
}

/** Every live slot, for a newcomer: who has it, and since when. */
export function parkBacklog(room, now = Date.now()) {
  const frames = []
  for (const [i, slot] of slotsOf(room)) {
    if (!live(room, slot, now)) continue
    frames.push(encodeParkClaim(i, slot.b, slot.n))
  }
  return frames
}
