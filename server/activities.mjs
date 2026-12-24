/**
 * Player activities, server side: resolution stars on the rain tree and the
 * Pappanji wish box.
 *
 * KEEP IN LOCKSTEP WITH src/world/activities/protocol.ts (tags, keys, limits)
 * and src/world/activities/slots.ts (SLOT_RINGS, SLOT_SECTORS). Same reason as
 * protocol.mjs: the server has no build step, so the two halves are copies and
 * tests/unit/activities.protocol.test.ts holds them together.
 *
 * ---------------------------------------------------------------------------
 * MESSAGES (all tags start with 'a' so the client can route them cheaply)
 * ---------------------------------------------------------------------------
 * Client -> server
 *   ah  hang   {t:'ah', m:text, s:slot, k:ownerToken?}
 *              Hang a resolution star. `s` is the slot the client asked for
 *              (nearest free one to where the player stands); the server keeps
 *              it unless it is taken, then picks the nearest free one.
 *   as  slip   {t:'as'}
 *              "I dropped a slip in the wish box". NOTHING ELSE. The words stay
 *              on the writer's device; the server never sees them.
 *
 * Server -> client
 *   al  list   {t:'al', r:[star, ...], w:[slipTimeMs, ...]}
 *              Sent right after every welcome: the room's stars and the times
 *              of the slips in its box.
 *   ar  hung   {t:'ar', r:star, d:[droppedStarId, ...], y?:1}
 *              A star went up. `d` lists stars that came down to make room
 *              (the owner's oldest past PER_OWNER, the room's oldest past
 *              ROOM_CAP). `y:1` only on the copy sent to the writer.
 *   aw  slip   {t:'aw', w:timeMs, y?:1}
 *   an  note   {t:'an', c:'rate' | 'filtered' | 'empty'}   to the sender only.
 *
 * star = [id, slot, name, text, timeMs]
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ACT = {
  HANG: 'ah',
  SLIP: 'as',
  LIST: 'al',
  HUNG: 'ar',
  SLIPPED: 'aw',
  NOTE: 'an',
}

/** Characters (code points) of a resolution. */
export const MAX_TEXT = 80
/** Stars one person can have on the tree; a fourth replaces their oldest. */
export const PER_OWNER = 3
/** Stars on the tree per room; past this the oldest come down. */
export const ROOM_CAP = 300
/** Slip times remembered per room. */
export const SLIP_CAP = 300
/** One hang, and separately one slip, per this many ms per player. */
export const RATE_MS = 10_000
/** Rooms kept in the save file. */
export const FILE_ROOM_CAP = 60

/** Slot grid on the tree. MIRRORED in src/world/activities/slots.ts. */
export const SLOT_RINGS = 6
export const SLOT_SECTORS = 60
export const SLOT_COUNT = SLOT_RINGS * SLOT_SECTORS

/** Shown in place of a resolution that failed the filter. */
export const FILTERED_TEXT = '★'

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

/**
 * Trim, strip control/bidi/zero-width characters and combining-mark smears,
 * collapse whitespace, cap at MAX_TEXT code points. Same rules as names in
 * protocol.mjs, for the same reason: this is shown to strangers.
 */
export function sanitizeActivityText(value) {
  if (typeof value !== 'string') return ''
  const cleaned = value
    .slice(0, MAX_TEXT * 4)
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    // oxlint-disable-next-line no-misleading-character-class
    .replace(/[\u0300-\u036f\u0483-\u0489\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20f0\ufe20-\ufe2f]/g, '')
    // oxlint-disable-next-line no-misleading-character-class
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufe00-\ufe0e]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return Array.from(cleaned).slice(0, MAX_TEXT).join('').trim()
}

/*
 * A small built-in word list. Not a moderation system — a guard against the
 * obvious, so a star on the tree is not a slur in lights.
 *
 * Text is split into words, each word folded (lower case, leetspeak undone,
 * repeated letters collapsed: "fuuuck" -> "fuck", "myyyre" -> "myre"), and a
 * run of three or more single letters is joined back up ("f u c k",
 * "f.u.c.k"). Then, per word:
 *   CONTAINS  anywhere in the word  ("clusterfuck", "bullshit")
 *   PREFIX    at the start of a word, so "scunthorpe" and "classic" pass
 *   EXACT     the whole word only, for short ones that are innocent inside
 *             other words ("ass" in "assessment", "kuna" in "kunal")
 *   RAW       prefix on the word WITHOUT collapsing letters, for slurs whose
 *             collapsed form is an ordinary word ("nigger" -> "niger").
 * Stems are written already folded (double letters single).
 */
