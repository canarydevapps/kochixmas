/**
 * Sky lanterns: the server half.
 *
 * A player at the lantern stand lets a paper lantern go; everyone in the room
 * should see it rise. The client sends one tiny frame and this file decides
 * whether to pass it on:
 *
 *   -> sl  {t:'sl', x:dm, z:dm, s:seed}
 *   <- sl  {t:'sl', i:playerId, x:dm, z:dm, s:seed, a:ageMs}
 *
 * The frame carries a position and a flight seed and NOTHING ELSE. The wish a
 * player types stays on their device; this server never sees it, and anything
 * extra on the inbound frame is ignored rather than relayed (the outbound frame
 * is rebuilt from scratch below, never forwarded).
 *
 * RULES, enforced here because the client cannot be trusted to:
 *   - one lantern per player per LANTERN_COOLDOWN_MS (with 2 s of slack for
 *     network jitter, so an honest client at exactly 10 s is never refused);
 *   - at most LANTERN_ROOM_CAP lanterns alive in a room at once;
 *   - released within LANTERN_REACH_M of where this server last saw the player,
 *     and inside the world bounds;
 *   - a seed that is a whole number in 0..LANTERN_SEED_MAX.
 * A refused lantern is dropped silently: the client checks the same rules
 * first, so in an honest room a refusal only happens in a race.
 *
 * The room keeps what is still in the air, so a player who arrives late is sent
 * the backlog (with each lantern's age) and sees them mid-climb.
 *
 * KEEP IN LOCKSTEP with src/world/lanterns/config.ts and wire.ts;
 * tests/unit/lanterns.wire.test.ts compares the two halves.
 */

import { MSG, WORLD_BOUNDS, dequantPos, quantPos } from './protocol.mjs'

export const LANTERN_LIFE_MS = 150_000
export const LANTERN_COOLDOWN_MS = 10_000
export const LANTERN_COOLDOWN_SLACK_MS = 2_000
export const LANTERN_ROOM_CAP = 120
export const LANTERN_REACH_M = 12
export const LANTERN_SEED_MAX = 65535

/**
 * Validates an inbound lantern frame. Returns {x, z, seed} in metres, or null
 * when it is unusable (the caller counts that as a strike).
 */
export function readLantern(message) {
  const x = dequantPos(Number(message.x))
  const z = dequantPos(Number(message.z))
  const seed = message.s
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null
  if (x < WORLD_BOUNDS.minX || x > WORLD_BOUNDS.maxX) return null
  if (z < WORLD_BOUNDS.minZ || z > WORLD_BOUNDS.maxZ) return null
  if (typeof seed !== 'number' || !Number.isInteger(seed)) return null
  if (seed < 0 || seed > LANTERN_SEED_MAX) return null
  return { x, z, seed }
}

/** The outbound frame. Built field by field: nothing from the inbound frame
 *  is copied across wholesale. `t` first, which the client relies on to route
 *  the frame without a second parse. */
export function encodeLantern(playerId, x, z, seed, ageMs) {
  return JSON.stringify({
    t: MSG.LANTERN,
    i: playerId,
    x: quantPos(x),
    z: quantPos(z),
    s: seed,
    a: Math.max(0, Math.round(ageMs)),
  })
}

/** Drops lanterns that have gone out. Returns the live list. */
function liveLanterns(room, now) {
  if (!Array.isArray(room.lanterns)) room.lanterns = []
  const list = room.lanterns
  let keep = 0
  for (let i = 0; i < list.length; i++) {
    if (now - list[i].at < LANTERN_LIFE_MS) list[keep++] = list[i]
  }
  list.length = keep
  return list
}

/**
 * Applies one validated lantern for `player` in `room`. Returns 'ok' (recorded
 * and relayed to everyone else in the room) or why it was refused:
 * 'cooldown' | 'full' | 'far'.
 */
export function releaseLantern(room, player, lantern, now) {
  const last = typeof player.lanternAt === 'number' ? player.lanternAt : Number.NEGATIVE_INFINITY
  if (now - last < LANTERN_COOLDOWN_MS - LANTERN_COOLDOWN_SLACK_MS) return 'cooldown'
  if (Math.hypot(lantern.x - player.x, lantern.z - player.z) > LANTERN_REACH_M) return 'far'
  const live = liveLanterns(room, now)
  if (live.length >= LANTERN_ROOM_CAP) return 'full'

  player.lanternAt = now
  live.push({ id: player.id, x: lantern.x, z: lantern.z, seed: lantern.seed, at: now })
  const frame = encodeLantern(player.id, lantern.x, lantern.z, lantern.seed, 0)
  for (const other of room.players.values()) {
    if (other.id !== player.id && !other.offline) other.send(frame)
  }
  return 'ok'
}

/**
 * Handles a client 'sl' frame for an established session. Returns false only
 * for a MALFORMED frame, so the caller can count a strike; a well-formed
 * lantern refused by the rules is not a strike.
 */
export function handleLanternMessage(room, player, message, now) {
  const lantern = readLantern(message)
  if (lantern === null) return false
  releaseLantern(room, player, lantern, now)
  return true
}

/** Frames for every lantern still in the air, oldest first, for a newcomer. */
export function lanternBacklog(room, now) {
  const live = liveLanterns(room, now)
  const frames = []
  for (const lantern of live) {
    frames.push(encodeLantern(lantern.id, lantern.x, lantern.z, lantern.seed, now - lantern.at))
  }
  return frames
}
