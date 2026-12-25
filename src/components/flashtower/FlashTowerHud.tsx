/**
 * The Flash Tower's controls while you ride: your height, auto or manual, up
 * and down, the drop, and getting off. Keys and on-screen buttons drive the
 * same store (`src/world/flashtower/store.ts`); the buttons are the phone's
 * controls.
 *
 *   W / ↑ / Space   up (hold)        S / ↓   down (hold)
 *   F               drop!            M       auto / manual
 *   E               get off (at the bottom; up in the air it takes you down first)
 *
 * In auto, pressing up or down takes over (manual); M hands it back.
 */

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'

import { serverNow } from '../../net/serverClock'
import { DROP_MIN, LIFT_MAX } from '../../world/flashtower/motion'
import { seatPanY } from '../../world/flashtower/site'
import {
  flashSeats,
  flashVersion,
  local,
  requestDrop,
  requestLeave,
  setLocalInput,
  subscribeFlash,
  toggleMode,
} from '../../world/flashtower/store'

const PHASE_TEXT: Record<string, string> = {
  rest: 'Ready…',
  lift: 'Going up',
  hang: 'Hold on…',
  fall: 'DROP!',
  brake: 'Braking',
  settle: 'Coming in',
  manual: 'Manual',
  hold: 'Holding',
  lower: 'Going down',
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return target.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

export default function FlashTowerHud({ inWorld }: { inWorld: boolean }) {
  useSyncExternalStore(subscribeFlash, flashVersion, flashVersion)
  const seat = local.seat
  const riding = inWorld && seat >= 0

  // Height and phase, polled: they change every frame and the HUD needs ten a second.
  const [readout, setReadout] = useState({ metres: 0, phase: 'rest', lift: 0 })
  useEffect(() => {
    if (!riding) return
    const timer = window.setInterval(() => {
      const s = flashSeats()[seat]
      if (s === undefined) return
      setReadout({ metres: Math.round(seatPanY(s.l)), phase: s.phase, lift: s.l })
    }, 100)
    return () => window.clearInterval(timer)
  }, [riding, seat])

  // A notice ("Seat 3 was just taken") shows for four seconds.
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (local.notice === '' || Date.now() - local.noticeAt > 4000) return
    setNotice(local.notice)
    const timer = window.setTimeout(() => setNotice(''), 4000)
    return () => window.clearTimeout(timer)
  }, [local.noticeAt])

  // Held directions, from keys and buttons alike.
  const [held, setHeld] = useState({ keyUp: false, keyDown: false, padUp: false, padDown: false })
  useEffect(() => {
    if (!riding) return
    setLocalInput(held.keyUp || held.padUp, held.keyDown || held.padDown, serverNow())
  }, [riding, held])
  useEffect(() => {
    if (!riding) setHeld({ keyUp: false, keyDown: false, padUp: false, padDown: false })
  }, [riding])

  useEffect(() => {
    if (!riding) return
    const down = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return
      const code = event.code
      if (code === 'KeyW' || code === 'ArrowUp' || code === 'Space') {
        setHeld((h) => (h.keyUp ? h : { ...h, keyUp: true }))
        event.preventDefault()
      } else if (code === 'KeyS' || code === 'ArrowDown') {
        setHeld((h) => (h.keyDown ? h : { ...h, keyDown: true }))
        event.preventDefault()
      } else if (code === 'KeyF' && !event.repeat) {
        requestDrop(serverNow())
        event.preventDefault()
      } else if (code === 'KeyM' && !event.repeat) {
        toggleMode(serverNow())
        event.preventDefault()
      } else if (code === 'KeyE' && !event.repeat) {
        // The E that sat you down is still on its way through the page.
        if (serverNow() - local.boardedAt < 700) return
        requestLeave(serverNow())
        event.preventDefault()
      }
    }
    const up = (event: KeyboardEvent) => {
      const code = event.code
      if (code === 'KeyW' || code === 'ArrowUp' || code === 'Space') setHeld((h) => ({ ...h, keyUp: false }))
      else if (code === 'KeyS' || code === 'ArrowDown') setHeld((h) => ({ ...h, keyDown: false }))
    }
    const blur = () => setHeld({ keyUp: false, keyDown: false, padUp: false, padDown: false })
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  }, [riding])

  const pad = useCallback(
    (dir: 'padUp' | 'padDown', on: boolean) => setHeld((h) => (h[dir] === on ? h : { ...h, [dir]: on })),
    [],
  )

  if (!inWorld) return null
  if (!riding) {
    return notice !== '' ? (
      <div className="pointer-events-none absolute inset-x-0 top-24 z-20 flex justify-center px-4">
        <p className="rounded-full bg-stone-900/80 px-4 py-2 text-sm font-semibold text-amber-200 shadow-lg">{notice}</p>
      </div>
    ) : null
  }

  const leaving = local.leaving
  const auto = local.mode === 'auto'
  const canDrop = !leaving && readout.lift >= DROP_MIN && readout.phase !== 'fall' && readout.phase !== 'brake'
  const fill = Math.max(0, Math.min(1, readout.lift / LIFT_MAX))
  const button =
    'pointer-events-auto select-none rounded-xl px-3 py-2 text-sm font-bold shadow-md transition active:scale-95 focus-visible:outline-2 focus-visible:outline-white disabled:opacity-40'

  return (
    <div className="pointer-events-none absolute right-3 top-1/2 z-20 flex -translate-y-1/2 flex-col items-stretch gap-2 sm:right-5">
      <div className="rounded-2xl bg-stone-900/80 px-4 py-3 text-amber-100 shadow-xl ring-2 ring-amber-400/70">
        <p className="text-[0.65rem] font-black uppercase tracking-[0.2em] text-amber-300">Flash Tower · seat {seat + 1}</p>
        <div className="mt-1 flex items-end gap-3">
          <div className="relative h-20 w-2.5 overflow-hidden rounded-full bg-stone-700" aria-hidden>
            <div className="absolute inset-x-0 bottom-0 rounded-full bg-gradient-to-t from-orange-500 to-yellow-300" style={{ height: `${fill * 100}%` }} />
          </div>
          <div>
            <p className="text-4xl font-black tabular-nums leading-none text-yellow-300" aria-live="off">
              {readout.metres}
              <span className="ml-1 text-base font-bold text-amber-200">m</span>
            </p>
            <p className="mt-1 text-xs font-semibold text-amber-200">
              {leaving ? 'Taking you down…' : (PHASE_TEXT[readout.phase] ?? '')}
            </p>
          </div>
        </div>
      </div>
      <button
        type="button"
        className={`${button} ${auto ? 'bg-yellow-300 text-stone-900' : 'bg-stone-800/90 text-amber-200 ring-1 ring-amber-400/60'}`}
        onClick={() => toggleMode(serverNow())}
        disabled={leaving}
        aria-pressed={auto}
      >
        {auto ? 'Auto ✓' : 'Manual'} <span className="ml-1 rounded bg-black/15 px-1 text-[0.6rem]">M</span>
      </button>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          className={`${button} bg-amber-300 text-stone-900`}
          onPointerDown={() => pad('padUp', true)}
          onPointerUp={() => pad('padUp', false)}
          onPointerLeave={() => pad('padUp', false)}
          onPointerCancel={() => pad('padUp', false)}
          disabled={leaving}
          aria-label="Up (hold)"
        >
          ▲ <span className="text-[0.6rem]">W</span>
        </button>
        <button
          type="button"
          className={`${button} bg-amber-300 text-stone-900`}
          onPointerDown={() => pad('padDown', true)}
          onPointerUp={() => pad('padDown', false)}
          onPointerLeave={() => pad('padDown', false)}
          onPointerCancel={() => pad('padDown', false)}
          disabled={leaving}
          aria-label="Down (hold)"
        >
          ▼ <span className="text-[0.6rem]">S</span>
        </button>
      </div>
      <button type="button" className={`${button} bg-orange-500 text-white`} onClick={() => requestDrop(serverNow())} disabled={!canDrop}>
        ⚡ Drop! <span className="ml-1 rounded bg-black/15 px-1 text-[0.6rem]">F</span>
      </button>
      <button type="button" className={`${button} bg-stone-100 text-stone-900`} onClick={() => requestLeave(serverNow())} disabled={leaving}>
        Get off <span className="ml-1 rounded bg-black/15 px-1 text-[0.6rem]">E</span>
      </button>
      {notice !== '' && <p className="rounded-lg bg-stone-900/80 px-3 py-1 text-xs text-amber-200">{notice}</p>}
    </div>
  )
}
