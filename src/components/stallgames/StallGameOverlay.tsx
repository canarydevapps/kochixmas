/**
 * The stall games' screen: walk up to a booth, press E, play a quick round in
 * a small canvas over the world, collect your prize.
 *
 * WHY AN OVERLAY AND NOT A CAMERA MOVE. The third-person controller has no
 * exported way to hand its camera over or to pause movement, and those files
 * belong to someone else. So the game is a DOM dialog with its own canvas;
 * while it is open it
 *   - holds the shared "press E" prompt (`holdInteractions`),
 *   - swallows every key before the world sees it (a capture-phase listener
 *     on window) and drops any held movement key (`resetAvatarInput`), so the
 *     avatar stands still at the booth,
 *   - covers the canvas, so mouse and touch cannot orbit the camera or work
 *     the thumbstick.
 * Gamepad sticks are polled by the controller every frame and are NOT paused.
 *
 * Also owns the two "press E" spots, and the prize toast after a round.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { resetAvatarInput } from '../../avatar/useAvatarInput'
import { holdInteractions, registerInteraction } from '../../world/interact/registry'
import { subscribeWallet, walletState } from '../../world/tokens/wallet'
import { BOOTHS, GAME_COST, PLAY_RADIUS, type StallGameId } from '../../world/stallgames/config'
import { awardRound, bestScore, canAfford, payForRound, prizeFor, recordScore, MAX_SCORE } from '../../world/stallgames/prizes'
import { RINGS_PER_ROUND } from '../../world/stallgames/ringToss'
import { SHOTS_PER_ROUND } from '../../world/stallgames/balloonShoot'
import { playJingle } from '../../world/stallgames/sounds'
import { openStallGame, setOpenStallGame, subscribeStallGame } from '../../world/stallgames/store'
import BalloonGame from './BalloonGame'
import RingTossGame from './RingTossGame'
import type { GameHandle } from './gameTypes'

const TITLE: Record<StallGameId, string> = { ringtoss: 'Ring toss', balloons: 'Balloon shoot' }
const LABEL: Record<StallGameId, string> = {
  ringtoss: `Play ring toss (${GAME_COST} tokens)`,
  balloons: `Play balloon shoot (${GAME_COST} tokens)`,
}
const HOW: Record<StallGameId, string> = {
  ringtoss: 'Aim with the mouse or a finger. Hold to build power, let go to throw. Back bottles score more.',
  balloons: 'Aim and click to fire. On touch, drag to aim and lift to fire. Gold balloons score 3.',
}
const LEFT_WORD: Record<StallGameId, string> = { ringtoss: 'Rings', balloons: 'Shots' }
const TOAST_MS = 4200

type Result = { score: number; tokens: number; line: string; emoji: string; best: number; newBest: boolean }
type Phase = { kind: 'playing'; round: number } | { kind: 'result'; result: Result } | { kind: 'broke' }

const wallet = () => walletState().balance

/** Start a round: pay, or report that the player cannot. */
function begin(game: StallGameId): Phase {
  setOpenStallGame(game)
  return payForRound() ? { kind: 'playing', round: Date.now() } : { kind: 'broke' }
}

