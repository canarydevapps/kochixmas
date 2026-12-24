/**
 * Room state for the Fort Kochi New Year world.
 *
 * A room is a bag of at most ROOM_CAPACITY players plus the bookkeeping needed
 * to relay their movement. There is no persistence and no database: if the
 * process restarts everyone simply reconnects and lands in a fresh room, which
 * is the right trade for a one-night event running on a free box.
 *
 * Interest management lives here (`buildSnapshotFor`): a player only hears
 * about movement inside INTEREST_RADIUS metres. Identity (join/leave) is
 * room-wide so name tags and player counts stay correct, but 50 avatars worth
 * of position updates never reach a phone that cannot see them.
 */

import { randomUUID } from 'node:crypto'

import {
  FAR_DIVISOR,
  FORCED_REFRESH_MS,
  INTEREST_RADIUS,
  MID_DIVISOR,
  MID_RADIUS,
  NEAR_RADIUS,
  RESUME_GRACE_MS,
  ROOM_CAPACITY,
  STATE,
  encodeJoin,
  encodeKeepalive,
  encodeLeave,
  encodeSnapshot,
  playerRecord,
  quantPos,
} from './protocol.mjs'

/** Squared, so the hot loop never calls Math.sqrt. */
const INTEREST_RADIUS_SQ = INTEREST_RADIUS * INTEREST_RADIUS
const NEAR_RADIUS_SQ = NEAR_RADIUS * NEAR_RADIUS
const MID_RADIUS_SQ = MID_RADIUS * MID_RADIUS

/** A player that has not sent a move in this long is left out of snapshots:
 *  a backgrounded tab throttles timers, and a frozen avatar is worse than an
 *  absent one. The record stays, so they reappear the moment they come back. */
const ZOMBIE_MS = 3000

/** A player with nobody nearby still needs to hear from the server now and
 *  then, but not ten times a second. */
const KEEPALIVE_INTERVAL_MS = 1500

/** Hard ceiling on rooms, so a flood cannot grow the process without bound.
 *  40 x 50 = 2000 concurrent players, far past what a free box will serve. */
const MAX_ROOMS = 40

/** Short ids keep every snapshot row small. Scoped per room, so three
 *  characters of base36 is plenty (collisions are retried). */
function makePlayerId(room) {
  for (let attempt = 0; attempt < 24; attempt++) {
    const id = Math.floor(Math.random() * 46656).toString(36).padStart(3, '0')
    if (!room.players.has(id)) return id
  }
  // Astronomically unlikely; fall back to something certainly unique.
  return `p${room.nextFallbackId++}`
}

