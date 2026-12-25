import { useEffect, useId, useState } from 'react'
import { useFirstMove } from '../hooks/useFirstMove'

/**
 * "How do I move?" — answered without being asked, once, then put away.
 *
 * WHY it opens itself on arrival: the single most common failure of a 3D page
 * is a visitor standing still because nothing told them W A S D does anything.
 * So the panel shows itself the first time someone enters the world and closes
 * itself on their first step, once they evidently have it. After that it is a
 * `?` inside the clock pill, and the fact that it has been seen is remembered —
 * a returning visitor is not lectured again.
 *
 * WHY the keyboard and touch lists are separate: telling a phone about Shift to
 * run, or a laptop about dragging with two thumbs, is worse than saying nothing.
 */

const SEEN_KEY = 'canarymas.controls.seen'

function alreadySeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === '1'
  } catch {
    // Private mode: the hint simply comes back next visit, which is harmless.
    return false
  }
}

function markSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, '1')
  } catch {
    /* nothing to do, and nothing worth telling anyone about */
  }
}


type Row = { keys: readonly string[]; what: string }

const KEYBOARD_ROWS: readonly Row[] = [
  { keys: ['W', 'A', 'S', 'D'], what: 'Walk' },
  { keys: ['Shift'], what: 'Run' },
  { keys: ['Drag'], what: 'Look around' },
  { keys: ['Scroll'], what: 'Zoom in and out' },
  { keys: ['V'], what: 'Hold to talk' },
  { keys: ['R'], what: 'Back to centre of this area' },
  { keys: ['H'], what: 'Back to start point' },
]

const TOUCH_ROWS: readonly Row[] = [
  { keys: ['Stick'], what: 'Walk — push to the edge to run' },
  { keys: ['Drag'], what: 'Look around' },
  { keys: ['Pinch'], what: 'Zoom in and out' },
  { keys: ['Hold'], what: 'Talk — the button by the mic' },
]

function Key({ children }: { children: string }) {
  return (
    <kbd className="rounded border border-white/20 bg-white/10 px-1.5 py-0.5 font-sans text-[0.6rem] leading-none font-medium text-white/85">
      {children}
    </kbd>
  )
}

export type ControlsHelpState = {
  open: boolean
  toggle: () => void
  panelId: string
  rows: readonly Row[]
}

/**
 * The controls card's state, split from its two pieces so the toggle can sit
 * inside the clock pill while the card drops below it.
 *
 * On a first visit the card opens by itself and closes on the visitor's first
 * step: once they are walking they have the controls. It used to close on an
 * 8 s timer, which could run out while the mic dialog was covering it, leaving
 * a first-timer who never saw it marked as having seen it.
 */
export function useControlsHelp(coarsePointer: boolean, active: boolean): ControlsHelpState {
  // Opened by itself on a first visit; closes itself on the first step.
  const [autoOpened] = useState(() => !alreadySeen())
  // Once the visitor uses the toggle, their choice wins.
  const [chosen, setChosen] = useState<boolean | null>(null)
  const panelId = useId()
  const moved = useFirstMove(active)
  const open = chosen ?? (autoOpened && !moved)

  useEffect(() => {
    if (autoOpened && moved) markSeen()
  }, [autoOpened, moved])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setChosen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  const toggle = () => {
    markSeen()
    setChosen(!open)
  }

  return { open, toggle, panelId, rows: coarsePointer ? TOUCH_ROWS : KEYBOARD_ROWS }
}

/** The "?" toggle. Sized to sit inside the clock pill. */
export function ControlsHelpButton({
  state,
  className = '',
}: {
  state: ControlsHelpState
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={state.toggle}
      aria-expanded={state.open}
      aria-controls={state.panelId}
      aria-label={state.open ? 'Hide the controls' : 'Show the controls'}
      title="Controls"
      className={`pointer-events-auto -my-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/15 text-[0.65rem] font-semibold text-white/70 transition outline-none hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-amber-300/80 pointer-coarse:-my-2.5 pointer-coarse:h-11 pointer-coarse:w-11 ${className}`}
    >
      <span aria-hidden="true">?</span>
    </button>
  )
}

/** The card itself, below the pill. */
export function ControlsHelpCard({ state }: { state: ControlsHelpState }) {
  if (!state.open) return null
  return (
    <dl
      id={state.panelId}
      className="pointer-events-auto grid grid-cols-[auto_1fr] items-center gap-x-2.5 gap-y-1.5 rounded-xl border border-white/15 bg-slate-950/70 px-3 py-2.5 text-white shadow-lg backdrop-blur-md motion-safe:animate-rise"
    >
      {state.rows.map((row) => (
        <div key={row.what} className="contents">
          <dt className="flex gap-1">
            {row.keys.map((key) => (
              <Key key={key}>{key}</Key>
            ))}
          </dt>
          <dd className="text-[0.68rem] leading-tight text-white/70">{row.what}</dd>
        </div>
      ))}
    </dl>
  )
}
