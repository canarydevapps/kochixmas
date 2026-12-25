/**
 * Dance-offs at the Veli DJ: two players, one seeded chart, scores side by side.
 *
 * The server's job is small and deliberately so: route a challenge to the one
 * player it names, start both on the same seed at the same server time, relay
 * score updates between the two of them, and announce the result to the room.
 * It never plays the chart. Scores are the clients' own, so they are only held
 * to what is possible: integers, never falling, never above DANCE_MAX_SCORE.
 *
 * Every frame is `{t:'d', p:{k:..., ...}}`. Shapes are documented in
 * src/world/dancegame/wire.ts, which is the client half. KEEP THEM IN STEP.
 *
 * Checks (all here, at the boundary):
 *   - both players are in the same room and online, and are not the same player;
 *   - the challenger is within DANCE_CHALLENGE_RANGE_SERVER_M of the target
 *     (the client asks for 4 m; the slack covers a 10 Hz position lag);
 *   - one outgoing challenge at a time, and at most one per
 *     DANCE_CHALLENGE_COOLDOWN_MS per player;
 *   - nobody already in a dance-off can be challenged or challenge;
 *   - score updates from a dancer closer than DANCE_SCORE_MIN_INTERVAL_MS
 *     apart are dropped (the client sends at ~3.3 Hz);
 *   - a dance-off that never reports both finals is settled at its deadline.
 */

import { MSG, encode } from './protocol.mjs'

export const DANCE_MAX_SCORE = 100_000
export const DANCE_SCORE_MIN_INTERVAL_MS = 200
export const DANCE_INVITE_TTL_MS = 15_000
export const DANCE_CHALLENGE_COOLDOWN_MS = 5_000
/** Client range is 4 m; positions arrive at 10 Hz, so allow for lag. */
export const DANCE_CHALLENGE_RANGE_SERVER_M = 8
/** Gap between the accept and the first beat, for both phones to get ready. */
export const DANCE_START_DELAY_MS = 4_000
/** Longest a dance-off can run before it is settled with what has arrived:
 *  5 bars (DUEL_BARS in src/world/dancegame/chart.ts) at the slowest tempo
 *  (96 BPM) is 12.5 s, plus slack for a late final score. */
export const DANCE_ROUND_MAX_MS = 25_000
export const MAX_DANCE_ID_LENGTH = 64

function isId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_DANCE_ID_LENGTH
}

function isScore(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= DANCE_MAX_SCORE
}

export function encodeDance(payload) {
  return encode({ t: MSG.DANCE, p: payload })
}

function online(room, id) {
  const player = room.players.get(id)
  return player !== undefined && !player.offline ? player : null
}

/**
 * @param {{ random?: () => number }} [options]  `random` is injectable for tests.
 */
