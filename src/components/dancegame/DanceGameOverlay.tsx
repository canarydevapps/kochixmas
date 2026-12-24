/**
 * The dance game's screen: a small DOM panel at the bottom, not 3D.
 *
 * React draws the panel's states (menu, count-in, results, invites, toasts),
 * which change a few times a round. The moving parts — markers, the beat
 * pulse, score and combo — are written straight into the DOM from the scene's
 * frame loop through `attachDanceView`, from tables of strings built once, so
 * a frame of play allocates nothing and re-renders nothing.
 *
 * Keys while open: J K L ; (or the arrow keys) hit the four lanes, Enter
 * starts, Escape quits. Movement is paused while the panel is open, so the
 * arrows are free. On touch, the four pads under the lanes.
 */

import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'

import {
  acceptInvite,
  attachDanceView,
  challenge,
  closeDanceGame,
  danceSnapshot,
  declineInvite,
  pressLane,
  quitRound,
  startSoloRound,
  useDanceGame,
  type DanceLive,
  type DanceSnapshot,
  type RoundResults,
} from '../../world/dancegame/controller'
import { MARK_GOOD, MARK_MISS, MARK_PERFECT, multiplier } from '../../world/dancegame/scoring'

/* ------------------------------------------------------------- constants --- */

const LANE_KEYS = ['J', 'K', 'L', ';'] as const
const LANE_CODES: Readonly<Record<string, number>> = {
  KeyJ: 0,
  KeyK: 1,
  KeyL: 2,
  Semicolon: 3,
  ArrowLeft: 0,
  ArrowDown: 1,
  ArrowUp: 2,
  ArrowRight: 3,
}
const ARROWS = ['←', '↓', '↑', '→'] as const

/** Highway geometry, px. Markers appear LOOKAHEAD beats before the line. */
const HIGHWAY_H = 176
const HIT_Y = 144
const LOOKAHEAD_BEATS = 3
const PX_PER_BEAT = HIT_Y / LOOKAHEAD_BEATS
const NOTE_H = 14
const POOL = 28
/** A missed marker keeps falling this far past the line before it is hidden. */
const TAIL_BEATS = (HIGHWAY_H - HIT_Y + NOTE_H) / PX_PER_BEAT

/* String tables, built once, so the frame loop never builds a string. */
const Y_MIN = -NOTE_H - 4
const Y_MAX = HIGHWAY_H + 4
const TRANSLATE: string[] = []
for (let y = Y_MIN; y <= Y_MAX; y++) TRANSLATE.push(`translate3d(0,${y}px,0)`)
const OPACITY: string[] = []
for (let i = 0; i <= 20; i++) OPACITY.push(String(i / 20))
const SCALE_X: string[] = []
for (let i = 0; i <= 100; i++) SCALE_X.push(`scaleX(${i / 100})`)
const LANE_LEFT = ['0%', '25%', '50%', '75%'] as const
const LANE_DATA = ['0', '1', '2', '3'] as const
const JUDGE_TEXT = ['', 'Perfect', 'Good', 'Miss'] as const
const JUDGE_DATA = ['', 'perfect', 'good', 'miss'] as const
const COUNT_TEXT = ['Go!', '1', '2', '3', '4'] as const
const MARK_TO_JUDGE: Readonly<Record<number, number>> = {
  [MARK_PERFECT]: 1,
  [MARK_GOOD]: 2,
  [MARK_MISS]: 3,
}

const nf = new Intl.NumberFormat('en-IN')

/* ------------------------------------------------------------- the view --- */

type Refs = {
  notes: (HTMLDivElement | null)[]
  pads: (HTMLButtonElement | null)[]
  dots: (HTMLSpanElement | null)[]
  hitLine: HTMLDivElement | null
  count: HTMLDivElement | null
  judge: HTMLDivElement | null
  score: HTMLSpanElement | null
  combo: HTMLSpanElement | null
  mult: HTMLSpanElement | null
  progress: HTMLDivElement | null
  opponent: HTMLSpanElement | null
}

