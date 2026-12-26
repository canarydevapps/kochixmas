/**
 * The Columbus ride's chip: the wait while you queue, and the ride while you
 * are on it. The prompt at the entry gate is the ride's own (`ColumbusRide`,
 * through the interact registry: E, or a tap on the pill on a phone).
 *
 *   Queued      "Columbus · next ride in 0:42" and "Leave queue"
 *   Boarding    "Starts in 0:08" and "Get off" (E)
 *   Swinging    "Hold on!" with how high the boat is going; E does nothing
 *   Unloading   "Getting off…"
 *
 * Its buttons are the phone's controls.
 */

import { useEffect, useState, useSyncExternalStore } from 'react'

import { serverNow } from '../../net/serverClock'
import { secondsToBoarding, secondsToStart } from '../../world/columbus/motion'
import { MAX_SWING_DEG } from '../../world/columbus/site'
import {
  canLeaveNow,
  columbusVersion,
  leaveQueue,
  requestLeave,
  ride,
  subscribeColumbus,
  swing,
} from '../../world/columbus/store'

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return target.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const PHASE_TEXT: Record<string, string> = {
  boarding: 'Boarding',
  building: 'Swinging higher…',
  holding: 'Hold on!',
  slowing: 'Slowing down',
  unloading: 'Getting off…',
}

export default function ColumbusHud({ inWorld }: { inWorld: boolean }) {
  useSyncExternalStore(subscribeColumbus, columbusVersion, columbusVersion)
  const riding = inWorld && ride.seat >= 0
  const queued = inWorld && ride.queued && ride.seat < 0

  // The clock and the swing, polled: four a second is plenty for a seconds counter.
  const [readout, setReadout] = useState({ wait: 0, start: 0, phase: 'boarding', deg: 0 })
  useEffect(() => {
    if (!riding && !queued) return
    const tick = () => {
      const now = serverNow()
      setReadout({
        wait: secondsToBoarding(now),
        start: secondsToStart(now),
        phase: swing.phase,
        deg: Math.round((Math.abs(swing.amp) * 180) / Math.PI),
      })
    }
    tick()
    const timer = window.setInterval(tick, 250)
    return () => window.clearInterval(timer)
  }, [riding, queued])

  // E (or Escape) gets off while boarding. Not the E that sat you down.
  useEffect(() => {
    if (!riding) return
    const down = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target) || event.repeat) return
      if (event.code !== 'KeyE' && event.code !== 'Escape') return
      if (performance.now() - ride.boardedPerf < 500) return
      requestLeave()
      event.preventDefault()
    }
    window.addEventListener('keydown', down)
    return () => window.removeEventListener('keydown', down)
  }, [riding])

  // A notice ("In the queue…", "Hold on!") shows for four seconds.
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (ride.notice === '' || Date.now() - ride.noticeAt > 4000) return
    setNotice(ride.notice)
    const timer = window.setTimeout(() => setNotice(''), 4000)
    return () => window.clearTimeout(timer)
  }, [ride.noticeAt])

  if (!inWorld) return null
  const toast =
    notice !== '' ? (
      <p className="pointer-events-none rounded-full bg-stone-900/80 px-4 py-2 text-sm font-semibold text-amber-200 shadow-lg">{notice}</p>
    ) : null

  if (!riding && !queued) {
    return toast ? <div className="pointer-events-none absolute inset-x-0 top-24 z-20 flex justify-center px-4">{toast}</div> : null
  }

  const chip = 'pointer-events-auto flex items-center gap-3 rounded-full bg-stone-900/85 py-1.5 pl-4 pr-1.5 text-amber-100 shadow-xl ring-2 ring-red-500/70'
  const button =
    'select-none rounded-full px-4 py-2 text-sm font-bold shadow-md transition focus-visible:outline-2 focus-visible:outline-white active:scale-95 disabled:opacity-40'

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-24 z-20 flex flex-col items-center gap-2 px-4 sm:bottom-28">
      {toast}
      {queued ? (
        <div className={chip} role="status" aria-live="polite">
          <div className="flex flex-col">
            <span className="text-[0.65rem] font-black uppercase tracking-[0.18em] text-red-300">Columbus · in the queue</span>
            <span className="text-sm font-semibold tabular-nums">
              {readout.wait > 0 ? `Next ride in ${clock(readout.wait)}` : 'Boarding now…'}
            </span>
            <span className="text-[0.7rem] text-amber-200/80">Stay by the entry gate</span>
          </div>
          <button type="button" onClick={() => leaveQueue('You left the Columbus queue')} className={`${button} bg-stone-100 text-stone-900 hover:bg-white`}>
            Leave queue
          </button>
        </div>
      ) : (
        <div className={chip} role="status" aria-live="polite">
          <div className="flex flex-col">
            <span className="text-[0.65rem] font-black uppercase tracking-[0.18em] text-red-300">Columbus</span>
            <span className="text-sm font-semibold tabular-nums">
              {readout.phase === 'boarding' ? `Starts in ${clock(readout.start)}` : PHASE_TEXT[readout.phase] ?? ''}
            </span>
            {readout.phase !== 'boarding' && readout.phase !== 'unloading' && (
              <span className="mt-0.5 h-1 w-24 overflow-hidden rounded-full bg-stone-700" aria-hidden>
                <span className="block h-full rounded-full bg-red-400" style={{ width: `${Math.min(100, (readout.deg / MAX_SWING_DEG) * 100)}%` }} />
              </span>
            )}
          </div>
          <button type="button" onClick={() => requestLeave()} disabled={!canLeaveNow()} className={`${button} bg-amber-300 text-stone-900 hover:bg-amber-200`}>
            Get off
            <span className="ml-2 rounded bg-stone-900/15 px-1.5 py-0.5 text-[0.65rem] font-bold tracking-wider">E</span>
          </button>
        </div>
      )}
    </div>
  )
}