export function createRoomRegistry() {
  /** @type {Map<string, Room>} */
  const rooms = new Map()
  /**
   * Resume key -> where the record it unlocks lives. Keys are single use and
   * rotate on every welcome, so this map is also the authority on which keys
   * are still live; a lookup is only trusted when the player it points at is
   * still holding that same key.
   * @type {Map<string, {room: Room, playerId: string}>}
   */
  const resume = new Map()
  let autoRoomCounter = 0

  function createRoom(id) {
    /** @type {Room} */
    const room = {
      id,
      players: new Map(),
      nextFallbackId: 1,
      // Hands each arriving player the next broadcast slot. A counter rather
      // than a hash of the id, because a counter spreads players perfectly
      // evenly across the cycle while a hash only does so on average — and with
      // fifty players an uneven hash shows up as a lumpy tick.
      nextPhase: 0,
      createdAt: Date.now(),
    }
    rooms.set(id, room)
    return room
  }

  return {
    rooms,
    resume,

    /** Rooms currently holding at least one player. */
    get roomCount() {
      return rooms.size
    },

    /** Players actually connected. Records being held for a reconnect are not
     *  counted: nobody can see them, so reporting them would overstate how busy
     *  the world is on the health endpoint and in the UI. */
    get playerCount() {
      let total = 0
      for (const room of rooms.values()) total += liveCount(room)
      return total
    },

    /** Records held for a reconnect. Watch this on the night: a number that
     *  climbs and never falls means the grace window is leaking slots. */
    get holdingCount() {
      let total = 0
      for (const room of rooms.values()) {
        for (const player of room.players.values()) if (player.offline) total++
      }
      return total
    },

    /**
     * Mints a fresh resume key for a player and invalidates the previous one.
     * Rotating on every welcome is what makes a captured key worthless the
     * moment it is used: the thief and the owner cannot both resume, and the
     * owner holds the only key that still works.
     */
    rotateResumeKey(room, player) {
      if (player.resumeKey !== null) resume.delete(player.resumeKey)
      const key = randomUUID()
      player.resumeKey = key
      resume.set(key, { room, playerId: player.id })
      return key
    },

    /**
     * Looks up a resume key. Returns {room, player} only when the record is
     * still there AND still holds this exact key — a stale entry left behind by
     * a retired room or a rotated key resolves to null, which the caller turns
     * into an ordinary fresh join.
     */
    claimResume(key) {
      const entry = resume.get(key)
      if (entry === undefined) return null
      if (!rooms.has(entry.room.id) || rooms.get(entry.room.id) !== entry.room) {
        resume.delete(key)
        return null
      }
      const player = entry.room.players.get(entry.playerId)
      if (player === undefined || player.resumeKey !== key) {
        resume.delete(key)
        return null
      }
      return { room: entry.room, player }
    },

    /** Forgets a player's key without touching the record. Used when a session
     *  ends for good, so the key cannot outlive the player it belonged to. */
    dropResumeKey(player) {
      if (player.resumeKey !== null) {
        resume.delete(player.resumeKey)
        player.resumeKey = null
      }
    },

    /**
     * Picks the room a new socket should land in.
     * - `requestedId` (from `?room=`) wins when it exists and has space, and is
     *   created when it does not exist at all — that is how a shared link puts
     *   friends together.
     * - Otherwise the *fullest* room with space wins. Packing rooms beats
     *   spreading people thin; an empty world on New Year's Eve is the failure
     *   case we are trying to avoid.
     * Returns null when everything is full.
     */
    acquireRoom(requestedId) {
      if (requestedId) {
        const existing = rooms.get(requestedId)
        if (existing) return existing.players.size < ROOM_CAPACITY ? existing : null
        if (rooms.size >= MAX_ROOMS) return null
        return createRoom(requestedId)
      }

      let best = null
      for (const room of rooms.values()) {
        if (room.players.size >= ROOM_CAPACITY) continue
        if (best === null || room.players.size > best.players.size) best = room
      }
      if (best) return best

      if (rooms.size >= MAX_ROOMS) return null
      let id
      do {
        id = `kochi-${++autoRoomCounter}`
      } while (rooms.has(id))
      return createRoom(id)
    },

    /**
     * Rooms are disposable; drop them when the last record goes.
     *
     * "Record", not "connected player": a room holding nothing but a
     * reconnecting phone has to stay, or the resume key would resolve to a room
     * that no longer exists and the player would come back as a stranger. The
     * tick purges expired holds, and the room retires on the pass after that.
     */
    retireIfEmpty(room) {
      if (room.players.size > 0) return
      rooms.delete(room.id)
    },
  }
}

/** Players with a live socket. The room's `players` map also holds records
 *  being kept warm for a reconnect, and those are nobody's business. */
function liveCount(room) {
  let total = 0
  for (const player of room.players.values()) if (!player.offline) total++
  return total
}

export { liveCount }

/**
 * @typedef {{
 *   id: string,
 *   players: Map<string, Player>,
 *   nextFallbackId: number,
 *   nextPhase: number,
 *   createdAt: number,
 * }} Room
 *
 * @typedef {{
 *   id: string,
 *   name: string,
 *   appearance: number[],
 *   person: string | null,
 *   x: number,
 *   z: number,
 *   yaw: number,
 *   state: number,
 *   lastMoveAt: number,
 *   lastKeepaliveAt: number,
 *   phase: number,
 *   version: number,
 *   lastVersionAt: number,
 *   sent: Map<string, number>,
 *   offline: boolean,
 *   offlineSince: number,
 *   resumeKey: string | null,
 *   send: (text: string) => void,
 *   closeSocket: ((code: number, reason: string) => void) | null,
 * }} Player
 */