/** What was last written, so each frame writes only what changed. */
type Written = {
  noteLane: Int8Array
  noteY: Int16Array
  noteShown: Uint8Array
  noteMiss: Uint8Array
  padOn: Uint8Array
  dot: number
  hit: number
  count: number
  judgements: number
  judgeAt: number
  judgeOpacity: number
  score: number
  combo: number
  mult: number
  progress: number
  opponent: number
}

function freshWritten(): Written {
  return {
    noteLane: new Int8Array(POOL).fill(-1),
    noteY: new Int16Array(POOL).fill(-9999),
    noteShown: new Uint8Array(POOL),
    noteMiss: new Uint8Array(POOL),
    padOn: new Uint8Array(4),
    dot: -1,
    hit: -1,
    count: -2,
    judgements: -1,
    judgeAt: 0,
    judgeOpacity: -1,
    score: -1,
    combo: -1,
    mult: -1,
    progress: -1,
    opponent: -1,
  }
}

function renderInto(refs: Refs, w: Written, game: DanceLive, now: number): void {
  const round = game.round
  const rel = round === null ? -99 : game.rel

  // ---- markers
  let used = 0
  if (round !== null) {
    const notes = round.chart.notes
    const marks = round.marks
    const from = Math.max(0, round.cursor - 8)
    for (let i = from; i < notes.length && used < POOL; i++) {
      const note = notes[i]
      const ahead = note.beat - rel
      if (ahead > LOOKAHEAD_BEATS + 0.3) break
      if (ahead < -TAIL_BEATS) continue
      const mark = marks[i]
      if (mark === MARK_PERFECT || mark === MARK_GOOD) continue
      const el = refs.notes[used]
      if (el !== null && el !== undefined) {
        let y = Math.round(HIT_Y - ahead * PX_PER_BEAT - NOTE_H / 2)
        if (y < Y_MIN) y = Y_MIN
        else if (y > Y_MAX) y = Y_MAX
        if (w.noteY[used] !== y) {
          el.style.transform = TRANSLATE[y - Y_MIN]
          w.noteY[used] = y
        }
        if (w.noteLane[used] !== note.lane) {
          el.style.left = LANE_LEFT[note.lane]
          el.dataset.lane = LANE_DATA[note.lane]
          w.noteLane[used] = note.lane
        }
        const miss = mark === MARK_MISS ? 1 : 0
        if (w.noteMiss[used] !== miss) {
          el.dataset.miss = miss === 1 ? '1' : '0'
          w.noteMiss[used] = miss
        }
        if (w.noteShown[used] !== 1) {
          el.style.visibility = 'visible'
          w.noteShown[used] = 1
        }
      }
      used++
    }
  }
  for (let i = used; i < POOL; i++) {
    if (w.noteShown[i] === 0) continue
    const el = refs.notes[i]
    if (el !== null && el !== undefined) el.style.visibility = 'hidden'
    w.noteShown[i] = 0
  }

  // ---- the visual beat: the hit line breathes on every kick, a dot per beat
  const fall = 1 - game.beatPhase
  const punch = fall * fall * fall
  const hit = Math.round((0.35 + 0.65 * punch) * 20)
  if (hit !== w.hit && refs.hitLine !== null) {
    refs.hitLine.style.opacity = OPACITY[hit]
    w.hit = hit
  }
  if (game.beatInBar !== w.dot) {
    for (let i = 0; i < 4; i++) {
      const dot = refs.dots[i]
      if (dot !== null && dot !== undefined) dot.dataset.on = i === game.beatInBar ? '1' : '0'
    }
    w.dot = game.beatInBar
  }

  // ---- pads light when pressed
  for (let i = 0; i < 4; i++) {
    const on = now - game.laneFlashAt[i] < 110 ? 1 : 0
    if (on === w.padOn[i]) continue
    const pad = refs.pads[i]
    if (pad !== null && pad !== undefined) pad.dataset.on = on === 1 ? '1' : '0'
    w.padOn[i] = on
  }

  // ---- count-in
  let count = -1
  if (round !== null && rel < 0) {
    const n = Math.ceil(-rel)
    count = n <= 4 ? n : 5
  } else if (round !== null && rel < 1) {
    count = 0
  }
  if (count !== w.count && refs.count !== null) {
    refs.count.textContent = count < 0 ? '' : count === 5 ? 'Get ready' : COUNT_TEXT[count]
    w.count = count
  }

  if (round === null) return

  // ---- judgement
  if (round.judgements !== w.judgements) {
    w.judgements = round.judgements
    w.judgeAt = now
    const kind = round.lastNote >= 0 ? (MARK_TO_JUDGE[round.marks[round.lastNote]] ?? 0) : 0
    if (refs.judge !== null) {
      refs.judge.textContent = JUDGE_TEXT[kind]
      refs.judge.dataset.kind = JUDGE_DATA[kind]
    }
  }
  const age = now - w.judgeAt
  const fade = age > 700 ? 0 : Math.round((1 - age / 700) * 20)
  if (fade !== w.judgeOpacity && refs.judge !== null) {
    refs.judge.style.opacity = OPACITY[fade]
    w.judgeOpacity = fade
  }

  // ---- numbers: only on change, so the string is built once per change
  const s = round.score
  if (s.score !== w.score && refs.score !== null) {
    refs.score.textContent = nf.format(s.score)
    w.score = s.score
  }
  if (s.combo !== w.combo && refs.combo !== null) {
    refs.combo.textContent = s.combo >= 2 ? `${s.combo} in a row` : ''
    w.combo = s.combo
  }
  const mult = multiplier(s.combo)
  if (mult !== w.mult && refs.mult !== null) {
    refs.mult.textContent = mult > 1 ? `x${mult}` : ''
    w.mult = mult
  }
  const progress = Math.max(0, Math.min(100, Math.round((rel / round.chart.lengthBeats) * 100)))
  if (progress !== w.progress && refs.progress !== null) {
    refs.progress.style.transform = SCALE_X[progress]
    w.progress = progress
  }
  if (game.opponentScore !== w.opponent && refs.opponent !== null) {
    refs.opponent.textContent = nf.format(game.opponentScore)
    w.opponent = game.opponentScore
  }
}

