/**
 * Food in hand, over the room socket.
 *
 * A thin bridge so the room hook (src/net/useRoom.ts) needs three lines: it
 * hands every decoded message to `foodFromRoom` and calls `foodRoomGone` when
 * the socket goes. Everything else — what the visitor holds going out, what
 * everyone else holds coming in — is kept here, outside React, because the 3D
 * layer reads it every frame and the menu writes it on a click.
 *
 * Works with no server at all: `publishHeld` just remembers, and is sent the
 * moment a socket is welcomed.
 */

import { encodeFood, type FoodId, type ServerMessage } from '../../net/protocol'

/** WebSocket's OPEN, without touching the global (absent in a unit test). */
const OPEN = 1
/**
 * Somebody else's item is forgotten this long after they took it, in case the
 * "finished" frame is lost. A little over the two minutes anything is held.
 */
export const REMOTE_FOOD_MS = 125_000
/** Same item, start this close to the known one: the same item, resent. */
const SAME_START_MS = 2_000

type Sender = { readonly readyState: number; send(text: string): void }

type Remote = { item: FoodId; since: number }

let socket: Sender | null = null
let selfId: string | null = null
let local: FoodId | null = null
/** When the visitor took `local`, on the performance clock. */
let localSince = 0
const remote = new Map<string, Remote>()
let version = 0

function clock(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

function send(): void {
  if (socket === null || socket.readyState !== OPEN) return
  try {
    socket.send(encodeFood(local, local === null ? 0 : clock() - localSince))
  } catch {
    // Closing socket; the next welcome sends it again.
  }
}

/** `age`: how long ago they took it, ms, as the server said. */
function setRemote(id: string, item: FoodId | null | undefined, age = 0): void {
  if (id === selfId) return
  if (item === null || item === undefined) {
    if (remote.delete(id)) version++
    return
  }
  const since = clock() - Math.max(0, age)
  const known = remote.get(id)
  if (known !== undefined && known.item === item && Math.abs(known.since - since) < SAME_START_MS) return
  remote.set(id, { item, since })
  version++
}

/** Hand every decoded room message here. `live` is the socket it came on. */
export function foodFromRoom(message: ServerMessage, live: Sender | null): void {
  switch (message.kind) {
    case 'welcome': {
      socket = live
      selfId = message.selfId
      remote.clear()
      version++
      for (const player of message.players) setRemote(player.id, player.food, player.foodAge)
      // A fresh record holds nothing; a resumed one may hold something stale.
      // Either way, say what is really in hand.
      if (local !== null || message.resumed) send()
      return
    }
    case 'join':
      setRemote(message.player.id, message.player.food, message.player.foodAge)
      return
    case 'leave':
      setRemote(message.id, null)
      return
    case 'food':
      setRemote(message.id, message.item, message.age)
      return
    default:
      return
  }
}

/** The socket closed or the room hook unmounted. */
export function foodRoomGone(): void {
  socket = null
  selfId = null
  if (remote.size > 0) {
    remote.clear()
    version++
  }
}

/**
 * The visitor now holds `item`, or nothing, taken at `since` (performance
 * clock, ms). Sent if there is a room, with its age, so everyone else shrinks
 * it in step and a late joiner sees it part eaten.
 */
export function publishHeld(item: FoodId | null, since = clock()): void {
  if (item === local && (item === null || since === localSince)) return
  local = item
  localSince = since
  send()
}

/** What another player holds, or null. Expired entries read as nothing. */
export function remoteFood(id: string, now = clock()): FoodId | null {
  const entry = remote.get(id)
  if (entry === undefined) return null
  if (now - entry.since > REMOTE_FOOD_MS) {
    remote.delete(id)
    version++
    return null
  }
  return entry.item
}

/** When we learned `id` was holding what they hold, ms (performance clock). */
export function remoteFoodSince(id: string): number {
  return remote.get(id)?.since ?? 0
}

/** Bumped on every change to who holds what, so readers can skip a resync. */
export function remoteFoodVersion(): number {
  return version
}

/** Calls `visit` for every other player holding something. */
export function forEachRemoteFood(visit: (item: FoodId, id: string) => void): void {
  for (const [id, entry] of remote) visit(entry.item, id)
}

/** Forget items held past REMOTE_FOOD_MS (a lost "finished"). Call now and then. */
export function expireRemoteFood(now = clock()): void {
  for (const [id, entry] of remote) {
    if (now - entry.since > REMOTE_FOOD_MS) {
      remote.delete(id)
      version++
    }
  }
}

/** For tests. */
export function resetFoodNet(): void {
  socket = null
  selfId = null
  local = null
  localSince = 0
  remote.clear()
  version = 0
}
