/**
 * Who your friends are this visit, where they were last heard of, and whether
 * someone has asked to meet.
 *
 * One mutable module-level object, like `localPose` and `socialBus`: the render
 * loop reads it every frame without React, and the panel re-renders only on
 * real changes through `subscribe` / `version` (useSyncExternalStore).
 *
 * Friend ids are room player ids, which only mean something inside one session.
 * So the list is tied to the session it was given in (`selfId`): a fresh
 * session (a new id) starts with nobody, a resumed one gets its list again from
 * the server.
 */

import { FRIEND_VOICE_REACH, clearVoiceReach, setVoiceReach } from '../../voice/voiceReach'
import type { FriendFrame, MeetSpot } from './protocol'

export type Friend = {
  id: string
  name: string
  /** Last known position, world metres. NaN until one arrives. */
  x: number
  z: number
  /** performance.now() of that position; 0 when never. */
  seenAt: number
  /** Written by the render loop: true while the room's interpolated track has
   *  them (smooth position, within the interest radius). */
  tracked: boolean
  /** Metres, from their appearance once tracked. Places the marker. */
  height: number
  /** The pointer's text and the rounded distance it was built for, so the
   *  render loop builds a new string only when the number shown changes. */
  label: string
  labelMetres: number
}

export type InviteOutcome = 'none' | 'pending' | 'joined' | 'full' | 'gone' | 'busy'

export type MeetRequest = {
  /** Who asked: a friend's id, or our own when we asked. */
  from: string
  name: string
  spot: MeetSpot
  self: boolean
  /** For our own request: how many friends it reached, once the server says. */
  delivered: number | null
  at: number
}

/** A meeting pointer stays up this long unless dismissed or reached. */
export const MEET_POINTER_MS = 3 * 60 * 1000
/** A server position older than this is not worth an arrow. */
export const FRIEND_POSITION_STALE_MS = 6000

type Listener = () => void

class FriendStore {
  /** The session the list belongs to. */
  selfId: string | null = null
  readonly friends = new Map<string, Friend>()
  /** The same friends as an array, rebuilt on change only, for the render loop. */
  list: Friend[] = []
  /** Our own invite code for this room, once the server has given one. */
  code: string | null = null
  /** The code in the link we arrived by, and how that went. */
  arrivedBy: string | null = null
  outcome: InviteOutcome = 'none'
  /** Set when we arrived by a link and the server put us with our friends. */
  joinedFriends = false
  meet: MeetRequest | null = null
  /** Bumped on every change a component might render. */
  version = 0

  readonly #listeners = new Set<Listener>()
  readonly #codeWaiters = new Set<(code: string | null) => void>()

  subscribe = (listener: Listener): (() => void) => {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  getVersion = (): number => this.version

  changed(): void {
    this.version++
    for (const listener of this.#listeners) listener()
  }

  #rebuild(): void {
    this.list = [...this.friends.values()]
    clearVoiceReach()
    for (const friend of this.list) setVoiceReach(friend.id, FRIEND_VOICE_REACH)
  }

  /**
   * The room told us who we are. A different id from the one the list was
   * built in is a new session: the old ids may now belong to strangers.
   */
  syncSelf(selfId: string | null): void {
    if (selfId === null || selfId === this.selfId) return
    const hadState = this.selfId !== null
    this.selfId = selfId
    if (hadState) this.#resetSession()
  }

  #resetSession(): void {
    this.friends.clear()
    this.#rebuild()
    this.code = null
    if (this.meet !== null && !this.meet.self) this.meet = null
    this.changed()
  }

  /** Leaving the world: forget everything about this visit's room. */
  reset(): void {
    this.selfId = null
    this.friends.clear()
    this.#rebuild()
    this.code = null
    this.meet = null
    this.joinedFriends = false
    for (const waiter of this.#codeWaiters) waiter(null)
    this.#codeWaiters.clear()
    this.changed()
  }

  /** Resolves with our invite code when it arrives, or null after `timeoutMs`. */
  waitForCode(timeoutMs: number): Promise<string | null> {
    if (this.code !== null) return Promise.resolve(this.code)
    return new Promise((resolve) => {
      const done = (code: string | null) => {
        clearTimeout(timer)
        this.#codeWaiters.delete(done)
        resolve(code)
      }
      const timer = setTimeout(() => done(null), timeoutMs)
      this.#codeWaiters.add(done)
    })
  }

  nameOf(id: string): string {
    return this.friends.get(id)?.name ?? ''
  }

  /** Applies one decoded frame. `now` is performance.now(). */
  apply(frame: FriendFrame, now: number): void {
    switch (frame.kind) {
      case 'code': {
        this.code = frame.code
        for (const waiter of [...this.#codeWaiters]) waiter(frame.code)
        this.changed()
        return
      }
      case 'added': {
        if (frame.selfId !== this.selfId) {
          // The list belongs to a session we have not been told about yet
          // (the frame can beat React's render of the welcome): adopt it.
          if (this.selfId !== null) {
            this.friends.clear()
            this.code = null
          }
          this.selfId = frame.selfId
        }
        if (frame.replace) this.friends.clear()
        for (const { id, name } of frame.friends) {
          const existing = this.friends.get(id)
          if (existing !== undefined) {
            existing.name = name
            existing.labelMetres = -1
          }
          else {
            this.friends.set(id, {
              id,
              name,
              x: NaN,
              z: NaN,
              seenAt: 0,
              tracked: false,
              height: 1.7,
              label: '',
              labelMetres: -1,
            })
          }
        }
        if (frame.joined) {
          this.outcome = 'joined'
          this.joinedFriends = true
        }
        this.#rebuild()
        this.changed()
        return
      }
      case 'gone': {
        if (!this.friends.delete(frame.id)) return
        if (this.meet !== null && this.meet.from === frame.id) this.meet = null
        this.#rebuild()
        this.changed()
        return
      }
      case 'positions': {
        // Hot-ish (1 Hz) and never rendered by React: no change notification.
        for (const row of frame.rows) {
          const friend = this.friends.get(row.id)
          if (friend === undefined) continue
          friend.x = row.x
          friend.z = row.z
          friend.seenAt = now
        }
        return
      }
      case 'meet': {
        if (frame.from === this.selfId) {
          // The server's answer to our own request: how many it reached.
          if (this.meet !== null && this.meet.self) {
            this.meet.delivered = frame.delivered ?? 0
            this.changed()
          }
          return
        }
        const friend = this.friends.get(frame.from)
        // Only friends may point us somewhere. The server already enforces
        // this; checking again costs nothing.
        if (friend === undefined) return
        this.meet = {
          from: frame.from,
          name: friend.name,
          spot: frame.spot,
          self: false,
          delivered: null,
          at: now,
        }
        this.changed()
        return
      }
      case 'error': {
        this.outcome = frame.code
        this.changed()
        return
      }
    }
  }

  /** We asked our friends to meet. */
  askedToMeet(spot: MeetSpot, now: number): void {
    this.meet = {
      from: this.selfId ?? '',
      name: '',
      spot,
      self: true,
      delivered: null,
      at: now,
    }
    this.changed()
  }

  dismissMeet(): void {
    if (this.meet === null) return
    this.meet = null
    this.changed()
  }
}

export const friendStore = new FriendStore()

/** Exposed for tests: a store of their own, so one test cannot leak into another. */
export function createFriendStore(): FriendStore {
  return new FriendStore()
}

export type { FriendStore }
