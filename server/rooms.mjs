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

import {
  INTEREST_RADIUS,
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
  let autoRoomCounter = 0

  function createRoom(id) {
    /** @type {Room} */
    const room = {
      id,
      players: new Map(),
      nextFallbackId: 1,
      createdAt: Date.now(),
    }
    rooms.set(id, room)
    return room
  }

  return {
    rooms,

    /** Rooms currently holding at least one player. */
    get roomCount() {
      return rooms.size
    },

    get playerCount() {
      let total = 0
      for (const room of rooms.values()) total += room.players.size
      return total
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

    /** Rooms are disposable; drop them when the last player leaves. */
    retireIfEmpty(room) {
      if (room.players.size === 0) rooms.delete(room.id)
    },
  }
}

/**
 * @typedef {{
 *   id: string,
 *   players: Map<string, Player>,
 *   nextFallbackId: number,
 *   createdAt: number,
 * }} Room
 *
 * @typedef {{
 *   id: string,
 *   name: string,
 *   appearance: number[],
 *   x: number,
 *   z: number,
 *   yaw: number,
 *   state: number,
 *   lastMoveAt: number,
 *   lastKeepaliveAt: number,
 *   send: (text: string) => void,
 * }} Player
 */

/**
 * Adds a player and tells the room about it.
 * Returns the new player, or null when the room filled up in the meantime.
 */
export function joinRoom(room, { name, appearance, x, z, yaw, send }) {
  if (room.players.size >= ROOM_CAPACITY) return null

  /** @type {Player} */
  const player = {
    id: makePlayerId(room),
    name,
    appearance,
    x,
    z,
    yaw,
    state: STATE.IDLE,
    // Counts as fresh on arrival so they show up immediately, before their
    // first move frame lands.
    lastMoveAt: Date.now(),
    lastKeepaliveAt: 0,
    send,
  }
  room.players.set(player.id, player)

  const record = playerRecord(player)
  const joinFrame = encodeJoin(record)
  for (const other of room.players.values()) {
    if (other.id !== player.id) other.send(joinFrame)
  }

  return player
}

export function leaveRoom(room, playerId) {
  if (!room.players.delete(playerId)) return
  const frame = encodeLeave(playerId)
  for (const other of room.players.values()) other.send(frame)
}

/** Every player in the room, as welcome-shaped records. */
export function roomRecords(room) {
  const records = []
  for (const player of room.players.values()) records.push(playerRecord(player))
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
  if (target === undefined) return false
  target.send(text)
  return true
}

export function applyMove(player, move, now) {
  player.x = move.x
  player.z = move.z
  player.yaw = move.yaw
  player.state = move.state
  player.lastMoveAt = now
}

/**
 * Snapshot rows for one receiver: everyone within INTEREST_RADIUS, excluding
 * the receiver itself (the client already knows where it is — echoing it back
 * would only fight the local prediction) and excluding stale clients.
 *
 * Reuses no allocation beyond the rows themselves; at 50 players a tick this is
 * 2500 cheap distance checks per second, which is nothing.
 */
export function buildSnapshotFor(room, receiver, now) {
  const rows = []
  for (const player of room.players.values()) {
    if (player.id === receiver.id) continue
    if (now - player.lastMoveAt > ZOMBIE_MS) continue
    const dx = player.x - receiver.x
    const dz = player.z - receiver.z
    if (dx * dx + dz * dz > INTEREST_RADIUS_SQ) continue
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
export function tickRoom(room, now) {
  const count = room.players.size
  for (const receiver of room.players.values()) {
    const rows = buildSnapshotFor(room, receiver, now)
    if (rows.length > 0) {
      receiver.send(encodeSnapshot(now, rows))
    } else if (now - receiver.lastKeepaliveAt >= KEEPALIVE_INTERVAL_MS) {
      receiver.lastKeepaliveAt = now
      receiver.send(encodeKeepalive(now, count))
    }
  }
}
