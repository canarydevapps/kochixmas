/**
 * Friends: invite links, friend marks, the far-friend compass and "meet at the
 * rain tree".
 *
 * KEEP IN LOCKSTEP with src/world/friends/protocol.ts (tags, alphabet, code
 * length, meeting spots). tests/unit/friends.contract.test.ts compares them.
 *
 * WHAT AN INVITE IS. A player asks for an invite code ('fi'); the server mints
 * an opaque random code (no name, no id, no room name — nothing personal) and
 * remembers which ROOM and which PARTY it belongs to. The link is
 * `?join=<code>`. Whoever opens it is put in that room and becomes a friend of
 * everyone in the party (the inviter and anyone else who came by the same
 * link), and they of them, for this visit only. Nothing is stored past the
 * room's life: when the room empties, its codes die with it.
 *
 * Tags are two letters and kept OUT of MSG on purpose, so this feature can
 * change without touching the shared message table.
 *
 *   -> fi  {t:'fi'}                          ask for my invite code
 *   <- fc  {t:'fc', c:code}                  your invite code
 *   <- fa  {t:'fa', s:selfId, p:[[id,name],...], r:0|1, j:0|1}
 *                                            friends added (r=1: this is the
 *                                            whole list; j=1: you came in by
 *                                            an invite)
 *   <- fx  {t:'fx', i:id}                    that friend has left for good
 *   <- fp  {t:'fp', p:[[id,xDm,zDm],...]}    1 Hz: where your friends are,
 *                                            whatever the interest radius
 *   -> fm  {t:'fm', k:spot}                  ask my friends to meet at a spot
 *   <- fm  {t:'fm', i:fromId, k:spot, n?}    a friend asks you to meet there;
 *                                            to the sender, `n` is how many
 *                                            friends it reached
 *   <- fe  {t:'fe', c:'gone'|'busy'}         the invite in your link could not
 *                                            be used ('gone' covers unknown,
 *                                            expired and closed alike, so a
 *                                            guess learns nothing)
 */

import { randomInt } from 'node:crypto'

import { ROOM_CAPACITY, quantPos } from './protocol.mjs'

export const FRIEND_MSG = {
  INVITE: 'fi',
  CODE: 'fc',
  ADDED: 'fa',
  GONE: 'fx',
  POSITIONS: 'fp',
  MEET: 'fm',
  ERROR: 'fe',
}

/** No 0/o, 1/l/i: a code read aloud or typed off a screenshot survives. */
export const INVITE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz'
/** 31^7 is about 27 billion: with the lookup limiter below, guessing a live
 *  code is not a thing anyone can do in one night. */
export const INVITE_CODE_LENGTH = 7
/** Where friends can be asked to meet. An index into a fixed list, never a
 *  position: the client draws the spot, the server only relays its name. */
export const MEET_SPOTS = ['tree']
/** One meeting request per player per this long. */
export const MEET_COOLDOWN_MS = 8000
/** A code outlives any one evening's need for it, and no longer. */
export const INVITE_TTL_MS = 12 * 60 * 60 * 1000
/** Ceiling on live codes, so a flood cannot grow the process. Oldest go first. */
export const MAX_INVITES = 5000
/** Positions of friends are relayed this often (Hz) by the caller's tick. */
export const FRIEND_POSITION_HZ = 1

/** Same as rooms.mjs: a player silent this long is not shown. */
const ZOMBIE_MS = 3000

const CODE_PATTERN = new RegExp(`^[${INVITE_ALPHABET}]{${INVITE_CODE_LENGTH}}$`)

/** The invite code off the wire or out of a URL: exactly our shape, or null. */
export function sanitizeInviteCode(value) {
  if (typeof value !== 'string' || value.length !== INVITE_CODE_LENGTH) return null
  return CODE_PATTERN.test(value) ? value : null
}

function mintCode(taken) {
  for (let attempt = 0; attempt < 16; attempt++) {
    let code = ''
    for (let i = 0; i < INVITE_CODE_LENGTH; i++) {
      code += INVITE_ALPHABET[randomInt(INVITE_ALPHABET.length)]
    }
    if (!taken.has(code)) return code
  }
  return null
}

// ---------------------------------------------------------------------------
// Encoders
// ---------------------------------------------------------------------------

export function encodeInviteCode(code) {
  return JSON.stringify({ t: FRIEND_MSG.CODE, c: code })
}

/** rows: [id, name][] */
export function encodeFriendsAdded(selfId, rows, replace, joined) {
  return JSON.stringify({
    t: FRIEND_MSG.ADDED,
    s: selfId,
    p: rows,
    r: replace ? 1 : 0,
    j: joined ? 1 : 0,
  })
}

export function encodeFriendGone(id) {
  return JSON.stringify({ t: FRIEND_MSG.GONE, i: id })
}

/** rows: [id, xDm, zDm][] */
export function encodeFriendPositions(rows) {
  return JSON.stringify({ t: FRIEND_MSG.POSITIONS, p: rows })
}