export function createDanceoffs(options = {}) {
  const random = options.random ?? Math.random
  let nextId = 1

  /** id -> pending challenge {id, room, from, to, at} */
  const pending = new Map()
  /** id -> active dance-off */
  const duels = new Map()
  /** playerId -> last challenge time */
  const lastChallengeAt = new Map()
  /** playerId -> duel id, for "already dancing" checks */
  const dancing = new Map()

  const stats = { challenges: 0, refused: 0, started: 0, settled: 0, scoresDropped: 0 }

  function refuse(player, id, reason) {
    stats.refused++
    player.send(encodeDance({ k: 'no', id: id ?? 'none', r: reason }))
  }

  function outgoingOf(playerId) {
    for (const challenge of pending.values()) if (challenge.from === playerId) return challenge
    return null
  }

  function settle(duel, forfeitBy = null) {
    if (!duels.has(duel.id)) return
    duels.delete(duel.id)
    dancing.delete(duel.a)
    dancing.delete(duel.b)
    stats.settled++
    let winner = ''
    if (forfeitBy === duel.a) winner = duel.b
    else if (forfeitBy === duel.b) winner = duel.a
    else if (duel.sa > duel.sb) winner = duel.a
    else if (duel.sb > duel.sa) winner = duel.b
    const text = encodeDance({
      k: 'rs',
      id: duel.id,
      a: duel.a,
      b: duel.b,
      an: duel.an,
      bn: duel.bn,
      sa: duel.sa,
      sb: duel.sb,
      w: winner,
    })
    // The whole room hears it; each client decides whether it is near enough
    // to show the toast. Once per dance-off, so the fan-out is negligible.
    for (const player of duel.room.players.values()) {
      if (!player.offline) player.send(text)
    }
  }

  function handle(room, player, message, now) {
    const p = message?.p
    if (p === null || typeof p !== 'object' || Array.isArray(p)) return false
    const kind = p.k

    if (kind === 'ch') {
      if (!isId(p.to)) return false
      stats.challenges++
      const last = lastChallengeAt.get(player.id) ?? -Infinity
      if (now - last < DANCE_CHALLENGE_COOLDOWN_MS || outgoingOf(player.id) !== null) {
        refuse(player, null, 'rate')
        return true
      }
      lastChallengeAt.set(player.id, now)
      const target = p.to === player.id ? null : online(room, p.to)
      if (target === null) {
        refuse(player, null, 'gone')
        return true
      }
      if (dancing.has(player.id) || dancing.has(target.id)) {
        refuse(player, null, 'busy')
        return true
      }
      if (Math.hypot(target.x - player.x, target.z - player.z) > DANCE_CHALLENGE_RANGE_SERVER_M) {
        refuse(player, null, 'far')
        return true
      }
      const id = `d${nextId++}`
      pending.set(id, { id, room, from: player.id, fromName: player.name, to: target.id, at: now })
      target.send(encodeDance({ k: 'ch', id, from: player.id, n: player.name }))
      player.send(encodeDance({ k: 'pd', id, to: target.id }))
      return true
    }

    if (!isId(p.id)) return false

    if (kind === 'ac' || kind === 'dn') {
      const challenge = pending.get(p.id)
      // Unknown id: it expired or was cancelled while this was in flight.
      if (challenge === undefined) return true
      if (challenge.to !== player.id || challenge.room !== room) return false
      pending.delete(p.id)
      const from = online(room, challenge.from)
      if (kind === 'dn') {
        if (from !== null) refuse(from, challenge.id, 'declined')
        return true
      }
      if (from === null) {
        refuse(player, challenge.id, 'gone')
        return true
      }
      if (dancing.has(from.id) || dancing.has(player.id)) {
        refuse(player, challenge.id, 'busy')
        refuse(from, challenge.id, 'busy')
        return true
      }
      const seed = (Math.floor(random() * 0x7ffffffe) + 1) >>> 0
      const duel = {
        id: challenge.id,
        room,
        a: from.id,
        b: player.id,
        an: from.name,
        bn: player.name,
        seed,
        at: now + DANCE_START_DELAY_MS,
        deadline: now + DANCE_START_DELAY_MS + DANCE_ROUND_MAX_MS,
        sa: 0,
        sb: 0,
        fa: false,
        fb: false,
        lastScoreA: -Infinity,
        lastScoreB: -Infinity,
      }
      duels.set(duel.id, duel)
      dancing.set(duel.a, duel.id)
      dancing.set(duel.b, duel.id)
      stats.started++
      const text = encodeDance({
        k: 'go',
        id: duel.id,
        a: duel.a,
        b: duel.b,
        an: duel.an,
        bn: duel.bn,
        seed: duel.seed,
        at: duel.at,
      })
      from.send(text)
      player.send(text)
      return true
    }

    if (kind === 'qt') {
      const challenge = pending.get(p.id)
      if (challenge !== undefined && challenge.from === player.id) {
        pending.delete(p.id)
        const target = online(room, challenge.to)
        if (target !== null) target.send(encodeDance({ k: 'no', id: challenge.id, r: 'cancelled' }))
        return true
      }
      const duel = duels.get(p.id)
      if (duel === undefined) return true
      if (duel.a !== player.id && duel.b !== player.id) return false
      settle(duel, player.id)
      return true
    }

    if (kind === 'sc' || kind === 'fn') {
      const duel = duels.get(p.id)
      // Already settled (a late frame after the deadline): nothing to do.
      if (duel === undefined) return true
      if (duel.room !== room) return false
      const isA = duel.a === player.id
      if (!isA && duel.b !== player.id) return false
      if (!isScore(p.s)) return false
      const previous = isA ? duel.sa : duel.sb
      // Scores only rise. A lower one is a reordered or doctored frame.
      if (p.s < previous) return false

      if (kind === 'sc') {
        const last = isA ? duel.lastScoreA : duel.lastScoreB
        if (now - last < DANCE_SCORE_MIN_INTERVAL_MS) {
          stats.scoresDropped++
          return true
        }
        if (isA) duel.lastScoreA = now
        else duel.lastScoreB = now
      }

      if (isA) duel.sa = p.s
      else duel.sb = p.s

      if (kind === 'fn') {
        if (isA) duel.fa = true
        else duel.fb = true
        if (duel.fa && duel.fb) settle(duel)
        return true
      }

      const combo = typeof p.c === 'number' && Number.isInteger(p.c) && p.c >= 0 ? Math.min(p.c, 9999) : 0
      const other = online(room, isA ? duel.b : duel.a)
      if (other !== null) {
        other.send(encodeDance({ k: 'sc', id: duel.id, from: player.id, s: p.s, c: combo }))
      }
      return true
    }

    return false
  }

  /** Expire challenges, settle overdue or abandoned dance-offs. Run ~1 Hz. */
  function sweep(now) {
    for (const challenge of pending.values()) {
      if (now - challenge.at < DANCE_INVITE_TTL_MS) continue
      pending.delete(challenge.id)
      const from = online(challenge.room, challenge.from)
      if (from !== null) refuse(from, challenge.id, 'timeout')
    }
    for (const duel of duels.values()) {
      // Present means "still has a record in the room", not "socket open": a
      // phone that blips is held for a resume, and should not forfeit for it.
      const aHere = duel.room.players.has(duel.a)
      const bHere = duel.room.players.has(duel.b)
      if (!aHere && !bHere) {
        duels.delete(duel.id)
        dancing.delete(duel.a)
        dancing.delete(duel.b)
      } else if (!aHere) settle(duel, duel.a)
      else if (!bHere) settle(duel, duel.b)
      else if (now >= duel.deadline) settle(duel)
    }
    for (const [id, at] of lastChallengeAt) {
      if (now - at > DANCE_CHALLENGE_COOLDOWN_MS * 4) lastChallengeAt.delete(id)
    }
  }

  return {
    handle,
    sweep,
    stats,
    /** For tests and /metrics. */
    get pendingCount() {
      return pending.size
    },
    get activeCount() {
      return duels.size
    },
  }
}
