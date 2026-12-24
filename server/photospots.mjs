/**
 * Group photo countdowns, server side.
 *
 * KEEP IN LOCKSTEP WITH src/world/photospots/wire.ts (tag, keys, limits) and
 * src/world/photospots/sites.ts (spot positions, in order). The server has no
 * build step, so the halves are copies and tests/unit/photospots.test.ts holds
 * them together.
 *
 *   -> ph  {t:'ph', s:spotIndex}
 *   <- ph  {t:'ph', s:spotIndex, n:serverTimeMs, i:starterId}
 *
 * A player at a photo spot presses E; everyone else standing near that spot
 * gets the countdown so they can pose. Only an index travels — the photos are
 * taken and kept on each player's own device and never come here.
 *
 * Checks, all of them silent drops (nothing here is worth a strike: a refused
 * countdown is two friends pressing E in the same second):
 *   - the index is one of PHOTO_SPOT_POSITIONS;
 *   - the sender's last reported position is within START_REACH_M of it;
 *   - that spot has not started a countdown in this room for COOLDOWN_MS;
 *   - this player has not started one anywhere for COOLDOWN_MS.
 */

export const GROUP_PHOTO_TAG = 'ph'
export const GROUP_PHOTO_COUNTDOWN_MS = 3000
export const GROUP_PHOTO_COOLDOWN_MS = 10_000

/**
 * World metres, in the order of PHOTO_SPOTS in sites.ts: bridge, pappanji,
 * tree, stage. Append only — the index is the wire format.
 */
export const PHOTO_SPOT_POSITIONS = [
  [46, -120.9],
  // Pappanji: 15 m east of the island's axis on the Tree Side bank; moved with
  // the island to grid E7, world (-70, -178), 2026-12-24.
  [-55, -140.5],
  // Tree: 9.5 m east of the trunk, which moved to (-88, -108) with
  // composition.RAIN_TREE_SHIFT (2026-12-24).
  [-78.5, -108],
  // Stage: stageSiteToWorld(11, -17) in src/world/photospots/sites.ts, for the
  // stage at world (-84, -247.5) on Party Side, turned to face the opening
  // camera (openingView.ts) -- re-derive this if the stage or the camera
  // moves (moved to the second land, nudged clear of the bay, moved 12.5 m
  // north with the island, re-derived for grid E7, then turned to the opening
  // camera and nudged 15 m west, 2026-12-24).
  [-95.7, -230.97],
]

/** The client offers the prompt at 2.4 m. The slack covers the 10 Hz move
 *  beat and someone stepping off as they press. */
export const START_REACH_M = 6
/** Who hears about it: anyone this close to the spot. Wide enough to catch a
 *  friend walking up to join; tight enough that the whole room is not told. */
export const NOTIFY_RADIUS_M = 25

/** Validates a client 'ph' frame. Returns the spot index or null. */
export function readGroupPhoto(message) {
  const spot = message?.s
  if (typeof spot !== 'number' || !Number.isInteger(spot)) return null
  if (spot < 0 || spot >= PHOTO_SPOT_POSITIONS.length) return null
  return spot
}

export function encodeGroupPhoto(spot, serverTimeMs, starterId) {
  return JSON.stringify({ t: GROUP_PHOTO_TAG, s: spot, n: serverTimeMs, i: starterId })
}

/**
 * Per-room, per-spot and per-player memory of the last start. WeakMaps, so a
 * room or player that goes away takes its entries with it.
 */
export function createGroupPhotoLimiter() {
  const bySpot = new WeakMap()
  const byPlayer = new WeakMap()
  return {
    /** True (and the start is recorded) if this start is allowed now. */
    tryStart(room, player, spot, now) {
      let spots = bySpot.get(room)
      if (spots === undefined) {
        spots = new Array(PHOTO_SPOT_POSITIONS.length).fill(-Infinity)
        bySpot.set(room, spots)
      }
      if (now - spots[spot] < GROUP_PHOTO_COOLDOWN_MS) return false
      const last = byPlayer.get(player) ?? -Infinity
      if (now - last < GROUP_PHOTO_COOLDOWN_MS) return false
      spots[spot] = now
      byPlayer.set(player, now)
      return true
    },
  }
}

/**
 * Handles one client 'ph' frame. Returns how many players were told, or -1
 * when the frame was refused. `room.players` is the rooms.mjs Map of records
 * ({x, z, offline, send}).
 */
export function handleGroupPhoto(room, player, message, now, limiter) {
  const spot = readGroupPhoto(message)
  if (spot === null) return -1
  const [sx, sz] = PHOTO_SPOT_POSITIONS[spot]
  if (Math.hypot(player.x - sx, player.z - sz) > START_REACH_M) return -1
  if (!limiter.tryStart(room, player, spot, now)) return -1

  const text = encodeGroupPhoto(spot, now, player.id)
  let told = 0
  for (const other of room.players.values()) {
    if (other === player || other.offline) continue
    if (Math.hypot(other.x - sx, other.z - sz) > NOTIFY_RADIUS_M) continue
    other.send(text)
    told++
  }
  return told
}
