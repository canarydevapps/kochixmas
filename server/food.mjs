/**
 * Food in hand, server side.
 *
 * A player who takes something (free) at a stall holds it for two minutes,
 * eating as they go, and everyone near them should see it — shrinking in step.
 * The client says what it holds and how long ago it took it, {t:'fd', h, a},
 * or that it holds nothing, {t:'fd'}. This file:
 *
 *   - accepts only an id from FOOD_IDS (protocol.mjs); anything else is a
 *     violation the caller counts;
 *   - stores it on the player record (`food`, and `foodAt` = when it was
 *     taken on THIS clock, now - a), so a welcome or join sent later carries it
 *     with its age (`fd`, `fa` on the record, while it can still be held);
 *   - relays a CHANGE to everyone else online in the room, with its age. A
 *     repeat of what is already stored (same item, taken within REPEAT_MS of
 *     the stored time — a resend on reconnect) is accepted and dropped, so a
 *     chatty client costs nothing; the same item taken AFRESH is a change;
 *   - limits a player to FOOD_CHANGES_PER_MINUTE changes, so nobody can make a
 *     room-wide broadcast out of a stall menu.
 *
 * The state lives on the record, which is dropped with it; nothing here leaks.
 */

import { MSG, encodeFood, sanitizeFood, sanitizeFoodAge } from './protocol.mjs'

/** Changes a player may broadcast per minute. Items last two minutes, so even
 *  someone trying every flavour at one counter needs a handful; this leaves
 *  plenty of room and caps a stall menu as a room-wide broadcast. */
export const FOOD_CHANGES_PER_MINUTE = 30
const WINDOW_MS = 60_000
/** The same item with a start this close to the stored one is a resend. */
const REPEAT_MS = 2_000

/**
 * Handle a client 'fd' frame. Returns false when the frame was malformed (the
 * caller adds a strike), true otherwise — including when it was dropped for
 * being a repeat or over the limit, which are not the client's fault to punish.
 */
export function handleFood(room, player, message, now) {
  if (message.t !== MSG.FOOD) return false
  const raw = message.h
  const item = sanitizeFood(raw)
  // Absent means "nothing in hand"; present and unknown is a bad frame.
  if (raw !== undefined && raw !== null && item === null) return false

  const current = typeof player.food === 'string' ? player.food : null
  // When it was taken, on this clock. Only ever earlier than now: a client
  // can say it has been eating a while, never that it will be.
  const startedAt = item === null ? now : now - sanitizeFoodAge(message.a)
  if (current === item && (item === null || Math.abs(startedAt - (player.foodAt ?? 0)) < REPEAT_MS)) {
    return true
  }

  if (player.foodWindowStart === undefined || now - player.foodWindowStart > WINDOW_MS) {
    player.foodWindowStart = now
    player.foodChanges = 0
  }
  if (player.foodChanges >= FOOD_CHANGES_PER_MINUTE) return true
  player.foodChanges++

  player.food = item
  player.foodAt = startedAt

  const frame = encodeFood(player.id, item, now - startedAt)
  for (const other of room.players.values()) {
    if (other.id !== player.id && !other.offline) other.send(frame)
  }
  return true
}
