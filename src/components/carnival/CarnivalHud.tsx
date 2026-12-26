/**
 * The carnival: the prompts at each ride, and the chip you see while riding.
 *
 *   At the carousel gate     "Ride the carousel" (E or tap)
 *   At the arena's rail      "Drive a bumper car"
 *   On the station platform  "Board the train" while it stands in the station,
 *                            "Next train in 0:34" while it is out on its loop
 *   While riding             "Carousel · 0:41 left" and a "Get off" button
 *                            (E or Escape gets off too); in a bumper car, how
 *                            to drive (WASD / arrows, or the joystick)
 *
 * The prompts go through the one interact registry (`world/interact`), so they
 * never fight another activity's E; while you ride the store holds the
 * registry and this chip owns E.
 */

import { useEffect, useState, useSyncExternalStore } from 'react'

import { serverNow } from '../../net/serverClock'
import { registerInteraction } from '../../world/interact/registry'
import { RIDE_DOORS, toWorld, type RideKind } from '../../world/carnival/site'
import {
  boardRide,
  carnivalVersion,
  freeSeatOf,
  leaveRide,
  ride,
  rideLength,
  rideTimeLeft,
  subscribeCarnival,
} from '../../world/carnival/store'
import { trainBoarding, trainDueIn } from '../../world/carnival/train'

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return target.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** The prompt's label for a ride at `nowMs`. Exported for tests. */
export function carnivalPromptLabel(kind: RideKind, nowMs: number): string {
  if (kind === 'carousel') return freeSeatOf('carousel', nowMs) >= 0 ? 'Ride the carousel' : 'Carousel full: wait a moment'
  if (kind === 'bumper') return freeSeatOf('bumper', nowMs) >= 0 ? 'Drive a bumper car' : 'All cars taken: wait a moment'
  if (trainBoarding(nowMs)) return freeSeatOf('train', nowMs) >= 0 ? 'Board the Carnival Express' : 'Train full: next one soon'
  return `Next train in ${clock(trainDueIn(nowMs))}`
}

/** Every carnival prompt, registered once while in the world. Exported for tests. */
export function registerCarnivalPrompts(): () => void {
  const offs = (Object.keys(RIDE_DOORS) as RideKind[]).map((kind) => {
    const door = RIDE_DOORS[kind]
    const [x, z] = toWorld(door.prompt[0], door.prompt[1])
    return registerInteraction({
      id: `carnival:${kind}`,
      x,
      z,
      radius: door.reach,
      label: () => carnivalPromptLabel(kind, serverNow()),
      enabled: () => ride.seat < 0 && ride.pending === null,
      onUse: () => {
        boardRide(kind, serverNow())
      },
    })
  })
  return () => {
    for (const off of offs) off()
  }
}

export default function CarnivalHud({ inWorld }: { inWorld: boolean }) {
  useSyncExternalStore(subscribeCarnival, carnivalVersion, carnivalVersion)
  const seat = ride.seat
  const kind = ride.kind
  const riding = inWorld && seat >= 0 && kind !== null

  useEffect(() => {
    if (!inWorld) return
    return registerCarnivalPrompts()
  }, [inWorld])

  const [left, setLeft] = useState(0)
  useEffect(() => {
    if (!riding) return
    const tick = () => setLeft(rideTimeLeft(serverNow()))
    tick()
    const timer = window.setInterval(tick, 250)
    return () => window.clearInterval(timer)
  }, [riding, seat])

  // E (or Escape) gets off. Not the E that got you on.
  useEffect(() => {
    if (!riding) return
    const down = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target) || event.repeat) return
      if (event.code !== 'KeyE' && event.code !== 'Escape') return
      if (performance.now() - ride.boardedPerf < 500) return
      leaveRide()
      event.preventDefault()
    }
    window.addEventListener('keydown', down)
    return () => window.removeEventListener('keydown', down)
  }, [riding])

  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (ride.notice === '' || Date.now() - ride.noticeAt > 4000) return
    setNotice(ride.notice)
    const timer = window.setTimeout(() => setNotice(''), 4000)
    return () => window.clearTimeout(timer)
  }, [ride.noticeAt])

  if (!inWorld) return null
  if (!riding) {
    return notice !== '' ? (
      <div className="pointer-events-none absolute inset-x-0 top-24 z-20 flex justify-center px-4">
        <p className="rounded-full bg-stone-900/80 px-4 py-2 text-sm font-semibold text-amber-200 shadow-lg">{notice}</p>
      </div>
    ) : null
  }

  const fill = Math.max(0, Math.min(1, left / rideLength()))
  const touch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-24 z-20 flex flex-col items-center gap-2 px-4 sm:bottom-28">
      <div
        className="pointer-events-auto flex items-center gap-3 rounded-full bg-stone-900/85 py-1.5 pl-4 pr-1.5 text-amber-100 shadow-xl ring-2 ring-pink-400/70"
        role="status"
        aria-live="polite"
      >
        <div className="flex flex-col">
          <span className="text-[0.65rem] font-black uppercase tracking-[0.18em] text-pink-300">{RIDE_DOORS[kind].title}</span>
          <span className="text-sm font-semibold tabular-nums">{clock(left)} left</span>
          {/* In the chip, not above it: the "Greet" prompt shows there. */}
          {kind === 'bumper' && (
            <span className="text-[0.7rem] font-semibold text-amber-200">{touch ? 'Joystick: up to go, sideways to steer' : 'W / S drive and reverse · A / D steer'}</span>
          )}
          <span className="mt-0.5 h-1 w-24 overflow-hidden rounded-full bg-stone-700" aria-hidden>
            <span className="block h-full rounded-full bg-pink-300" style={{ width: `${fill * 100}%` }} />
          </span>
        </div>
        <button
          type="button"
          onClick={() => leaveRide()}
          className="select-none rounded-full bg-pink-300 px-4 py-2 text-sm font-bold text-stone-900 shadow-md transition hover:bg-pink-200 focus-visible:outline-2 focus-visible:outline-white active:scale-95"
        >
          Get off
          <span className="ml-2 rounded bg-stone-900/15 px-1.5 py-0.5 text-[0.65rem] font-bold tracking-wider">E</span>
        </button>
      </div>
    </div>
  )
}
