/**
 * The dance game's state: what is open, the round being played, dance-offs,
 * crowns and toasts.
 *
 * Two speeds, kept apart on purpose:
 *   - `snapshot` changes only on real transitions (menu -> count-in -> playing
 *     -> results, an invite arriving, a crown). React reads it through
 *     `useDanceGame()`, so the overlay re-renders a handful of times a round.
 *   - everything per frame (note positions, combo, the beat pulse) lives in
 *     `live` and is drawn straight into the DOM by the overlay's view, from
 *     `frameDanceGame`, which the scene calls inside R3F's own frame loop.
 *     Nothing per frame allocates.
 *
 * The song position comes from the DJ's beat clock (`veli/dj/beat.ts`), never
 * from a timer of our own, so the markers land on the same kick as the lights
 * and the PA.
 */

import { useSyncExternalStore } from 'react'

import { earnTokens } from '../tokens/wallet'
import { socialBus } from '../social/bus'
import { holdInteractions } from '../interact/registry'
import { localPose } from '../../player/localPose'
import { barsForRound, DUEL_BARS, generateChart, randomSeed, type Chart } from './chart'
import {
  accuracy,
  DUEL_WIN_BONUS,
  GOOD_MS,
  readBest,
  Round,
  saveBest,
  tokensForScore,
} from './scoring'
import {
  DANCE_INVITE_TTL_MS,
  DANCE_SCORE_SEND_MS,
  sendDance,
  wireScore,
  type DanceClientFrame,
  type DanceRefusal,
  type DanceServerEvent,
} from './wire'

export type GamePhase = 'closed' | 'menu' | 'countin' | 'playing' | 'waiting' | 'results'

export type DuelOutcome = 'win' | 'lose' | 'draw' | 'unknown'

export type RoundResults = {
  score: number
  maxCombo: number
  perfect: number
  good: number
  miss: number
  accuracy: number
  tokens: number
  best: number
  newBest: boolean
  duel: {
    opponentName: string
    opponentScore: number
    outcome: DuelOutcome
    /** The other dancer walked away or quit. */
    forfeit: boolean
  } | null
}

export type DanceSnapshot = {
  readonly phase: GamePhase
  readonly mode: 'solo' | 'duel'
  readonly best: number
  /** Someone on the floor within reach who could be challenged. */
  readonly candidate: { readonly id: string; readonly name: string } | null
  /** A challenge we sent and are waiting on. */
  readonly outgoing: { readonly id: string | null; readonly to: string; readonly name: string } | null
  /** A challenge someone sent us. */
  readonly invite: { readonly id: string; readonly from: string; readonly name: string } | null
  readonly opponent: { readonly id: string; readonly name: string } | null
  readonly results: RoundResults | null
  /** One short line under the menu: "Anu said not now". */
  readonly notice: string | null
  /** For everyone nearby: "Anu won a dance-off against Ravi". */
  readonly toast: string | null
  /** Players wearing a crown right now. */
  readonly crowns: readonly string[]
  /** Self on the dance floor (polled at 4 Hz). */
  readonly onFloor: boolean
}

/** Things the controller needs from the world, swappable in tests. */
export type DanceDeps = {
  now: () => number
  serverNow: () => number
  selfId: () => string | null
  online: () => boolean
  send: (frame: DanceClientFrame) => boolean
  emote: (emote: 'dance' | 'cheer') => void
  earn: (tokens: number) => void
  /** World position of a remote player, or null if unknown. */
  positionOf: (id: string) => { x: number; z: number } | null
  hold: () => () => void
}

const defaultDeps: DanceDeps = {
  now: () => performance.now(),
  serverNow: () => Date.now(),
  selfId: () => null,
  online: () => false,
  send: sendDance,
  emote: (emote) => socialBus.requestEmote(emote),
  earn: earnTokens,
  positionOf: () => null,
  hold: holdInteractions,
}

let deps: DanceDeps = defaultDeps

export function configureDanceGame(next: Partial<DanceDeps>): void {
  deps = { ...deps, ...next }
}

/* ---------------------------------------------------------------- timing --- */