export function encodeMeet(fromId, spot, delivered) {
  return JSON.stringify(
    delivered === undefined
      ? { t: FRIEND_MSG.MEET, i: fromId, k: spot }
      : { t: FRIEND_MSG.MEET, i: fromId, k: spot, n: delivered },
  )
}

export function encodeFriendError(code) {
  return JSON.stringify({ t: FRIEND_MSG.ERROR, c: code })
}

// ---------------------------------------------------------------------------
// Lookup limiter
// ---------------------------------------------------------------------------

/**
 * Token bucket per address for invite LOOKUPS (joins by link), not for sockets.
 *
 * Generous for codes that work — a whole carrier NAT can be arriving by links
 * at midnight — and harsh for codes that do not: a miss costs FAIL_COST tokens,
 * so a script trying codes gets a handful of guesses a minute against a space
 * of 27 billion.
 */
export function createInviteLimiter({
  capacity = 30,
  refillPerSec = 0.5,
  failCost = 5,
  maxEntries = 20_000,
} = {}) {
  /** @type {Map<string, {tokens: number, at: number}>} */
  const buckets = new Map()

  function bucketFor(ip, now) {
    let bucket = buckets.get(ip)
    if (bucket === undefined) {
      if (buckets.size >= maxEntries) {
        // Forget the oldest address rather than grow without bound.
        const oldest = buckets.keys().next().value
        if (oldest !== undefined) buckets.delete(oldest)
      }
      bucket = { tokens: capacity, at: now }
      buckets.set(ip, bucket)
      return bucket
    }
    bucket.tokens = Math.min(capacity, bucket.tokens + ((now - bucket.at) / 1000) * refillPerSec)
    bucket.at = now
    return bucket
  }

  return {
    buckets,
    /** Spends one token. False when this address must wait. */
    take(ip, now) {
      const bucket = bucketFor(ip, now)
      if (bucket.tokens < 1) return false
      bucket.tokens -= 1
      return true
    },
    /** A lookup missed: charge the extra. */
    miss(ip, now) {
      const bucket = bucketFor(ip, now)
      bucket.tokens = Math.max(0, bucket.tokens - (failCost - 1))
    },
    /** Drops addresses whose bucket has refilled, so idle ones cost nothing. */
    sweep(now) {
      for (const [ip, bucket] of buckets) {
        const tokens = bucket.tokens + ((now - bucket.at) / 1000) * refillPerSec
        if (tokens >= capacity) buckets.delete(ip)
      }
    },
  }
}

// ---------------------------------------------------------------------------
// The registry
// ---------------------------------------------------------------------------

/**
 * @param {{ isLive?: (room: object) => boolean }} [options]
 *   `isLive(room)` says whether a room is still the registered, open room of
 *   that id. A code whose room has retired resolves to 'gone'.
 */