const CONTAINS = [
  'fuck', 'bitch', 'shit', 'whore', 'thayoli', 'tayoli', 'pundachi', 'kothichi', 'pulayadi',
  // Malayalam script
  'മൈര', 'മയിര', 'തായോളി', 'കുണ്ണ', 'പുണ്ട', 'ഊമ്പ', 'പൂറ്', 'വേശ്യ', 'കൂത്തിച്ചി', 'പുലയാടി',
]
const PREFIX = [
  'cunt', 'bastard', 'ashole', 'slut', 'retard', 'wanker', 'twat', 'dickhead', 'blowjob',
  'porn', 'rape', 'motherf',
  // Manglish (Malayalam in Latin letters)
  'myre', 'myran', 'myru', 'mayir', 'thayol', 'punda', 'ombi', 'thendi', 'veshya',
  'porimon', 'porimol', 'kunayi',
]
const EXACT = new Set(['ass', 'tits', 'dick', 'cock', 'kuna', 'kune', 'myr', 'fag'])
const RAW = ['nigger', 'nigga', 'faggot']

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '!': 'i', '|': 'i' }

function unleet(text) {
  let out = ''
  for (const ch of text.toLowerCase().normalize('NFKC')) out += LEET[ch] ?? ch
  return out
}

const collapse = (word) => word.replace(/(\p{L})\1+/gu, '$1')

/** Words, with runs of single letters ("f u c k") joined back into one. */
function wordsOf(text) {
  const raw = unleet(text).split(/[^\p{L}\p{M}]+/u).filter((w) => w.length > 0)
  const out = []
  let run = ''
  let runLength = 0
  const flush = () => {
    if (runLength >= 3) out.push(run)
    else if (runLength > 0) out.push(...Array.from(run))
    run = ''
    runLength = 0
  }
  for (const word of raw) {
    if (Array.from(word).length === 1) {
      run += word
      runLength++
    } else {
      flush()
      out.push(word)
    }
  }
  flush()
  return out
}

/** True when the text passes the word list. */
export function isCleanText(text) {
  for (const raw of wordsOf(text)) {
    for (const stem of RAW) if (raw.startsWith(stem)) return false
    const word = collapse(raw)
    if (EXACT.has(word)) return false
    for (const stem of PREFIX) if (word.startsWith(stem)) return false
    for (const stem of CONTAINS) if (word.includes(stem)) return false
  }
  return true
}

/**
 * The text that goes on the tree: sanitised, and replaced by FILTERED_TEXT if
 * the word list catches it. Returns {text, filtered} or null when empty.
 */
export function prepareResolution(value) {
  const text = sanitizeActivityText(value)
  if (text.length === 0) return null
  if (!isCleanText(text)) return { text: FILTERED_TEXT, filtered: true }
  return { text, filtered: false }
}

/** Owner tokens are opaque random strings minted by the client. */
export function sanitizeOwnerToken(value) {
  return typeof value === 'string' && /^[a-z0-9]{8,32}$/.test(value) ? value : null
}

/** A slot index off the wire, or -1. */
export function sanitizeSlot(value) {
  return Number.isInteger(value) && value >= 0 && value < SLOT_COUNT ? value : -1
}

// ---------------------------------------------------------------------------
// Placement (pure; the client's offline mode runs the same rules)
// ---------------------------------------------------------------------------

/**
 * Nearest free slot to `wanted`: the same sector on other rings first, then
 * sectors further and further round, both ways. Slots are ring * SECTORS +
 * sector, so this is geometric without the server knowing any geometry.
 */
export function nearestFreeSlot(wanted, taken) {
  const start = wanted >= 0 && wanted < SLOT_COUNT ? wanted : 0
  if (!taken.has(start)) return start
  const ring0 = Math.floor(start / SLOT_SECTORS)
  const sector0 = start % SLOT_SECTORS
  for (let step = 0; step <= SLOT_SECTORS / 2; step++) {
    for (const dir of step === 0 ? [0] : [1, -1]) {
      const sector = (((sector0 + dir * step) % SLOT_SECTORS) + SLOT_SECTORS) % SLOT_SECTORS
      for (let d = 0; d < SLOT_RINGS; d++) {
        for (const ringDir of d === 0 ? [0] : [1, -1]) {
          const ring = ring0 + ringDir * d
          if (ring < 0 || ring >= SLOT_RINGS) continue
          const slot = ring * SLOT_SECTORS + sector
          if (!taken.has(slot)) return slot
        }
      }
    }
  }
  return -1
}

