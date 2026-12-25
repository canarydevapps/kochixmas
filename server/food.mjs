/**
 * Food in hand, server side.
 *
 * A player who takes something (free) at a stall holds it for 7-9 seconds, and
 * everyone near them should see it. The client says what it holds, {t:'fd', h},
 * or that it holds nothing, {t:'fd'}. This file:
 *
 *   - accepts only an id from FOOD_IDS (protocol.mjs); anything else is a
 *     violation the caller counts;
 *   - stores it on the player record (`food`, `foodAt`), so a welcome or join
 *     sent later carries it (`fd` on the record, while it can still be held);
 *   - relays a CHANGE to everyone else online in the room. A repeat of what is
 *     already stored is accepted and dropped, so a chatty client costs nothing;
 *   - limits a player to FOOD_CHANGES_PER_MINUTE changes, so nobody can make a
 *     room-wide broadcast out of a stall menu.
 *
 * The state lives on the record, which is dropped with it; nothing here leaks.
 */

import { MSG, encodeFood, sanitizeFood } from './protocol.mjs'

/** Changes a player may broadcast per minute. Items last 7-9 s, so taking and
 *  finishing back to back is about sixteen a minute; this leaves room for a
 *  few early Finishes and nobody needs more. */
export const FOOD_CHANGES_PER_MINUTE = 30
const WINDOW_MS = 60_000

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
  if (current === item) return true

  if (player.foodWindowStart === undefined || now - player.foodWindowStart > WINDOW_MS) {
    player.foodWindowStart = now
    player.foodChanges = 0
  }
  if (player.foodChanges >= FOOD_CHANGES_PER_MINUTE) return true
  player.foodChanges++

  player.food = item
  player.foodAt = now

  const frame = encodeFood(player.id, item)
  for (const other of room.players.values()) {
    if (other.id !== player.id && !other.offline) other.send(frame)
  }
  return true
}
