/**
 * The activities' link to the room socket.
 *
 * `useRoom` owns the socket. It hands this module two things and nothing else:
 * a way to read the current socket (`bindActivitySocket`) and every inbound
 * frame before its own decoder sees it (`routeActivityFrame`). Everything about
 * activity messages lives here and in protocol.ts, so the room hook stays
 * ignorant of stars and slips.
 */

import {
  ACTIVITY_FRAME_PREFIX,
  decodeActivityMessage,
} from './protocol'
import { applyHung, applyList, applySlipped, notify } from './store'

let readSocket: () => WebSocket | null = () => null
/** The socket that delivered the room's list. Until it has, the server has not
 *  welcomed us and anything we send would be dropped. */
let listedOn: WebSocket | null = null

/** Called by useRoom. Returns an unbind for its effect cleanup. */
export function bindActivitySocket(getter: () => WebSocket | null): () => void {
  readSocket = getter
  return () => {
    if (readSocket === getter) readSocket = () => null
    listedOn = null
  }
}

/**
 * Takes an inbound frame if it is an activity message. Returns true when it was
 * (the caller then skips its own decoding), false for everything else. Cheap
 * for every other frame: a prefix compare.
 */
export function routeActivityFrame(data: unknown): boolean {
  if (typeof data !== 'string' || !data.startsWith(ACTIVITY_FRAME_PREFIX)) return false
  const message = decodeActivityMessage(data)
  if (message === null) return true
  switch (message.kind) {
    case 'list':
      listedOn = readSocket()
      applyList(message.stars, message.slips)
      break
    case 'hung':
      applyHung(message.star, message.dropped, message.yours)
      break
    case 'slipped':
      applySlipped(message.at, message.yours)
      break
    case 'note':
      if (message.code === 'rate') notify('One moment — try again in a few seconds.')
      else if (message.code === 'empty') notify('Write something first.')
      // 'filtered' is told by the star itself; see applyHung.
      break
  }
  return true
}

/** True when the room server is there and has welcomed us. */
export function activitiesOnline(): boolean {
  const socket = readSocket()
  return socket !== null && socket === listedOn && socket.readyState === 1
}

/** Sends a frame; false when there is no live, welcomed socket. */
export function sendActivity(frame: string): boolean {
  if (!activitiesOnline()) return false
  try {
    readSocket()?.send(frame)
    return true
  } catch {
    return false
  }
}