/* -------------------------------------------------------------- the panel --- */

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

export default function DanceGameOverlay({ inWorld }: { inWorld: boolean }) {
  const snap = useDanceGame()
  const open = inWorld && snap.phase !== 'closed'

  useEffect(() => {
    if (!inWorld && danceSnapshot().phase !== 'closed') closeDanceGame()
  }, [inWorld])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (isTyping(event.target)) return
      const phase = danceSnapshot().phase
      if (event.code === 'Escape') {
        quitRound()
        event.preventDefault()
        return
      }
      const lane = LANE_CODES[event.code]
      if (lane !== undefined) {
        if (phase === 'countin' || phase === 'playing') {
          if (!event.repeat) pressLane(lane, event.timeStamp)
          event.preventDefault()
        }
        return
      }
      if (event.code === 'Enter' || event.code === 'NumpadEnter') {
        // A focused button answers Enter itself.
        if (event.target instanceof HTMLButtonElement) return
        if (phase === 'menu' || phase === 'results') {
          startSoloRound()
          event.preventDefault()
        }
      }
    }
    // Capture, so the lane keys are judged before anything else sees them.
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open])

  if (!inWorld) return null

  return (
    <>
      {snap.toast !== null && <Toast text={snap.toast} />}
      {!open && snap.invite !== null && (
        <div className="pointer-events-none absolute inset-x-0 bottom-40 z-30 flex justify-center px-4 sm:bottom-44">
          <InviteCard name={snap.invite.name} />
        </div>
      )}
      {open && <Panel snap={snap} />}
      <p className="sr-only" aria-live="polite">
        {announce(snap)}
      </p>
    </>
  )
}

function announce(snap: DanceSnapshot): string {
  if (snap.invite !== null) return `${snap.invite.name} challenges you to a dance-off.`
  switch (snap.phase) {
    case 'countin':
      return snap.mode === 'duel' ? `Dance-off with ${snap.opponent?.name ?? ''}. Get ready.` : 'Get ready.'
    case 'playing':
      return 'Go.'
    case 'waiting':
      return 'Waiting for the other score.'
    case 'results':
      return snap.results === null ? '' : resultLine(snap.results)
    default:
      return snap.notice ?? ''
  }
}