/**
 * Puts `star` ({i, s, n, m, a, o}) on the tree. Mutates `stars` (oldest first)
 * and returns the ids that came down. The star's slot may be moved to the
 * nearest free one.
 */
export function placeStar(stars, star, perOwner = PER_OWNER, cap = ROOM_CAP) {
  const dropped = []
  const mine = stars.filter((s) => s.o === star.o)
  let excess = mine.length - (perOwner - 1)
  for (let k = 0; excess > 0 && k < mine.length; k++, excess--) {
    const index = stars.indexOf(mine[k])
    stars.splice(index, 1)
    dropped.push(mine[k].i)
  }
  while (stars.length >= cap) dropped.push(stars.shift().i)
  const taken = new Set(stars.map((s) => s.s))
  star.s = nearestFreeSlot(star.s, taken)
  stars.push(star)
  return dropped
}

/** A star as it travels. The owner token never leaves the server. */
export function wireStar(star) {
  return [star.i, star.s, star.n, star.m, star.a]
}

// ---------------------------------------------------------------------------
// State, persistence and message handling
// ---------------------------------------------------------------------------

const DEFAULT_FILE = join(dirname(fileURLToPath(import.meta.url)), 'data', 'resolutions.json')

/**
 * @param {{ file?: string | null, saveDelayMs?: number }} options
 *   file: where to persist; null turns persistence off (tests).
 */
