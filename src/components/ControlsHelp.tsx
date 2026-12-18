import { useEffect, useId, useRef, useState } from 'react'

/**
 * "How do I move?" — answered without being asked, once, then put away.
 *
 * WHY it opens itself on arrival: the single most common failure of a 3D page
 * is a visitor standing still because nothing told them W A S D does anything.
 * So the panel shows itself the first time someone enters the world and closes
 * itself eight seconds later, which is long enough to read four lines and short
 * enough not to be furniture. After that it is a `?` button, and the fact that
 * it has been seen is remembered — a returning visitor is not lectured again.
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

/** Long enough to read, short enough not to be in the way while walking. */
const AUTO_CLOSE_MS = 8000

type Row = { keys: readonly string[]; what: string }

const KEYBOARD_ROWS: readonly Row[] = [
  { keys: ['W', 'A', 'S', 'D'], what: 'Walk' },
  { keys: ['Shift'], what: 'Run' },
  { keys: ['Drag'], what: 'Look around' },
  { keys: ['Scroll'], what: 'Zoom in and out' },
  { keys: ['V'], what: 'Hold to talk' },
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

export default function ControlsHelp({ coarsePointer }: { coarsePointer: boolean }) {
  // One read of storage, before first paint, so a returning visitor never sees
  // the panel flash open and shut.
  const [open, setOpen] = useState(() => !alreadySeen())
  const panelId = useId()
  const closeTimer = useRef<number | null>(null)
  /*
   * Whether we opened ourselves, captured once at mount. The auto-close must
   * arm for THAT open and no other — re-running it on every toggle would snatch
   * the panel away from someone who deliberately opened it eight seconds ago.
   * A ref rather than a dependency so the effect can honestly run once.
   */
  const selfOpened = useRef(open)

  useEffect(() => {
    if (!selfOpened.current) return
    closeTimer.current = window.setTimeout(() => {
      setOpen(false)
      markSeen()
    }, AUTO_CLOSE_MS)
    return () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
  }, [])

  // Escape closes it, like every other transient panel on the page.
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  const rows = coarsePointer ? TOUCH_ROWS : KEYBOARD_ROWS

  const toggle = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
    markSeen()
    setOpen((v) => !v)
  }

  return (
    <div className="pointer-events-auto flex flex-col items-start gap-1.5">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={open ? 'Hide the controls' : 'Show the controls'}
        className="flex h-7 min-w-7 items-center justify-center gap-1 rounded-md border border-white/15 bg-slate-950/55 px-2 text-[0.65rem] text-white/70 shadow-sm backdrop-blur-md transition outline-none hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-amber-300/80 pointer-coarse:h-11 pointer-coarse:min-w-11"
      >
        <span aria-hidden="true" className="font-semibold">
          ?
        </span>
        <span aria-hidden="true" className="hidden sm:inline">
          Controls
        </span>
      </button>

      {open && (
        <dl
          id={panelId}
          className="grid grid-cols-[auto_1fr] items-center gap-x-2.5 gap-y-1.5 rounded-xl border border-white/15 bg-slate-950/70 px-3 py-2.5 text-white shadow-lg backdrop-blur-md motion-safe:animate-rise"
        >
          {rows.map((row) => (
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
      )}
    </div>
  )
}