function resultLine(r: RoundResults): string {
  const duel =
    r.duel === null
      ? ''
      : r.duel.outcome === 'win'
        ? 'You win. '
        : r.duel.outcome === 'lose'
          ? `${r.duel.opponentName} wins. `
          : r.duel.outcome === 'draw'
            ? 'A draw. '
            : ''
  return `${duel}Score ${nf.format(r.score)}. ${r.tokens} tokens.${r.newBest ? ' New best.' : ''}`
}

const panelClass =
  'pointer-events-auto w-full max-w-sm rounded-2xl bg-slate-950/85 p-3 text-white shadow-lg ring-1 ring-white/10 backdrop-blur-md motion-safe:animate-rise'
const primaryButton =
  'rounded-full bg-amber-300 px-4 py-2 text-sm font-semibold text-stone-900 shadow transition hover:bg-amber-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white active:scale-95 pointer-coarse:min-h-11'
const quietButton =
  'rounded-full px-3 py-2 text-sm font-medium text-white/80 ring-1 ring-white/20 transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 active:scale-95 pointer-coarse:min-h-11'

function Kbd({ children }: { children: string }) {
  return (
    <kbd className="rounded border border-white/20 bg-white/10 px-1.5 py-0.5 font-sans text-[0.65rem] leading-none font-medium text-white/85">
      {children}
    </kbd>
  )
}

function Panel({ snap }: { snap: DanceSnapshot }) {
  const playing = snap.phase === 'countin' || snap.phase === 'playing' || snap.phase === 'waiting'
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex justify-center px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:pb-[calc(6.5rem+env(safe-area-inset-bottom))]">
      <section className={panelClass} aria-label="Dance game">
        {snap.invite !== null && <InviteCard name={snap.invite.name} inline />}
        {playing ? <Playfield snap={snap} /> : snap.phase === 'results' ? <Results snap={snap} /> : <Menu snap={snap} />}
      </section>
    </div>
  )
}

function Menu({ snap }: { snap: DanceSnapshot }) {
  const waiting = snap.outgoing !== null
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-semibold text-amber-200">Dance game</h2>
        {snap.best > 0 && <span className="text-xs text-white/60">Best {nf.format(snap.best)}</span>}
      </div>
      <p className="mt-1 text-xs leading-snug text-white/75">
        Hit each marker as it reaches the line, on the beat. Keys <Kbd>J</Kbd> <Kbd>K</Kbd> <Kbd>L</Kbd>{' '}
        <Kbd>;</Kbd> or the arrows. On a phone, tap the pads.
      </p>
      {snap.notice !== null && <p className="mt-2 text-xs text-amber-100">{snap.notice}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className={primaryButton} onClick={startSoloRound}>
          Start <span className="ml-1 text-[0.6rem] opacity-70">Enter</span>
        </button>
        {snap.candidate !== null && (
          <button
            type="button"
            className={quietButton}
            onClick={challenge}
            aria-disabled={waiting}
            disabled={waiting}
          >
            Challenge {snap.candidate.name}
          </button>
        )}
        <button type="button" className={`${quietButton} ml-auto`} onClick={closeDanceGame}>
          Close <span className="ml-1 text-[0.6rem] opacity-60">Esc</span>
        </button>
      </div>
    </div>
  )
}

