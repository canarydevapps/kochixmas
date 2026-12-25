import { useEffect, useRef, useState } from 'react'
import { onResetDone, requestReset, type ResetKind } from '../world/avatar/resetCentre'
import { interactionsHeld } from '../world/interact/registry'
import { local as flashSeat } from '../world/flashtower/store'
import { useDanceGameOpen } from '../world/dancegame'

/**
 * The two reset buttons, a small column on the right edge, half way down:
 *
 *   crosshair  "Back to centre of this area" (R): the middle of the boat, the
 *              jetty, the bridge or the land zone you are in; out of the water
 *              to the nearest beach or jetty. The way out of being stuck.
 *   home       "Back to start point" (H): where you came in, facing the tree.
 *
 * H, not Shift+R: Shift is the run key, so a running player reaching for R
 * would have been sent home instead of to the centre.
 *
 * The move itself happens in the controller on its next frame
 * (`world/avatar/resetCentre`). Here: the buttons, the keys, a short blink to
 * cover the jump, and a one-line "where you are now".
 *
 * Hidden on the Flash Tower seat (its own panel holds this edge, and a seat is
 * left with E). Disabled while a panel holds the world (a stall game, the food
 * menu, the passport book, the dance game): finish or close that first.
 */

const BUTTON =
  'pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-slate-950/65 text-white/80 shadow-lg backdrop-blur-md transition hover:bg-slate-900/80 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 pointer-coarse:h-11 pointer-coarse:w-11'

/** How long the "Centre of Park" line stays, ms. */
const SAID_MS = 1800

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT'
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}

export default function ResetButtons({ inWorld }: { inWorld: boolean }) {
  const danceOpen = useDanceGameOpen()
  const [held, setHeld] = useState(false)
  const [seated, setSeated] = useState(false)
  const [said, setSaid] = useState('')
  const blink = useRef<HTMLDivElement>(null)

  // Panels and the tower seat publish no React state this can subscribe to
  // cheaply, so look four times a second and re-render only on a change.
  useEffect(() => {
    if (!inWorld) return
    const look = () => {
      setHeld(interactionsHeld())
      setSeated(flashSeat.seat >= 0)
    }
    look()
    const id = window.setInterval(look, 250)
    return () => window.clearInterval(id)
  }, [inWorld])

  const blocked = held || seated || danceOpen
  const blockedRef = useRef(blocked)
  useEffect(() => {
    blockedRef.current = blocked
  }, [blocked])

  // "Centre of Park": what the controller actually did, for a moment.
  useEffect(() => {
    let timer = 0
    const off = onResetDone((done) => {
      setSaid(done.name)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setSaid(''), SAID_MS)
    })
    return () => {
      off()
      window.clearTimeout(timer)
    }
  }, [])

  const go = (kind: ResetKind) => {
    if (blockedRef.current) return
    requestReset(kind)
    const el = blink.current
    if (el && !prefersReducedMotion() && typeof el.animate === 'function') {
      el.animate([{ opacity: 0 }, { opacity: 0.55, offset: 0.35 }, { opacity: 0 }], { duration: 280, easing: 'ease-out' })
    }
  }
  const goRef = useRef(go)
  useEffect(() => {
    goRef.current = go
  })

  useEffect(() => {
    if (!inWorld) return
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return
      if (event.code === 'KeyR') goRef.current('centre')
      else if (event.code === 'KeyH') goRef.current('start')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [inWorld])

  if (!inWorld) return null

  const why = seated ? 'Get off the ride first (E)' : blocked ? 'Close what is open first' : null

  return (
    <>
      <div ref={blink} aria-hidden="true" className="pointer-events-none fixed inset-0 z-40 bg-slate-950 opacity-0" />
      {!seated && (
        <div className="pointer-events-none absolute top-1/2 right-0 z-20 flex -translate-y-1/2 items-center gap-2 pr-[calc(0.75rem+env(safe-area-inset-right))] sm:pr-[calc(1.5rem+env(safe-area-inset-right))]">
          {said && (
            <p className="max-w-[11rem] rounded-full border border-white/10 bg-slate-950/70 px-3 py-1 text-[0.68rem] text-white/85 shadow-lg backdrop-blur-md motion-safe:animate-rise">
              {said}
            </p>
          )}
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => go('centre')}
              disabled={blocked}
              aria-label="Back to centre of this area"
              aria-keyshortcuts="R"
              title={why ?? 'Back to centre of this area (R)'}
              className={BUTTON}
            >
              <CrosshairIcon />
            </button>
            <button
              type="button"
              onClick={() => go('start')}
              disabled={blocked}
              aria-label="Back to start point"
              aria-keyshortcuts="H"
              title={why ?? 'Back to start point (H)'}
              className={BUTTON}
            >
              <HomeIcon />
            </button>
          </div>
        </div>
      )}
      <p className="sr-only" aria-live="polite">
        {said}
      </p>
    </>
  )
}

function CrosshairIcon() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
      <circle cx="12" cy="12" r="6.5" />
      <path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
    </svg>
  )
}

function HomeIcon() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 11.2 12 4l8.5 7.2" />
      <path d="M6 9.5V20h4.5v-5.5h3V20H18V9.5" />
    </svg>
  )
}
