/**
 * Beach toys: the server half. Client half: src/world/beach/props/wire.ts and
 * world.ts. KEEP IN LOCKSTEP; tests/unit/beachProps.test.ts runs both.
 *
 * Beach balls, rubber ducks, balloons and kites on the beach are shared: when
 * somebody kicks a ball, everyone sees it roll the same way. The clients run
 * the same deterministic physics from the same events, so all that travels is
 * the EVENT -- one small frame per pick-up, throw, kick or steer:
 *
 *   -> bp {t:'bp', k, i, n, p?, v?, a?}
 *   <- bp {t:'bp', k, i, n, b, p?, v?, a?, c?}
 *
 * k 'h' hold, 's' set loose (p cm, v cm/s, at server time n ms), 'r' home,
 * 'w' kite steer (a -100..100). `b` is the sender's id, set HERE.
 *
 * RULES, enforced here because a client cannot be trusted to:
 *   - a toy held by somebody still online can only be thrown, sent home or
 *     steered by them, and not taken by anybody else (first pick wins);
 *   - a 's' older than the toy's last event is stale (two kicks crossing);
 *   - a 's' must be within BP_REACH_M of where this server last saw the player;
 *   - at most BP_RATE frames per player per second; the rest are dropped.
 * A refused frame is answered, to its sender only, with what the toy really is
 * (`c:1`), so the sender's world snaps back into line.
 *
 * The room keeps each toy's last event, so a late arrival is sent the lot and
 * replays them: the ball somebody kicked a minute ago is where it stopped.
 */

export const BP = 'bp'
export const BP_MAX_PROPS = 96
export const BP_REACH_M = 40
export const BP_RATE = 24
const BP_WINDOW_MS = 1000
/** How far a frame's time may be from the server's, ms; outside it is clamped. */
export const BP_CLOCK_SLACK_MS = 3000
const KINDS = new Set(['h', 's', 'r', 'w'])

function vec(raw, limit) {
  if (!Array.isArray(raw) || raw.length !== 3) return null
  for (const v of raw) {
    if (typeof v !== 'number' || !Number.isInteger(v) || Math.abs(v) > limit) return null
  }
  return [raw[0], raw[1], raw[2]]
}

/** Validates an inbound frame; null when malformed. */
export function readBeachProp(message) {
  const k = message.k
  if (typeof k !== 'string' || !KINDS.has(k)) return null
  const i = message.i
  if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= BP_MAX_PROPS) return null
  const n = message.n
  if (typeof n !== 'number' || !Number.isFinite(n)) return null
  const out = { k, i, n: Math.round(n) }
  if (k === 's') {
    const p = vec(message.p, 1_000_000)
    const v = vec(message.v, 10_000)
    if (p === null || v === null) return null
    out.p = p
    out.v = v
  }
  if (k === 'w') {
    const a = message.a
    if (typeof a !== 'number' || !Number.isFinite(a)) return null
    out.a = Math.max(-100, Math.min(100, Math.round(a)))
  }
  return out
}

/** The outbound frame, rebuilt field by field. `t` first: the client routes on it. */
export function encodeBeachProp(rec, correction = false) {
  const out = { t: BP, k: rec.k, i: rec.i, n: rec.n, b: rec.b }
  if (rec.p) out.p = rec.p
  if (rec.v) out.v = rec.v
  if (rec.a !== undefined) out.a = rec.a
  if (correction) out.c = 1
  return JSON.stringify(out)
}

function toysOf(room) {
  if (!(room.beachProps instanceof Map)) room.beachProps = new Map()
  return room.beachProps
}

function holderOnline(room, id) {
  const p = room.players.get(id)
  return p !== undefined && !p.offline
}

function correct(player, rec, i, now) {
  const frame = rec ?? { k: 'r', i, n: now, b: '' }
  player.send(encodeBeachProp(frame, true))
}

/**
 * Applies one validated frame for `player` in `room`. Returns 'ok' (recorded,
 * relayed to everyone else) or why it was refused.
 */
export function applyBeachProp(room, player, f, now) {
  // Per-player rate window.
  if (player.bpWindow === undefined || now - player.bpWindow > BP_WINDOW_MS) {
    player.bpWindow = now
    player.bpCount = 0
  }
  if (player.bpCount >= BP_RATE) return 'rate'
  player.bpCount++

  const toys = toysOf(room)
  const rec = toys.get(f.i)
  const n = Math.min(now + BP_CLOCK_SLACK_MS, Math.max(now - BP_CLOCK_SLACK_MS, f.n))
  const heldByOther = rec !== undefined && rec.k === 'h' && rec.b !== player.id && holderOnline(room, rec.b)
  const heldByMe = rec !== undefined && rec.k === 'h' && rec.b === player.id

  if (f.k === 'h') {
    if (heldByOther) {
      correct(player, rec, f.i, now)
      return 'taken'
    }
  } else if (f.k === 's' || f.k === 'r') {
    if (heldByOther) {
      correct(player, rec, f.i, now)
      return 'taken'
    }
    if (f.k === 's') {
      if (rec !== undefined && !heldByMe && n < rec.n) {
        correct(player, rec, f.i, now)
        return 'stale'
      }
      const x = f.p[0] / 100
      const z = f.p[2] / 100
      if (Math.hypot(x - player.x, z - player.z) > BP_REACH_M) {
        correct(player, rec, f.i, now)
        return 'far'
      }
    }
  } else if (f.k === 'w') {
    if (!heldByMe) return 'not-held'
    rec.a = f.a
    const frame = encodeBeachProp({ k: 'w', i: f.i, n, b: player.id, a: f.a })
    for (const other of room.players.values()) if (other.id !== player.id && !other.offline) other.send(frame)
    return 'ok'
  }

  const next = { k: f.k, i: f.i, n: Math.max(n, rec?.n ?? 0), b: player.id }
  if (f.k === 's') {
    next.n = n
    next.p = f.p
    next.v = f.v
  }
  toys.set(f.i, next)
  const frame = encodeBeachProp(next)
  for (const other of room.players.values()) if (other.id !== player.id && !other.offline) other.send(frame)
  return 'ok'
}

/** Handles a client 'bp' frame. False only for a MALFORMED frame (a strike). */
export function handleBeachPropMessage(room, player, message, now) {
  const f = readBeachProp(message)
  if (f === null) return false
  applyBeachProp(room, player, f, now)
  return true
}

/** Every toy's last event, for a newcomer. A hold by somebody gone is sent as home. */
export function beachPropBacklog(room, now) {
  const frames = []
  for (const rec of toysOf(room).values()) {
    if (rec.k === 'h' && !holderOnline(room, rec.b)) {
      frames.push(encodeBeachProp({ k: 'r', i: rec.i, n: now, b: rec.b }))
    } else frames.push(encodeBeachProp(rec))
  }
  return frames
}