function Results({ snap }: { snap: DanceSnapshot }) {
  const r = snap.results
  if (r === null) return null
  const duel = r.duel
  const headline =
    duel === null
      ? r.newBest
        ? 'New best!'
        : 'Round over'
      : duel.outcome === 'win'
        ? duel.forfeit
          ? `You win 👑 — ${duel.opponentName} left`
          : 'You win! 👑'
        : duel.outcome === 'lose'
          ? `${duel.opponentName} wins`
          : duel.outcome === 'draw'
            ? 'A draw!'
            : 'Dance-off over'
  return (
    <div>
      <h2 className="text-base font-semibold text-amber-200">{headline}</h2>
      {duel !== null ? (
        <p className="mt-1 text-sm">
          You <b className="tabular-nums">{nf.format(r.score)}</b>
          <span className="mx-2 text-white/40">vs</span>
          {duel.opponentName} <b className="tabular-nums">{nf.format(duel.opponentScore)}</b>
        </p>
      ) : (
        <p className="mt-1 text-sm">
          Score <b className="tabular-nums">{nf.format(r.score)}</b>
          <span className="ml-2 text-xs text-white/60">Best {nf.format(r.best)}</span>
        </p>
      )}
      <p className="mt-1 text-xs text-white/70">
        Perfect {r.perfect} · Good {r.good} · Miss {r.miss} · Longest run {r.maxCombo} · {r.accuracy}%
      </p>
      <p className="mt-1 text-xs font-semibold text-amber-100">
        {r.tokens > 0 ? `+${r.tokens} tokens` : 'No tokens this time'}
      </p>
      {snap.notice !== null && <p className="mt-1 text-xs text-amber-100">{snap.notice}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className={primaryButton} onClick={startSoloRound}>
          Play again <span className="ml-1 text-[0.6rem] opacity-70">Enter</span>
        </button>
        {snap.candidate !== null && (
          <button
            type="button"
            className={quietButton}
            onClick={challenge}
            disabled={snap.outgoing !== null}
          >
            Challenge {snap.candidate.name}
          </button>
        )}
        <button type="button" className={`${quietButton} ml-auto`} onClick={closeDanceGame}>
          Close <span className="ml-1 text-[0.6rem] opacity-60">Esc</span>
        </button>
      </div>
    </div>
  )
}

function Playfield({ snap }: { snap: DanceSnapshot }) {
  const refs = useRef<Refs>({
    notes: [],
    pads: [],
    dots: [],
    hitLine: null,
    count: null,
    judge: null,
    score: null,
    combo: null,
    mult: null,
    progress: null,
    opponent: null,
  })

  useEffect(() => {
    const written = freshWritten()
    const target = refs.current
    return attachDanceView({ render: (game, now) => renderInto(target, written, game, now) })
  }, [])

  const duel = snap.mode === 'duel'
  const onPad = (lane: number) => (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault()
    pressLane(lane, event.timeStamp)
  }

  return (
    <div>
      <div className="mb-2 flex items-center gap-2 text-xs">
        <span className="font-semibold text-amber-200">{duel ? 'You' : 'Score'}</span>
        <span ref={(el) => void (refs.current.score = el)} className="text-sm font-bold tabular-nums">
          0
        </span>
        <span ref={(el) => void (refs.current.mult = el)} className="font-semibold text-fuchsia-300" />
        <span ref={(el) => void (refs.current.combo = el)} className="text-white/70" />
        {duel && (
          <span className="ml-auto flex items-center gap-1.5">
            <span className="max-w-[6rem] truncate text-white/70">{snap.opponent?.name}</span>
            <span ref={(el) => void (refs.current.opponent = el)} className="text-sm font-bold tabular-nums">
              0
            </span>
          </span>
        )}
        {!duel && (
          <span className="ml-auto text-white/50">
            <Kbd>Esc</Kbd> quit
          </span>
        )}
      </div>

      <div
        className="relative w-full overflow-hidden rounded-xl bg-black/45 ring-1 ring-white/10"
        style={{ height: HIGHWAY_H }}
        aria-hidden
      >
        {/* Lane guides */}
        <div className="absolute inset-y-0 left-1/4 w-px bg-white/10" />
        <div className="absolute inset-y-0 left-1/2 w-px bg-white/10" />
        <div className="absolute inset-y-0 left-3/4 w-px bg-white/10" />
        {/* The hit line: pulses on every beat, so the game reads with no sound. */}
        <div
          ref={(el) => void (refs.current.hitLine = el)}
          className="absolute inset-x-1 h-1 rounded-full bg-amber-300 shadow-[0_0_12px_rgba(252,211,77,0.9)]"
          style={{ top: HIT_Y - 2 }}
        />
        {Array.from({ length: POOL }, (_, i) => (
          <div
            key={i}
            ref={(el) => void (refs.current.notes[i] = el)}
            className="group absolute top-0 w-1/4 px-1.5 data-[miss=1]:opacity-25"
            style={{ height: NOTE_H, visibility: 'hidden', willChange: 'transform' }}
          >
            <div className="h-full rounded-full shadow group-data-[lane=0]:bg-pink-400 group-data-[lane=1]:bg-sky-400 group-data-[lane=2]:bg-lime-400 group-data-[lane=3]:bg-amber-300" />
          </div>
        ))}
        <div
          ref={(el) => void (refs.current.count = el)}
          className="pointer-events-none absolute inset-x-0 top-10 text-center text-3xl font-black text-white drop-shadow"
        />
        <div
          ref={(el) => void (refs.current.judge = el)}
          className="pointer-events-none absolute inset-x-0 text-center text-sm font-bold tracking-wide data-[kind=good]:text-sky-300 data-[kind=miss]:text-white/60 data-[kind=perfect]:text-amber-200"
          style={{ top: HIT_Y - 30, opacity: 0 }}
        />
        {/* Beat of the bar, 1-4 */}
        <div className="absolute top-2 right-2 flex gap-1">
          {[0, 1, 2, 3].map((i) => (
            <span
              key={i}
              ref={(el) => void (refs.current.dots[i] = el)}
              className="block h-1.5 w-1.5 rounded-full bg-white/25 data-[on=1]:bg-amber-300"
            />
          ))}
        </div>
        <div className="absolute inset-x-0 bottom-0 h-0.5 bg-white/10">
          <div
            ref={(el) => void (refs.current.progress = el)}
            className="h-full origin-left bg-amber-300/70"
            style={{ transform: 'scaleX(0)' }}
          />
        </div>
      </div>

      {/* Pads: tap on a phone, and they light under the keys on a keyboard. */}
      <div className="mt-2 grid grid-cols-4 gap-1.5" aria-hidden>
        {[0, 1, 2, 3].map((lane) => (
          <button
            key={lane}
            type="button"
            tabIndex={-1}
            ref={(el) => void (refs.current.pads[lane] = el)}
            onPointerDown={onPad(lane)}
            onContextMenu={(event) => event.preventDefault()}
            className="flex h-12 touch-none flex-col items-center justify-center rounded-xl bg-white/10 text-sm font-bold text-white/85 select-none data-[on=1]:bg-amber-300 data-[on=1]:text-stone-900 pointer-coarse:h-16"
          >
            {LANE_KEYS[lane]}
            <span className="text-[0.6rem] font-normal opacity-60">{ARROWS[lane]}</span>
          </button>
        ))}
      </div>

      {snap.phase === 'waiting' && (
        <p className="mt-2 text-center text-xs text-white/70">Waiting for {snap.opponent?.name ?? 'the other'}'s score…</p>
      )}
      {duel && snap.phase !== 'waiting' && (
        <p className="mt-1 text-center text-[0.65rem] text-white/45">
          Dance-off · <Kbd>Esc</Kbd> to give up
        </p>
      )}
    </div>
  )
}

function InviteCard({ name, inline = false }: { name: string; inline?: boolean }) {
  return (
    <div
      className={
        inline
          ? 'mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-fuchsia-500/20 p-2 ring-1 ring-fuchsia-300/30'
          : 'pointer-events-auto flex max-w-sm flex-wrap items-center gap-2 rounded-2xl bg-slate-950/85 p-3 text-white shadow-lg ring-1 ring-fuchsia-300/30 backdrop-blur-md motion-safe:animate-rise'
      }
      role="group"
      aria-label="Dance-off challenge"
    >
      <p className="w-full text-sm">
        <b>{name}</b> challenges you to a dance-off
      </p>
      <button type="button" className={primaryButton} onClick={acceptInvite}>
        Accept
      </button>
      <button type="button" className={quietButton} onClick={declineInvite}>
        Not now
      </button>
    </div>
  )
}

function Toast({ text }: { text: string }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-20 z-30 flex justify-center px-4 sm:top-24">
      <div className="rounded-full bg-slate-950/80 px-4 py-2 text-sm font-medium text-white shadow-lg ring-1 ring-amber-300/40 backdrop-blur-md motion-safe:animate-rise">
        {text}
      </div>
    </div>
  )
}