export default function StallGameOverlay({ inWorld }: { inWorld: boolean }) {
  const open = useSyncExternalStore(subscribeStallGame, openStallGame, openStallGame)
  const balance = useSyncExternalStore(subscribeWallet, wallet, wallet)
  const [phase, setPhase] = useState<Phase>({ kind: 'broke' })
  const [hud, setHud] = useState({ score: 0, left: 0, clock: 0 })
  const [said, setSaid] = useState('')
  const [toast, setToast] = useState<string | null>(null)
  const handle = useRef<GameHandle | null>(null)
  const dialog = useRef<HTMLDivElement>(null)

  // The two "press E" spots, at the counters.
  useEffect(() => {
    if (!inWorld) return
    const offs = BOOTHS.map((booth) =>
      registerInteraction({
        id: `stallgames-${booth.id}`,
        x: booth.playX,
        z: booth.playZ,
        radius: PLAY_RADIUS,
        label: LABEL[booth.id],
        enabled: () => openStallGame() === null,
        onUse: () => {
          setToast(null)
          setHud({ score: 0, left: 0, clock: 0 })
          setPhase(begin(booth.id))
        },
      }),
    )
    return () => {
      for (const off of offs) off()
    }
  }, [inWorld])

  // Leaving the world closes the game.
  useEffect(() => {
    if (!inWorld) setOpenStallGame(null)
  }, [inWorld])

  const close = useCallback(() => {
    handle.current = null
    setOpenStallGame(null)
  }, [])

  const finish = useCallback((game: StallGameId, score: number): Result => {
    const tokens = awardRound(game, score)
    const newBest = recordScore(game, score)
    const prize = prizeFor(game, score)
    if (tokens > 0) playJingle()
    return { score, tokens, line: prize.line, emoji: prize.emoji, best: bestScore(game), newBest }
  }, [])

  const quit = useCallback(() => {
    if (open && phase.kind === 'playing') {
      // Quitting mid-round still pays for what you scored.
      const result = finish(open, handle.current?.score() ?? 0)
      setToast(`${result.emoji} ${result.line}${result.tokens > 0 ? ` +${result.tokens} tokens` : ''}`)
    } else if (open && phase.kind === 'result') {
      const r = phase.result
      if (r.tokens > 0) setToast(`${r.emoji} ${r.line} +${r.tokens} tokens`)
    }
    close()
  }, [open, phase, finish, close])

  // While open: hold the E prompt, freeze the avatar, and take the keyboard.
  const quitRef = useRef(quit)
  useEffect(() => {
    quitRef.current = quit
  })
  useEffect(() => {
    if (!open) return
    const release = holdInteractions()
    resetAvatarInput()
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const onKeyDown = (event: KeyboardEvent) => {
      // Nothing behind the dialog (walking, emotes, passport, photo) sees a key.
      event.stopPropagation()
      if (event.code === 'Escape') {
        event.preventDefault()
        quitRef.current()
        return
      }
      if (event.code === 'Tab') return
      const target = event.target
      if (target instanceof HTMLButtonElement) return
      if (handle.current?.keyDown(event)) event.preventDefault()
    }
    const onKeyUp = (event: KeyboardEvent) => {
      const target = event.target
      if (!(target instanceof HTMLButtonElement)) handle.current?.keyUp(event)
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      resetAvatarInput()
      release()
      previous?.focus?.()
    }
  }, [open])

  // Focus the game (or the first button) whenever the phase changes.
  useEffect(() => {
    if (!open) return
    const root = dialog.current
    const target = root?.querySelector<HTMLElement>(phase.kind === 'playing' ? 'canvas' : '[data-autofocus]')
    target?.focus()
  }, [open, phase])

  // The toast goes by itself.
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), TOAST_MS)
    return () => window.clearTimeout(timer)
  }, [toast])

  const onHud = useCallback((score: number, left: number) => setHud((h) => ({ ...h, score, left })), [])
  const onClock = useCallback((clock: number) => setHud((h) => ({ ...h, clock })), [])
  const onEnd = useCallback(
    (score: number) => {
      if (!open) return
      setPhase({ kind: 'result', result: finish(open, score) })
    },
    [open, finish],
  )

  if (!inWorld) return null

  if (!open) {
    return toast ? (
      <div className="pointer-events-none absolute inset-x-0 bottom-40 z-20 flex justify-center px-4 sm:bottom-44">
        <p
          role="status"
          className="rounded-2xl border border-amber-200/40 bg-slate-950/75 px-4 py-2 text-sm font-semibold text-amber-100 shadow-lg backdrop-blur-md"
        >
          {toast}
        </p>
      </div>
    ) : null
  }

  const title = TITLE[open]
  const best = bestScore(open)

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-slate-950/55 p-3 backdrop-blur-[2px]">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="stallgame-title"
        className="flex max-h-full w-full max-w-[680px] flex-col gap-2 overflow-auto rounded-2xl border border-amber-200/40 bg-slate-950/85 p-3 text-stone-100 shadow-2xl sm:p-4"
      >
        <div className="flex items-center gap-3">
          <h2 id="stallgame-title" className="text-base font-semibold text-amber-200">
            {title}
          </h2>
          {phase.kind === 'playing' && (
            <p className="flex gap-3 text-xs text-stone-300 tabular-nums" aria-hidden="true">
              <span>Score {hud.score}</span>
              <span>
                {LEFT_WORD[open]} {hud.left}
              </span>
              <span>{hud.clock}s</span>
            </p>
          )}
          <span className="ml-auto text-xs text-stone-400 tabular-nums">{balance} tokens</span>
          <button
            type="button"
            onClick={quit}
            className="rounded-full border border-white/15 px-3 py-1 text-xs font-medium text-stone-200 transition hover:border-white/35 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            {phase.kind === 'playing' ? 'Quit' : 'Close'}
            <span className="ml-1.5 text-[0.65rem] text-stone-400">Esc</span>
          </button>
        </div>

        {phase.kind === 'playing' &&
          (open === 'ringtoss' ? (
            <RingTossGame
              key={phase.round}
              handleRef={handle}
              onHud={onHud}
              onClock={onClock}
              onAnnounce={setSaid}
              onEnd={onEnd}
            />
          ) : (
            <BalloonGame
              key={phase.round}
              handleRef={handle}
              onHud={onHud}
              onClock={onClock}
              onAnnounce={setSaid}
              onEnd={onEnd}
            />
          ))}

        {phase.kind === 'playing' && <p className="text-xs text-stone-400">{HOW[open]}</p>}

        {phase.kind === 'result' && (
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <p className="text-4xl" aria-hidden="true">
              {phase.result.emoji}
            </p>
            <p className="text-lg font-semibold text-amber-100">{phase.result.line}</p>
            <p className="text-sm text-stone-300 tabular-nums">
              You scored {phase.result.score} of {MAX_SCORE[open]}
              {phase.result.tokens > 0 ? `, and won ${phase.result.tokens} tokens.` : '.'}
            </p>
            <p className="text-xs text-stone-400 tabular-nums">
              {phase.result.newBest ? 'A new best score!' : `Your best: ${best}`}
            </p>
            <div className="mt-2 flex gap-2">
              <PlayButton
                game={open}
                autofocus
                onPlay={() => {
                  setHud({ score: 0, left: open === 'ringtoss' ? RINGS_PER_ROUND : SHOTS_PER_ROUND, clock: 0 })
                  setPhase(begin(open))
                }}
                disabled={!canAfford(balance)}
              />
              <button
                type="button"
                data-autofocus={canAfford(balance) ? undefined : true}
                onClick={quit}
                className="rounded-full border border-white/15 px-4 py-2 text-sm font-medium text-stone-200 transition hover:border-white/35 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                Done
              </button>
            </div>
            {!canAfford(balance) && <p className="text-xs text-stone-400">Not enough tokens for another round.</p>}
          </div>
        )}

        {phase.kind === 'broke' && (
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <p className="text-lg font-semibold text-amber-100">Not enough tokens</p>
            <p className="text-sm text-stone-300 tabular-nums">
              A round costs {GAME_COST} tokens. You have {balance}.
            </p>
            <p className="text-xs text-stone-400">Earn tokens by collecting passport stamps and finding stars.</p>
            <button
              type="button"
              data-autofocus
              onClick={quit}
              className="mt-2 rounded-full bg-amber-300 px-5 py-2 text-sm font-semibold text-stone-900 shadow-lg transition hover:bg-amber-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              OK
            </button>
          </div>
        )}

        <p className="sr-only" aria-live="polite">
          {phase.kind === 'playing' ? said : ''}
        </p>
        {phase.kind === 'playing' && best > 0 && <p className="sr-only">Your best score is {best}.</p>}
      </div>
    </div>
  )
}

function PlayButton({
  game,
  onPlay,
  disabled,
  autofocus,
}: {
  game: StallGameId
  onPlay: () => void
  disabled: boolean
  autofocus?: boolean
}) {
  return (
    <button
      type="button"
      data-autofocus={autofocus && !disabled ? true : undefined}
      onClick={onPlay}
      disabled={disabled}
      className="rounded-full bg-amber-300 px-5 py-2 text-sm font-semibold text-stone-900 shadow-lg transition hover:bg-amber-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
    >
      Play again ({GAME_COST} tokens)
      <span className="sr-only"> of {TITLE[game]}</span>
    </button>
  )
}