export function createFriends({ isLive = () => true } = {}) {
  /**
   * code -> party. A party is the people who share one invite link.
   * @type {Map<string, {code: string, room: object, owner: string, members: Set<string>, createdAt: number}>}
   */
  const parties = new Map()
  /**
   * Per room: who is whose friend, and which code each player hands out.
   * A WeakMap, so a retired room takes its bookkeeping with it.
   * @type {WeakMap<object, {friends: Map<string, Set<string>>, codeOf: Map<string, string>}>}
   */
  const rooms = new WeakMap()
  /** Last meeting request per player record. */
  const lastMeet = new WeakMap()
  const limiter = createInviteLimiter()

  function stateOf(room) {
    let state = rooms.get(room)
    if (state === undefined) {
      state = { friends: new Map(), codeOf: new Map() }
      rooms.set(room, state)
    }
    return state
  }

  function friendSet(state, id) {
    let set = state.friends.get(id)
    if (set === undefined) {
      set = new Set()
      state.friends.set(id, set)
    }
    return set
  }

  function liveFriends(room, id) {
    const state = rooms.get(room)
    return state === undefined ? undefined : state.friends.get(id)
  }

  function rowsFor(room, ids) {
    const rows = []
    for (const id of ids) {
      const player = room.players.get(id)
      if (player !== undefined) rows.push([id, player.name])
    }
    return rows
  }

  function dropParty(code) {
    const party = parties.get(code)
    if (party === undefined) return
    parties.delete(code)
    const state = rooms.get(party.room)
    if (state !== undefined && state.codeOf.get(party.owner) === code) state.codeOf.delete(party.owner)
  }

  /** The code this player hands out in this room. Stable for the visit. */
  function inviteCodeFor(room, player, now) {
    const state = stateOf(room)
    const existing = state.codeOf.get(player.id)
    if (existing !== undefined && parties.get(existing)?.room === room) return existing
    if (parties.size >= MAX_INVITES) {
      const oldest = parties.keys().next().value
      if (oldest !== undefined) dropParty(oldest)
    }
    const code = mintCode(parties)
    if (code === null) return null
    parties.set(code, {
      code,
      room,
      owner: player.id,
      members: new Set([player.id]),
      createdAt: now,
    })
    state.codeOf.set(player.id, code)
    return code
  }

  return {
    parties,
    limiter,

    /** True for the client frames this module answers. */
    handles(type) {
      return type === FRIEND_MSG.INVITE || type === FRIEND_MSG.MEET
    },

    /** The code this player hands out in this room. Stable for the visit. */
    inviteCodeFor,

    /**
     * Looks a code up for someone joining by link.
     * Returns {party} or {error: 'gone' | 'busy'}. Unknown, expired and closed
     * codes are all 'gone' — a guesser learns nothing about which it was.
     */
    resolve(code, ip, now) {
      if (!limiter.take(ip, now)) return { error: 'busy' }
      const party = code === null ? undefined : parties.get(code)
      if (party === undefined || now - party.createdAt > INVITE_TTL_MS || !isLive(party.room)) {
        if (party !== undefined) dropParty(party.code)
        limiter.miss(ip, now)
        return { error: 'gone' }
      }
      return { party }
    },

    /** Whether the party's room can take one more. Held slots count, as in joinRoom. */
    hasSpace(party) {
      return party.room.players.size < ROOM_CAPACITY
    },

    /**
     * The newcomer arrived by this party's link: they and every member still
     * in the room become friends, and both sides are told.
     */
    joinParty(party, player) {
      const room = party.room
      const state = stateOf(room)
      const mine = friendSet(state, player.id)
      const added = []
      for (const memberId of party.members) {
        if (memberId === player.id) continue
        const member = room.players.get(memberId)
        if (member === undefined) continue
        if (mine.has(memberId)) continue
        mine.add(memberId)
        friendSet(state, memberId).add(player.id)
        added.push(memberId)
        member.send(encodeFriendsAdded(memberId, [[player.id, player.name]], false, false))
      }
      party.members.add(player.id)
      player.send(encodeFriendsAdded(player.id, rowsFor(room, mine), true, true))
      return added
    },

    /** After a resume: the client dropped its list with its roster, so resend it. */
    resend(room, player) {
      const mine = liveFriends(room, player.id)
      if (mine === undefined || mine.size === 0) return
      player.send(encodeFriendsAdded(player.id, rowsFor(room, mine), true, false))
    },

    /**
     * A record is gone for good (grace expired). Ids are reused within a room,
     * so the friendship must go too, or a stranger could inherit it.
     */
    forget(room, playerId) {
      const state = rooms.get(room)
      if (state === undefined) return
      const mine = state.friends.get(playerId)
      if (mine !== undefined) {
        const frame = encodeFriendGone(playerId)
        for (const friendId of mine) {
          const theirs = state.friends.get(friendId)
          if (theirs !== undefined) theirs.delete(playerId)
          const friend = room.players.get(friendId)
          if (friend !== undefined && !friend.offline) friend.send(frame)
        }
        state.friends.delete(playerId)
      }
      // Their link keeps working for the rest of the party, but they are no
      // longer in it.
      for (const party of parties.values()) {
        if (party.room === room) party.members.delete(playerId)
      }
      state.codeOf.delete(playerId)
    },

    /** Client 'fi' / 'fm'. Returns false for a malformed frame (a strike). */
    handle(room, player, message, now) {
      if (message.t === FRIEND_MSG.INVITE) {
        const code = inviteCodeFor(room, player, now)
        if (code !== null) player.send(encodeInviteCode(code))
        return true
      }
      if (message.t === FRIEND_MSG.MEET) {
        const spot = message.k
        if (typeof spot !== 'string' || !MEET_SPOTS.includes(spot)) return false
        const last = lastMeet.get(player)
        if (last !== undefined && now - last < MEET_COOLDOWN_MS) return true
        lastMeet.set(player, now)
        const mine = liveFriends(room, player.id)
        let delivered = 0
        if (mine !== undefined) {
          const frame = encodeMeet(player.id, spot)
          for (const friendId of mine) {
            const friend = room.players.get(friendId)
            if (friend === undefined || friend.offline) continue
            friend.send(frame)
            delivered++
          }
        }
        player.send(encodeMeet(player.id, spot, delivered))
        return true
      }
      return true
    },

    /**
     * Where everyone's friends are, once a second, regardless of the 80 m
     * interest radius — so the edge arrows can point across the whole ground.
     * Only players who have friends cost anything.
     */
    tick(room, now) {
      const state = rooms.get(room)
      if (state === undefined) return
      for (const [id, mine] of state.friends) {
        if (mine.size === 0) continue
        const player = room.players.get(id)
        if (player === undefined || player.offline) continue
        let rows = null
        for (const friendId of mine) {
          const friend = room.players.get(friendId)
          if (friend === undefined || friend.offline) continue
          if (now - friend.lastMoveAt > ZOMBIE_MS) continue
          rows ??= []
          rows.push([friendId, quantPos(friend.x), quantPos(friend.z)])
        }
        if (rows !== null) player.send(encodeFriendPositions(rows))
      }
    },

    /** Housekeeping, every few seconds: expired codes, closed rooms, idle addresses. */
    sweep(now) {
      for (const party of [...parties.values()]) {
        if (now - party.createdAt > INVITE_TTL_MS || !isLive(party.room)) dropParty(party.code)
      }
      limiter.sweep(now)
    },
  }
}