/**
 * Adds a player and tells the room about it.
 * Returns the new player, or null when the room filled up in the meantime.
 */
export function joinRoom(room, { name, appearance, person = null, x, z, yaw, send, closeSocket }) {
  // Counts held slots too: a record waiting for its phone to wake up owns its
  // place in the room until the grace window expires.
  if (room.players.size >= ROOM_CAPACITY) return null

  /** @type {Player} */
  const player = {
    id: makePlayerId(room),
    name,
    appearance,
    // The real person this player chose to be, already checked against
    // PERSON_IDS by the caller, or null. Relayed in the record, never read.
    person,
    x,
    z,
    yaw,
    state: STATE.IDLE,
    // Which tick of each distance tier this player is broadcast on. Spreading
    // players across the cycle keeps every tick about the same size instead of
    // piling the whole mid tier onto every third one.
    // 24 is lcm(MID_DIVISOR, FAR_DIVISOR), so one counter spreads players evenly
    // across BOTH tier cycles at once.
    phase: room.nextPhase++ % 24,
    // Advances only when this player's quantised row changes (or on the refresh
    // timer). Receivers remember the version they last had, and an unchanged
    // row is never resent.
    version: 1,
    lastVersionAt: Date.now(),
    // What THIS player was last told about everyone else: id -> their version.
    sent: new Map(),
    // Counts as fresh on arrival so they show up immediately, before their
    // first move frame lands.
    lastMoveAt: Date.now(),
    lastKeepaliveAt: 0,
    offline: false,
    offlineSince: 0,
    resumeKey: null,
    send,
    closeSocket: closeSocket ?? null,
  }
  room.players.set(player.id, player)
  announceJoin(room, player)
  return player
}

/** Tells everyone else in the room that a player is now visible. */
function announceJoin(room, player) {
  const joinFrame = encodeJoin(playerRecord(player))
  for (const other of room.players.values()) {
    if (other.id !== player.id && !other.offline) other.send(joinFrame)
  }
}

function announceLeave(room, playerId) {
  const frame = encodeLeave(playerId)
  for (const other of room.players.values()) {
    if (other.id !== playerId && !other.offline) other.send(frame)
  }
}

/**
 * Hands an existing player record to a new socket.
 *
 * Two cases, and the difference is the whole point of the resume key:
 *
 * - The record was already offline (the socket closed and we held the slot).
 *   Everyone else has seen a leave, so they get a join and the player walks
 *   back in with the same id, name, avatar and position.
 *
 * - The record is still "online" because the server has not yet noticed the old
 *   socket died. This is the ORDINARY mobile case: the radio handed over, the
 *   phone opened a new socket, and the old one will not be declared dead for up
 *   to two heartbeats. Here the old socket is closed and the record simply
 *   changes hands — no leave, no join, nothing visible to anyone. Without this
 *   path there would be two bodies for one person for the better part of a
 *   minute, which is exactly the duplication we are paid to avoid.
 *
 * `x`/`z` come from the reconnecting client, which knows where it walked to
 * while the link was down better than this record does.
 */
