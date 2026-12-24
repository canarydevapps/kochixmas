/**
 * Preset greeting cards, server side.
 *
 * A player near another player picks one of a fixed list of greetings; only
 * its INDEX crosses the wire, so there is no text to moderate. This file is
 * the authority on whether a greeting may go out:
 *
 *   - the preset code is a known index (readGreet in protocol.mjs);
 *   - sender and receiver are in the same room (the lookup is in the sender's
 *     own room, so another room's id simply is not found) and both online;
 *   - they are standing near each other (GREET_MAX_DISTANCE_M);
 *   - the sender is under its rate limits: one greeting per
 *     GREET_SENDER_COOLDOWN_MS to anyone, GREET_PAIR_LIMIT per minute to the
 *     same person; and the receiver is under GREET_INBOX_LIMIT per minute from
 *     everyone together.
 *
 * The limiter state lives ON the player records (`greetOut`, `greetIn`), not in
 * a map here. A record is dropped when its resume hold expires, so the state
 * goes with it and nothing here can leak; a resumed player keeps their limits,
 * so reconnecting does not reset them.
 */

import {
  GREET_INBOX_LIMIT,
  GREET_INBOX_WINDOW_MS,
  GREET_MAX_DISTANCE_M,
  GREET_PAIR_LIMIT,
  GREET_PAIR_WINDOW_MS,
  GREET_SENDER_COOLDOWN_MS,
  GREET_SPARK_RADIUS_M,
  encodeGreet,
  encodeGreetRefused,
  encodeGreetSpark,
  readGreet,
} from './protocol.mjs'

/** Drops timestamps older than the window, in place. Arrays are tiny (<= 10). */
function prune(times, now, windowMs) {
  let keep = 0
  for (let i = 0; i < times.length; i++) {
    if (now - times[i] < windowMs) times[keep++] = times[i]
  }
  times.length = keep
}

/**
 * Whether `sender` may greet `receiver` right now. Pure apart from pruning old
 * timestamps. Returns 'ok' or a refusal reason: 'wait' (any rate limit).
 */
export function checkGreetLimits(sender, receiver, now) {
  const out = sender.greetOut
  if (out !== undefined) {
    if (now - out.last < GREET_SENDER_COOLDOWN_MS) return 'wait'
    const pair = out.pairs.get(receiver.id)
    if (pair !== undefined) {
      prune(pair, now, GREET_PAIR_WINDOW_MS)
      if (pair.length >= GREET_PAIR_LIMIT) return 'wait'
    }
  }
  const inbox = receiver.greetIn
  if (inbox !== undefined) {
    prune(inbox, now, GREET_INBOX_WINDOW_MS)
    if (inbox.length >= GREET_INBOX_LIMIT) return 'wait'
  }
  return 'ok'
}

/** Records a delivered greeting against both players' limits. */
export function recordGreet(sender, receiver, now) {
  if (sender.greetOut === undefined) sender.greetOut = { last: 0, pairs: new Map() }
  const out = sender.greetOut
  out.last = now
  let pair = out.pairs.get(receiver.id)
  if (pair === undefined) {
    pair = []
    out.pairs.set(receiver.id, pair)
  }
  pair.push(now)
  // Bounded: drop pair entries whose window has fully passed, so a social
  // butterfly who greets the whole room does not grow this for the night.
  if (out.pairs.size > 16) {
    for (const [id, times] of out.pairs) {
      prune(times, now, GREET_PAIR_WINDOW_MS)
      if (times.length === 0) out.pairs.delete(id)
    }
  }
  if (receiver.greetIn === undefined) receiver.greetIn = []
  receiver.greetIn.push(now)
}

/**
 * Handles one client 'g' frame. Returns false when the frame itself was
 * malformed (so the caller can count a strike), true otherwise — a refusal is
 * a normal outcome, answered to the sender, not a protocol violation.
 *
 * @param room    {players: Map<string, Player>}
 * @param sender  the authenticated player who sent the frame
 * @param message the decoded frame
 * @param now     ms
 */
export function handleGreet(room, sender, message, now) {
  const greet = readGreet(message)
  if (greet === null) return false

  const receiver = room.players.get(greet.to)
  if (receiver === undefined || receiver.offline || receiver === sender) {
    sender.send(encodeGreetRefused('away'))
    return true
  }
  const dx = receiver.x - sender.x
  const dz = receiver.z - sender.z
  if (dx * dx + dz * dz > GREET_MAX_DISTANCE_M * GREET_MAX_DISTANCE_M) {
    sender.send(encodeGreetRefused('far'))
    return true
  }
  if (checkGreetLimits(sender, receiver, now) !== 'ok') {
    sender.send(encodeGreetRefused('wait'))
    return true
  }
  recordGreet(sender, receiver, now)

  receiver.send(encodeGreet(sender.id, greet.code))

  // The sparkle over the sender's head, for everyone else close enough to see
  // it. The sender draws its own locally; the receiver draws it from the card.
  const spark = encodeGreetSpark(sender.id)
  const r2 = GREET_SPARK_RADIUS_M * GREET_SPARK_RADIUS_M
  for (const other of room.players.values()) {
    if (other === sender || other === receiver || other.offline) continue
    const ox = other.x - sender.x
    const oz = other.z - sender.z
    if (ox * ox + oz * oz <= r2) other.send(spark)
  }
  return true
}