/** Song beats between the round's start and the count-in reading "Go". */
const SOLO_LEAD_BEATS = 3
const DANCE_RETRIGGER_MS = 6000
const CROWN_MS = 60_000
const TOAST_MS = 6000
const NOTICE_MS = 5000
const RESULT_WAIT_MS = 10_000
/** Metres from either dancer within which the result toast shows. */
export const TOAST_RANGE_M = 40

/* ----------------------------------------------------------------- state --- */

let snapshot: DanceSnapshot = {
  phase: 'closed',
  mode: 'solo',
  best: readBest(),
  candidate: null,
  outgoing: null,
  invite: null,
  opponent: null,
  results: null,
  notice: null,
  toast: null,
  crowns: [],
  onFloor: false,
}

const listeners = new Set<() => void>()

function update(partial: Partial<DanceSnapshot>): void {
  snapshot = { ...snapshot, ...partial }
  for (const listener of listeners) listener()
}

export function danceSnapshot(): DanceSnapshot {
  return snapshot
}

export function subscribeDanceGame(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Per-frame values for the overlay. Mutated in place; never replaced. */
export type DanceLive = {
  round: Round | null
  chart: Chart | null
  /** Beat-clock beats at which the round's beat 0 falls. NaN until placed. */
  startBeat: number
  /** Song position from the round start, in beats (negative in the count-in). */
  rel: number
  bpm: number
  beatPhase: number
  beatInBar: number
  frameBeats: number
  frameTime: number
  /** performance.now() of the last press per lane, for the pad flash. */
  readonly laneFlashAt: Float64Array
  opponentScore: number
  opponentCombo: number
  duelId: string | null
}

export const live: DanceLive = {
  round: null,
  chart: null,
  startBeat: Number.NaN,
  rel: 0,
  bpm: 120,
  beatPhase: 0,
  beatInBar: 0,
  frameBeats: 0,
  frameTime: 0,
  laneFlashAt: new Float64Array(4),
  opponentScore: 0,
  opponentCombo: 0,
  duelId: null,
}

/** Drawn into by the overlay. */
export type DanceView = { render: (live: DanceLive, now: number) => void }
let view: DanceView | null = null

export function attachDanceView(next: DanceView): () => void {
  view = next
  return () => {
    if (view === next) view = null
  }
}

let release: (() => void) | null = null
let pendingStart: 'solo' | 'duel' | null = null
let duelStartServerAt = 0
let nextDanceAt = 0
let lastScoreSentAt = 0
let lastScoreSent = -1
let finishedAt = 0
let noticeUntil = 0
let toastUntil = 0
let inviteUntil = 0
const crownUntil = new Map<string, number>()

/* ------------------------------------------------------------- open/close --- */

function hold(): void {
  if (release === null) release = deps.hold()
}

function unhold(): void {
  release?.()
  release = null
}

/** E on the dance floor. */
export function openDanceGame(): void {
  if (snapshot.phase !== 'closed') return
  hold()
  update({ phase: 'menu', results: null, notice: null, best: readBest() })
}

/** Escape, or the Close button. Quits a round in progress. */
export function closeDanceGame(): void {
  if (snapshot.phase === 'closed') return
  abandonRound()
  cancelOutgoing()
  unhold()
  update({ phase: 'closed', results: null, opponent: null, notice: null })
}

/** Escape while playing: leave the round, keep the panel. */
export function quitRound(): void {
  if (snapshot.phase === 'countin' || snapshot.phase === 'playing' || snapshot.phase === 'waiting') {
    const wasDuel = snapshot.mode === 'duel'
    abandonRound()
    update({
      phase: 'menu',
      results: null,
      opponent: null,
      notice: wasDuel ? 'You left the dance-off.' : null,
    })
    if (wasDuel) noticeUntil = deps.now() + NOTICE_MS
  } else {
    closeDanceGame()
  }
}

function abandonRound(): void {
  if (snapshot.mode === 'duel' && live.duelId !== null) {
    deps.send({ k: 'qt', id: live.duelId })
  }
  live.round = null
  live.chart = null
  live.startBeat = Number.NaN
  live.duelId = null
  pendingStart = null
}

/** The Start button / Enter. */
export function startSoloRound(): void {
  if (snapshot.phase !== 'menu' && snapshot.phase !== 'results') return
  cancelOutgoing()
  live.chart = null
  live.round = null
  live.startBeat = Number.NaN
  live.duelId = null
  pendingStart = 'solo'
  nextDanceAt = 0
  update({ phase: 'countin', mode: 'solo', results: null, opponent: null, notice: null })
}

/* --------------------------------------------------------------- per frame --- */

/**
 * Called once per rendered frame by the scene, after the beat clock advanced.
 * `now` is performance.now(), the same timeline as input events' timeStamp.
 */
export function frameDanceGame(
  beats: number,
  bpm: number,
  beatPhase: number,
  beatInBar: number,
  now: number,
): void {
  live.frameBeats = beats
  live.frameTime = now
  live.bpm = bpm > 1 ? bpm : 120
  live.beatPhase = beatPhase
  live.beatInBar = beatInBar

  const phase = snapshot.phase
  if (phase === 'closed' || phase === 'menu' || phase === 'results') return

  if (pendingStart !== null) placeRound(beats, now)

  if (live.round !== null && Number.isFinite(live.startBeat)) {
    live.rel = beats - live.startBeat
    if (phase === 'countin' && live.rel >= 0) update({ phase: 'playing' })
    if (live.rel >= -0.5) live.round.update(live.rel, live.bpm)

    if (now >= nextDanceAt) {
      // Keep the body dancing: the dance emote lasts 7 s, so refresh it before
      // it runs out. Goes through the social bus, so others see it too.
      deps.emote('dance')
      nextDanceAt = now + DANCE_RETRIGGER_MS
    }

    if (snapshot.mode === 'duel' && live.duelId !== null && snapshot.phase === 'playing') {
      const score = live.round.score.score
      if (score !== lastScoreSent && now - lastScoreSentAt >= DANCE_SCORE_SEND_MS) {
        deps.send({ k: 'sc', id: live.duelId, s: wireScore(score), c: live.round.score.combo })
        lastScoreSent = score
        lastScoreSentAt = now
      }
    }

    const chart = live.round.chart
    const lastBeat = chart.notes.length > 0 ? chart.notes[chart.notes.length - 1].beat : 0
    if (snapshot.phase === 'playing' && live.round.finished && live.rel >= lastBeat + 1.5) {
      finishRound(now)
    }
  }

  if (snapshot.phase === 'waiting' && now - finishedAt > RESULT_WAIT_MS) {
    // The server never answered (offline, restarted). Show our own score.
    const results = snapshot.results
    if (results !== null && results.duel !== null) {
      update({
        phase: 'results',
        results: { ...results, duel: { ...results.duel, outcome: 'unknown' } },
      })
    }
  }

  view?.render(live, now)
}

function placeRound(beats: number, now: number): void {
  const bpm = live.bpm
  if (pendingStart === 'solo') {
    const chart = generateChart(randomSeed(), barsForRound(bpm))
    live.chart = chart
    live.round = new Round(chart)
    // The first beat of the next bar at least SOLO_LEAD_BEATS away, so the
    // round starts on a downbeat with a count-in the player can see.
    live.startBeat = Math.ceil((beats + SOLO_LEAD_BEATS) / 4) * 4
  } else if (pendingStart === 'duel' && live.chart !== null) {
    live.round = new Round(live.chart)
    // Both phones start at the same server time, each on its own next beat.
    const msUntil = duelStartServerAt - deps.serverNow()
    const beatsUntil = Math.max(2, (msUntil / 1000) * (bpm / 60))
    live.startBeat = Math.ceil(beats + beatsUntil)
  }
  live.rel = beats - live.startBeat
  live.opponentScore = 0
  live.opponentCombo = 0
  live.laneFlashAt.fill(0)
  lastScoreSent = -1
  lastScoreSentAt = 0
  nextDanceAt = now
  pendingStart = null
}

/**
 * A lane was pressed. `eventTime` is the input event's timeStamp (the same
 * clock as performance.now()), so a press between two frames is judged at
 * the moment it happened, not at the next frame.
 */
export function pressLane(lane: number, eventTime: number): void {
  if (lane < 0 || lane > 3) return
  const now = deps.now()
  live.laneFlashAt[lane] = now
  const round = live.round
  if (round === null || !Number.isFinite(live.startBeat)) return
  if (snapshot.phase !== 'playing' && snapshot.phase !== 'countin') return
  let dt = (Number.isFinite(eventTime) && eventTime > 0 ? eventTime : now) - live.frameTime
  // A stale or future timestamp is clamped rather than trusted.
  if (dt < -50) dt = -50
  else if (dt > 100) dt = 100
  const beatsAt = live.frameBeats + (dt / 1000) * (live.bpm / 60)
  round.press(lane, beatsAt - live.startBeat, live.bpm)
}

function finishRound(now: number): void {
  const round = live.round
  if (round === null) return
  finishedAt = now
  const s = round.score
  const tokens = tokensForScore(s.score)
  if (tokens > 0) deps.earn(tokens)
  const newBest = saveBest(s.score)
  const best = Math.max(readBest(), s.score)
  const duelRunning = snapshot.mode === 'duel' && live.duelId !== null
  const results: RoundResults = {
    score: s.score,
    maxCombo: s.maxCombo,
    perfect: s.perfect,
    good: s.good,
    miss: s.miss,
    accuracy: accuracy(s),
    tokens,
    best,
    newBest,
    duel: duelRunning
      ? {
          opponentName: snapshot.opponent?.name ?? 'them',
          opponentScore: live.opponentScore,
          outcome: 'unknown',
          forfeit: false,
        }
      : null,
  }
  if (duelRunning && live.duelId !== null) {
    deps.send({ k: 'fn', id: live.duelId, s: wireScore(s.score) })
    update({ phase: 'waiting', results, best })
  } else {
    if (newBest) deps.emote('cheer')
    update({ phase: 'results', results, best })
  }
}

/* ------------------------------------------------------------ dance-offs --- */

/** The Challenge button. */
export function challenge(): void {
  const target = snapshot.candidate
  if (target === null || snapshot.outgoing !== null) return
  if (!deps.online()) {
    flashNotice('Dance-offs need a connection. Solo still works.')
    return
  }
  if (!deps.send({ k: 'ch', to: target.id })) {
    flashNotice('Dance-offs need a connection. Solo still works.')
    return
  }
  update({ outgoing: { id: null, to: target.id, name: target.name }, notice: `Waiting for ${target.name}…` })
  noticeUntil = deps.now() + DANCE_INVITE_TTL_MS + 2000
}

function cancelOutgoing(): void {
  const outgoing = snapshot.outgoing
  if (outgoing === null) return
  if (outgoing.id !== null) deps.send({ k: 'qt', id: outgoing.id })
  update({ outgoing: null })
}

/** Accept button, or E on the floor while invited. */
export function acceptInvite(): void {
  const invite = snapshot.invite
  if (invite === null) return
  if (snapshot.phase === 'countin' || snapshot.phase === 'playing') abandonRound()
  deps.send({ k: 'ac', id: invite.id })
  hold()
  update({
    invite: null,
    phase: 'menu',
    results: null,
    notice: `Starting a dance-off with ${invite.name}…`,
  })
  noticeUntil = deps.now() + NOTICE_MS
}

export function declineInvite(): void {
  const invite = snapshot.invite
  if (invite === null) return
  deps.send({ k: 'dn', id: invite.id })
  update({ invite: null })
}

function flashNotice(text: string): void {
  noticeUntil = deps.now() + NOTICE_MS
  update({ notice: text })
}

const REFUSAL_TEXT: Record<DanceRefusal, (name: string) => string> = {
  busy: (name) => `${name} is busy right now.`,
  far: (name) => `Get closer to ${name} first.`,
  gone: (name) => `${name} has left.`,
  rate: () => 'Wait a moment before challenging again.',
  declined: (name) => `${name} said not now.`,
  timeout: (name) => `${name} didn't answer.`,
  cancelled: (name) => `${name} changed their mind.`,
}

/** Every validated dance-off event from the room. */
export function handleDanceEvent(event: DanceServerEvent): void {
  const self = deps.selfId()
  switch (event.k) {
    case 'ch': {
      if (event.from === self) return
      inviteUntil = deps.now() + DANCE_INVITE_TTL_MS
      update({ invite: { id: event.id, from: event.from, name: event.name } })
      return
    }
    case 'pd': {
      const outgoing = snapshot.outgoing
      if (outgoing !== null && outgoing.to === event.to) update({ outgoing: { ...outgoing, id: event.id } })
      return
    }
    case 'no': {
      if (snapshot.invite !== null && snapshot.invite.id === event.id) {
        update({ invite: null })
        return
      }
      const outgoing = snapshot.outgoing
      if (outgoing !== null && (outgoing.id === null || outgoing.id === event.id)) {
        update({ outgoing: null })
        flashNotice(REFUSAL_TEXT[event.reason](outgoing.name))
        return
      }
      // Refusal of an accept we sent ("gone", "busy").
      if (event.reason === 'gone' || event.reason === 'busy') flashNotice('That dance-off could not start.')
      return
    }
    case 'go': {
      if (self === null || (event.a !== self && event.b !== self)) return
      if (snapshot.phase === 'closed') {
        // Accepted, then closed the panel before it started: bow out.
        deps.send({ k: 'qt', id: event.id })
        return
      }
      const opponentId = event.a === self ? event.b : event.a
      const opponentName = event.a === self ? event.bName : event.aName
      if (snapshot.phase === 'countin' || snapshot.phase === 'playing') {
        live.round = null
        live.duelId = null
      }
      hold()
      live.chart = generateChart(event.seed, DUEL_BARS)
      live.round = null
      live.startBeat = Number.NaN
      live.duelId = event.id
      duelStartServerAt = event.at
      pendingStart = 'duel'
      update({
        phase: 'countin',
        mode: 'duel',
        opponent: { id: opponentId, name: opponentName },
        outgoing: null,
        invite: null,
        results: null,
        notice: null,
      })
      return
    }
    case 'sc': {
      if (live.duelId === event.id && snapshot.opponent?.id === event.from) {
        live.opponentScore = event.score
        live.opponentCombo = event.combo
      }
      return
    }
    case 'rs': {
      onResult(event, self)
      return
    }
  }
}

function onResult(event: Extract<DanceServerEvent, { k: 'rs' }>, self: string | null): void {
  const now = deps.now()
  if (event.winner !== '') {
    crownUntil.set(event.winner, now + CROWN_MS)
    syncCrowns()
  }

  const mine = self !== null && (event.a === self || event.b === self)
  // Someone else's dance-off, or one we already walked away from: just the
  // toast (and the crown above).
  if (!mine || live.duelId !== event.id) {
    maybeToast(event)
    return
  }

  const iAmA = event.a === self
  const myScore = iAmA ? event.aScore : event.bScore
  const theirScore = iAmA ? event.bScore : event.aScore
  const opponentName = iAmA ? event.bName : event.aName
  const outcome: DuelOutcome =
    event.winner === '' ? 'draw' : event.winner === self ? 'win' : 'lose'
  // A result while we are still dancing means the other dancer quit or left.
  const stillDancing = snapshot.phase === 'playing' || snapshot.phase === 'countin'
  const forfeit = outcome === 'win' && stillDancing

  if (stillDancing) finishRound(now)
  if (outcome === 'win') {
    deps.earn(DUEL_WIN_BONUS)
    deps.emote('cheer')
  }
  live.duelId = null
  const base = snapshot.results
  const results: RoundResults = {
    score: base?.score ?? myScore,
    maxCombo: base?.maxCombo ?? 0,
    perfect: base?.perfect ?? 0,
    good: base?.good ?? 0,
    miss: base?.miss ?? 0,
    accuracy: base?.accuracy ?? 0,
    tokens: (base?.tokens ?? 0) + (outcome === 'win' ? DUEL_WIN_BONUS : 0),
    best: base?.best ?? snapshot.best,
    newBest: base?.newBest ?? false,
    duel: { opponentName, opponentScore: theirScore, outcome, forfeit },
  }
  update({ phase: 'results', results })
  maybeToast(event)
}

function maybeToast(event: Extract<DanceServerEvent, { k: 'rs' }>): void {
  const self = deps.selfId()
  const near = (id: string): boolean => {
    if (id === self) return true
    const p = deps.positionOf(id)
    return p !== null && Math.hypot(p.x - localPose.x, p.z - localPose.z) <= TOAST_RANGE_M
  }
  if (!near(event.a) && !near(event.b)) return
  const text =
    event.winner === ''
      ? `${event.aName} and ${event.bName} drew a dance-off`
      : event.winner === event.a
        ? `👑 ${event.aName} won a dance-off against ${event.bName}`
        : `👑 ${event.bName} won a dance-off against ${event.aName}`
  toastUntil = deps.now() + TOAST_MS
  update({ toast: text })
}

function syncCrowns(): void {
  update({ crowns: Array.from(crownUntil.keys()) })
}

/* -------------------------------------------------------------- 4 Hz tick --- */

/**
 * Slow housekeeping: where the player is, who could be challenged, and
 * everything that expires. Called about four times a second by the scene.
 */
export function tickDanceGame(
  now: number,
  onFloor: boolean,
  candidate: { id: string; name: string } | null,
): void {
  const partial: { -readonly [K in keyof DanceSnapshot]?: DanceSnapshot[K] } = {}
  let changed = false
  if (onFloor !== snapshot.onFloor) {
    partial.onFloor = onFloor
    changed = true
  }
  const was = snapshot.candidate
  if ((was?.id ?? null) !== (candidate?.id ?? null) || (was?.name ?? null) !== (candidate?.name ?? null)) {
    partial.candidate = candidate === null ? null : { id: candidate.id, name: candidate.name }
    changed = true
  }
  if (snapshot.notice !== null && now > noticeUntil) {
    partial.notice = null
    changed = true
  }
  if (snapshot.toast !== null && now > toastUntil) {
    partial.toast = null
    changed = true
  }
  if (snapshot.invite !== null && now > inviteUntil) {
    partial.invite = null
    changed = true
  }
  if (snapshot.outgoing !== null && snapshot.outgoing.id === null && now > noticeUntil) {
    partial.outgoing = null
    changed = true
  }
  let crownsChanged = false
  for (const [id, until] of crownUntil) {
    if (now > until) {
      crownUntil.delete(id)
      crownsChanged = true
    }
  }
  if (crownsChanged) {
    partial.crowns = Array.from(crownUntil.keys())
    changed = true
  }
  if (changed) update(partial)
}

/** For tests: back to a fresh state. */
export function resetDanceGame(): void {
  unhold()
  live.round = null
  live.chart = null
  live.startBeat = Number.NaN
  live.duelId = null
  live.opponentScore = 0
  pendingStart = null
  crownUntil.clear()
  deps = defaultDeps
  snapshot = {
    phase: 'closed',
    mode: 'solo',
    best: readBest(),
    candidate: null,
    outgoing: null,
    invite: null,
    opponent: null,
    results: null,
    notice: null,
    toast: null,
    crowns: [],
    onFloor: false,
  }
  for (const listener of listeners) listener()
}

/* ------------------------------------------------------------ react door --- */

export function useDanceGame(): DanceSnapshot {
  return useSyncExternalStore(subscribeDanceGame, danceSnapshot, danceSnapshot)
}

function readOpen(): boolean {
  return snapshot.phase !== 'closed'
}

/** True while the panel is open; movement is paused for as long as it is. */
export function useDanceGameOpen(): boolean {
  return useSyncExternalStore(subscribeDanceGame, readOpen, readOpen)
}

/** Exposed for the overlay's timing hint. */
export const DANCE_GOOD_MS = GOOD_MS