export function resumeInto(
  room,
  player,
  { name, appearance, person = null, x, z, send, closeSocket },
  now,
) {
  const wasOffline = player.offline

  // Close the superseded socket BEFORE rebinding, so its close handler (which
  // reads `player.send`) cannot detach the record we are in the middle of
  // handing over. The handler guards on identity as well, but ordering it
  // correctly means that guard is a belt and not the braces.
  const previousClose = player.closeSocket
  player.send = send
  player.closeSocket = closeSocket ?? null
  if (!wasOffline && previousClose !== null) {
    try {
      previousClose(4001, 'superseded')
    } catch {
      /* already gone */
    }
  }

  player.name = name
  player.appearance = appearance
  player.person = person
  player.x = x
  player.z = z
  player.offline = false
  player.offlineSince = 0
  player.lastMoveAt = now
  player.lastKeepaliveAt = 0
  // The reconnecting client dropped its whole roster when it saw the welcome,
  // so everything it used to know is gone and every row has to be sent again.
  player.sent.clear()
  // And make sure this player is re-sent to everyone else promptly, rather than
  // waiting on their refresh timer.
  player.version++
  player.lastVersionAt = now

  if (wasOffline) announceJoin(room, player)
  return player
}

/**
 * The socket went away but the player might come back.
 *
 * The record stays in the room — holding its slot — flagged offline, which
 * takes it out of snapshots, out of the roster and out of every player count.
 * Everyone else sees a plain leave, so no frozen statue is left standing on the
 * promenade while the phone is asleep.
 */
export function detachPlayer(room, player, now) {
  if (player.offline) return
  player.offline = true
  player.offlineSince = now
  player.closeSocket = null
  // A held record must never be sent to: the socket is gone, and in the
  // takeover case `send` now belongs to somebody else's connection.
  player.send = noop
  announceLeave(room, player.id)
}

function noop() {}

/** Ends a session for good: the record goes and the key with it. Used when the
 *  player is not coming back (grace expired) or must not (room shutting down). */
export function leaveRoom(room, playerId) {
  const player = room.players.get(playerId)
  if (player === undefined) return
  room.players.delete(playerId)
  forgetEverywhere(room, playerId)
  if (!player.offline) announceLeave(room, playerId)
}

/**
 * Drops a departed id from every receiver's sent-version map.
 *
 * Without this the maps only grow: a room that sees three hundred people over
 * an evening would leave each of the fifty present holding three hundred dead
 * entries. O(players) on a departure, which happens once per person, against
 * unbounded growth over five hours.
 */
function forgetEverywhere(room, playerId) {
  for (const other of room.players.values()) other.sent.delete(playerId)
}

/**
 * Drops held records whose grace window has passed. Returns the ids dropped so
 * the caller can forget their resume keys — leaving a key pointing at a deleted
 * record would be a slow leak over a whole evening.
 */
export function purgeExpiredHolds(room, now) {
  /** @type {Player[]} */
  let expired = EMPTY
  for (const player of room.players.values()) {
    if (!player.offline) continue
    if (now - player.offlineSince < RESUME_GRACE_MS) continue
    if (expired === EMPTY) expired = []
    expired.push(player)
  }
  for (const player of expired) {
    room.players.delete(player.id)
    forgetEverywhere(room, player.id)
  }
  return expired
}

/** Shared empty array so the common case (nothing expired) allocates nothing;
 *  it is never written to, only compared against. */
const EMPTY = Object.freeze([])

/** Every connected player in the room, as welcome-shaped records. */
export function roomRecords(room) {
  const records = []
  for (const player of room.players.values()) {
    if (player.offline) continue
    records.push(playerRecord(player))
  }
  return records
}

/**
 * Point-to-point delivery inside one room. Used by the voice relay, which must
 * never broadcast: a voice frame addressed to someone in another room, or to an
 * id that has already left, is dropped rather than fanned out.
 *
 * Returns true when the frame was handed to a live socket.
 */
export function sendToPlayer(room, playerId, text) {
  const target = room.players.get(playerId)
  // A record held for a reconnect has no socket. Voice signalling addressed to
  // it is dropped rather than queued: by the time the phone comes back the
  // negotiation it belonged to is long dead anyway.
  if (target === undefined || target.offline) return false
  target.send(text)
  return true
}