export function createActivities({ file = null, saveDelayMs = 1500 } = {}) {
  /** @type {Map<string, {stars: any[], slips: number[], seq: number, touched: number}>} */
  const rooms = new Map()
  /** player id or owner token -> last hang / slip time */
  const lastHang = new Map()
  const lastSlip = new Map()
  let saveTimer = null

  function roomState(id) {
    let state = rooms.get(id)
    if (!state) {
      state = { stars: [], slips: [], seq: 0, touched: Date.now() }
      rooms.set(id, state)
    }
    return state
  }

  function load() {
    if (file === null) return
    let parsed
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      return // no file yet, or unreadable: start empty
    }
    if (!parsed || typeof parsed !== 'object' || typeof parsed.rooms !== 'object') return
    for (const [id, raw] of Object.entries(parsed.rooms ?? {})) {
      if (!/^[a-z0-9-]{1,24}$/.test(id) || !raw || typeof raw !== 'object') continue
      const state = roomState(id)
      state.touched = Number(raw.touched) || 0
      state.seq = Number(raw.seq) || 0
      const used = new Set()
      for (const s of Array.isArray(raw.stars) ? raw.stars : []) {
        if (!s || typeof s.i !== 'string' || s.i.length > 24) continue
        const slot = sanitizeSlot(s.s)
        if (slot < 0 || used.has(slot)) continue
        const prepared = prepareResolution(s.m)
        if (prepared === null) continue
        used.add(slot)
        state.stars.push({
          i: s.i,
          s: slot,
          n: sanitizeActivityText(s.n).slice(0, 24) || 'guest',
          m: prepared.text,
          a: Number(s.a) || 0,
          o: typeof s.o === 'string' ? s.o.slice(0, 40) : 'unknown',
        })
        if (state.stars.length >= ROOM_CAP) break
      }
      state.slips = (Array.isArray(raw.slips) ? raw.slips : [])
        .filter((t) => Number.isFinite(t))
        .slice(-SLIP_CAP)
    }
  }

  function save() {
    if (file === null) return
    const keep = [...rooms.entries()]
      .filter(([, s]) => s.stars.length > 0 || s.slips.length > 0)
      .sort((a, b) => b[1].touched - a[1].touched)
      .slice(0, FILE_ROOM_CAP)
    const out = { v: 1, rooms: {} }
    for (const [id, s] of keep) {
      out.rooms[id] = { stars: s.stars, slips: s.slips, seq: s.seq, touched: s.touched }
    }
    try {
      mkdirSync(dirname(file), { recursive: true })
      const tmp = `${file}.tmp`
      writeFileSync(tmp, JSON.stringify(out))
      renameSync(tmp, file)
    } catch (error) {
      console.warn('[activities] could not save', error)
    }
  }

  function scheduleSave() {
    if (file === null || saveTimer !== null) return
    saveTimer = setTimeout(() => {
      saveTimer = null
      save()
    }, saveDelayMs)
    saveTimer.unref?.()
  }

  function broadcast(room, frame, except) {
    for (const other of room.players.values()) {
      if (other.offline || other === except) continue
      other.send(frame)
    }
  }

  /** Rate limit by every key the sender has; true when allowed. */
  function allow(map, keys, now) {
    for (const key of keys) {
      const last = map.get(key)
      if (last !== undefined && now - last < RATE_MS) return false
    }
    for (const key of keys) map.set(key, now)
    if (map.size > 4000) {
      for (const [key, at] of map) if (now - at > RATE_MS) map.delete(key)
    }
    return true
  }

  /** The room's state for a socket that has just been welcomed. */
  function listFrame(roomId) {
    const state = rooms.get(roomId)
    return JSON.stringify({
      t: ACT.LIST,
      r: state ? state.stars.map(wireStar) : [],
      w: state ? state.slips : [],
    })
  }

  function sendState(room, send) {
    send(listFrame(room.id))
  }

  /**
   * Handles an activity frame. Returns true when the frame was one (handled or
   * deliberately dropped), false when it is not an activity message at all.
   * `session` is {room, player}; null before hello.
   */
  function handle(session, message, now = Date.now()) {
    if (message.t !== ACT.HANG && message.t !== ACT.SLIP) return false
    if (session === null) return true
    const { room, player } = session
    const note = (code) => player.send(JSON.stringify({ t: ACT.NOTE, c: code }))

    if (message.t === ACT.SLIP) {
      // Deliberately reads nothing off the message: there is nothing in it.
      if (!allow(lastSlip, [`p:${room.id}:${player.id}`], now)) {
        note('rate')
        return true
      }
      const state = roomState(room.id)
      state.slips.push(now)
      if (state.slips.length > SLIP_CAP) state.slips.splice(0, state.slips.length - SLIP_CAP)
      state.touched = now
      const frame = { t: ACT.SLIPPED, w: now }
      broadcast(room, JSON.stringify(frame), player)
      player.send(JSON.stringify({ ...frame, y: 1 }))
      scheduleSave()
      return true
    }

    const prepared = prepareResolution(message.m)
    if (prepared === null) {
      note('empty')
      return true
    }
    const token = sanitizeOwnerToken(message.k)
    const owner = token ?? `p:${room.id}:${player.id}`
    const keys = token ? [`p:${room.id}:${player.id}`, `k:${token}`] : [`p:${room.id}:${player.id}`]
    if (!allow(lastHang, keys, now)) {
      note('rate')
      return true
    }
    const state = roomState(room.id)
    state.seq += 1
    const star = {
      i: `${now.toString(36)}${state.seq.toString(36)}`,
      s: sanitizeSlot(message.s),
      n: player.name,
      m: prepared.text,
      a: now,
      o: owner,
    }
    if (star.s < 0) star.s = Math.floor(Math.random() * SLOT_COUNT)
    const dropped = placeStar(state.stars, star)
    state.touched = now
    const frame = { t: ACT.HUNG, r: wireStar(star), d: dropped }
    broadcast(room, JSON.stringify(frame), player)
    player.send(JSON.stringify({ ...frame, y: 1 }))
    if (prepared.filtered) note('filtered')
    scheduleSave()
    return true
  }

  load()

  return {
    handle,
    sendState,
    listFrame,
    /** Write now (shutdown, tests). */
    flush() {
      if (saveTimer !== null) {
        clearTimeout(saveTimer)
        saveTimer = null
      }
      save()
    },
    rooms,
  }
}

/**
 * The instance the room server uses. ACTIVITIES_FILE overrides where it saves;
 * ACTIVITIES_FILE=off keeps everything in memory.
 */
const configured = process.env.ACTIVITIES_FILE
export const activities = createActivities({
  file: configured === 'off' ? null : (configured ?? DEFAULT_FILE),
})
