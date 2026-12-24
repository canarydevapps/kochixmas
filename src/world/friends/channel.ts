/**
 * The friends feature's door onto the room socket.
 *
 * useRoom owns the socket and knows nothing about friends. It makes exactly
 * four calls here: it binds each new socket, appends `inviteQuery()` to the
 * address it connects to, hands over any frame its own decoder does not
 * recognise, and reports server error codes. Everything else — the frames,
 * the state, the UI — lives in src/world/friends and src/components/friends.
 */

import {
  INVITE_PARAM,
  decodeFriendFrame,
  encodeInviteRequest,
  encodeMeetRequest,
  sanitizeInviteCode,
  type MeetSpot,
} from './protocol'
import { friendStore } from './store'

/** What we need of a WebSocket. Structural, so tests can pass a fake. */
export type FriendSocket = { readyState: number; send: (text: string) => void }

const OPEN = 1

let socket: FriendSocket | null = null
let arrivalRead = false

/** The invite code in the address bar, read once. */
function arrivalCode(): string | null {
  if (!arrivalRead) {
    arrivalRead = true
    if (typeof window !== 'undefined') {
      try {
        const code = sanitizeInviteCode(new URLSearchParams(window.location.search).get(INVITE_PARAM))
        friendStore.arrivedBy = code
      } catch {
        friendStore.arrivedBy = null
      }
    }
  }
  return friendStore.arrivedBy
}

function sendText(text: string): boolean {
  const live = socket
  if (live === null || live.readyState !== OPEN) return false
  try {
    live.send(text)
    return true
  } catch {
    return false
  }
}

export const friendChannel = {
  /** useRoom: a new socket has opened. */
  bind(next: FriendSocket): void {
    socket = next
  },

  /** Whether a request would reach the server right now. */
  connected(): boolean {
    return socket !== null && socket.readyState === OPEN
  },

  /**
   * useRoom: the query to append when connecting. Carries the invite code we
   * arrived with until it has been refused — after a 'full' or an unusable
   * code the next attempt joins like anyone else, rather than knocking on a
   * full room forever.
   */
  inviteQuery(hasQuery: boolean): string {
    const code = arrivalCode()
    if (code === null) return ''
    const outcome = friendStore.outcome
    if (outcome === 'full' || outcome === 'gone' || outcome === 'busy') return ''
    if (outcome === 'none') friendStore.outcome = 'pending'
    return `${hasQuery ? '&' : '?'}${INVITE_PARAM}=${code}`
  },

  /** useRoom: a frame its own decoder did not know. True if it was ours. */
  receive(data: unknown): boolean {
    if (typeof data !== 'string') return false
    const frame = decodeFriendFrame(data)
    if (frame === null) return false
    friendStore.apply(frame, performance.now())
    return true
  },

  /** useRoom: the server sent an error code. A 'full' while our invite is being
   *  tried means our friend's room has no space. */
  noteRoomError(code: string): void {
    if (code === 'full' && friendStore.outcome === 'pending') {
      friendStore.outcome = 'full'
      friendStore.changed()
    }
  },

  /** Ask the server for our invite code. False when there is no connection. */
  requestInviteCode(): boolean {
    if (friendStore.code !== null) return true
    return sendText(encodeInviteRequest())
  },

  /** Ask our friends to meet at a spot. False when there is no connection. */
  sendMeet(spot: MeetSpot): boolean {
    if (!sendText(encodeMeetRequest(spot))) return false
    friendStore.askedToMeet(spot, performance.now())
    return true
  },
}

/** Tests only: forget the bound socket and the address-bar read. */
export function resetFriendChannelForTests(): void {
  socket = null
  arrivalRead = false
}