export function applyMove(player, move, now) {
  /*
   * Compare at WIRE precision, not at full float precision. A player standing
   * still still sends ten frames a second and the floats will wobble in the
   * last bits; what matters is whether the decimetres anyone would actually be
   * sent have changed. Rounding here is what turns a motionless crowd into no
   * traffic at all.
   */
  const changed =
    quantPos(move.x) !== quantPos(player.x) ||
    quantPos(move.z) !== quantPos(player.z) ||
    move.yaw !== player.yaw ||
    move.state !== player.state

  player.x = move.x
  player.z = move.z
  player.yaw = move.yaw
  player.state = move.state
  player.lastMoveAt = now
  if (changed) {
    player.version++
    player.lastVersionAt = now
  }
}

/**
 * Advances the version of anyone who has not changed in a while, so every
 * receiver hears about them again before pruning them as stale. One pass per
 * room per tick — fifty comparisons, not fifty by fifty.
 */
export function refreshStaleVersions(room, now) {
  for (const player of room.players.values()) {
    if (player.offline) continue
    if (now - player.lastVersionAt < FORCED_REFRESH_MS) continue
    player.version++
    player.lastVersionAt = now
  }
}

/**
 * Snapshot rows for one receiver: everyone within INTEREST_RADIUS, excluding
 * the receiver itself (the client already knows where it is — echoing it back
 * would only fight the local prediction) and excluding stale clients.
 *
 * Reuses no allocation beyond the rows themselves; at 50 players a tick this is
 * 2500 cheap distance checks per second, which is nothing.
 */
export function buildSnapshotFor(room, receiver, now, tickIndex = 0) {
  const rows = []
  for (const player of room.players.values()) {
    if (player.id === receiver.id) continue
    if (player.offline) continue
    if (now - player.lastMoveAt > ZOMBIE_MS) continue

    const dx = player.x - receiver.x
    const dz = player.z - receiver.z
    const distanceSq = dx * dx + dz * dz
    if (distanceSq > INTEREST_RADIUS_SQ) continue

    /*
     * Rate by distance. See the tier comment in protocol.mjs: a packed room
     * costs 9.6 KB/s per client without this, and a player 60 m away moves
     * 14 cm between ticks, which nobody can see.
     *
     * The phase offset is what keeps this cheap. Without it every mid-tier
     * player would land on the same tick and the broadcast would alternate
     * between a tiny frame and a full one, spiking the work in the loop and the
     * bytes on the wire every third tick. `phase` spreads them evenly instead,
     * so each tick carries about the same amount — and it is derived from the
     * id, so a player's slot is stable rather than jittering between ticks.
     */
    if (distanceSq > NEAR_RADIUS_SQ) {
      const divisor = distanceSq > MID_RADIUS_SQ ? FAR_DIVISOR : MID_DIVISOR
      if ((tickIndex + player.phase) % divisor !== 0) continue
    }

    // Already told them this exact row. Safe to skip because the transport is
    // TCP: not sending it and them already having it are the same statement.
    if (receiver.sent.get(player.id) === player.version) continue
    receiver.sent.set(player.id, player.version)

    rows.push([player.id, quantPos(player.x), quantPos(player.z), player.yaw, player.state])
  }
  return rows
}

/**
 * One broadcast tick for a room. Each receiver gets its own filtered snapshot,
 * so the frames differ per socket — that is the cost of interest management and
 * it is worth it.
 *
 * A receiver with nobody nearby gets a keepalive instead of an empty snapshot,
 * which doubles as the client's "the link is alive" signal.
 */
export function tickRoom(room, now, tickIndex = 0) {
  const count = liveCount(room)
  for (const receiver of room.players.values()) {
    if (receiver.offline) continue
    const rows = buildSnapshotFor(room, receiver, now, tickIndex)
    if (rows.length > 0) {
      receiver.send(encodeSnapshot(now, rows))
    } else if (now - receiver.lastKeepaliveAt >= KEEPALIVE_INTERVAL_MS) {
      receiver.lastKeepaliveAt = now
      receiver.send(encodeKeepalive(now, count))
    }
  }
}
