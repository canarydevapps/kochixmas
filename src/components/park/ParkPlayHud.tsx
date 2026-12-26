/**
 * Playing in the Veli park: the prompts at every piece of play kit, and the
 * chip you see while you play.
 *
 *   Near a free swing, seesaw end, slide ...   the standard pill ("Swing (30 s)"),
 *                                              E or a tap to get on
 *   While playing                              "Big swings · 0:24 left" and a
 *                                              "Get off" button; E gets off too
 *
 * The prompts go through the one interact registry (`world/interact`), so they
 * never fight another activity's E. While you play the store holds the
 * registry (no other pill shows) and this chip owns E.
 */

import { useEffect, useState, useSyncExternalStore } from 'react'

import { serverNow } from '../../net/serverClock'
import { registerInteraction } from '../../world/interact/registry'
import { PLAY_PIECES, PLAY_SLOTS, RIDE_S, slotsOfPiece } from '../../world/veli/park/play/slots'
import {
  boardPiece,
  boardSlot,
  freeSlotOf,
  leaveRide,
  parkVersion,
  ride,
  rideTimeLeft,
  slotFree,
  slotHeld,
  subscribePark,
} from '../../world/veli/park/play/store'

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return target.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

/** Every prompt in the park, registered once while in the world. Exported for tests. */
export function registerParkPrompts(): () => void {
  const offs: (() => void)[] = []
  for (const pieceId of PLAY_PIECES) {
    const slots = slotsOfPiece(pieceId)
    if (slots[0].sharedPrompt) {
      // One pill for the piece; it seats you on whichever place is free.
      const first = slots[0]
      offs.push(
        registerInteraction({
          id: `park-play:${pieceId}`,
          x: first.prompt[0],
          z: first.prompt[1],
          radius: first.promptRadius,
          label: () => {
            const now = serverNow()
            const someone = slots.some((s) => slotHeld(s.index, now))
            return someone && first.kind === 'roundabout' ? 'Hop on the merry-go-round' : first.label
          },
          enabled: () => ride.slot < 0 && freeSlotOf(pieceId, serverNow()) >= 0,
          onUse: () => {
            boardPiece(pieceId, serverNow())
          },
        }),
      )
      continue
    }
    for (const slot of slots) {
      offs.push(
        registerInteraction({
          id: `park-play:${slot.index}`,
          x: slot.prompt[0],
          z: slot.prompt[1],
          radius: slot.promptRadius,
          label: () => {
            if (slot.kind !== 'seesaw') return slot.label
            // The other end has somebody on it: it is a ride for two.
            const other = slots.find((s) => s.index !== slot.index)
            return other && slotHeld(other.index, serverNow()) ? 'Join the seesaw' : slot.label
          },
          enabled: () => ride.slot < 0 && slotFree(slot.index, serverNow()),
          onUse: () => {
            boardSlot(slot.index, serverNow())
          },
        }),
      )
    }
  }
  return () => {
    for (const off of offs) off()
  }
}

function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds))
  return `0:${String(Math.min(59, s)).padStart(2, '0')}`
}

export default function ParkPlayHud({ inWorld }: { inWorld: boolean }) {
  useSyncExternalStore(subscribePark, parkVersion, parkVersion)
  const slot = ride.slot
  const playing = inWorld && slot >= 0

  useEffect(() => {
    if (!inWorld) return
    return registerParkPrompts()
  }, [inWorld])

  // Time left, polled: four times a second is plenty for a seconds counter.
  const [left, setLeft] = useState(RIDE_S)
  useEffect(() => {
    if (!playing) return
    const tick = () => setLeft(rideTimeLeft(serverNow()))
    tick()
    const timer = window.setInterval(tick, 250)
    return () => window.clearInterval(timer)
  }, [playing, slot])

  // E (or Escape) gets off. Not the E that got you on, which is still on its way through the page.
  useEffect(() => {
    if (!playing) return
    const down = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target) || event.repeat) return
      if (event.code !== 'KeyE' && event.code !== 'Escape') return
      if (performance.now() - ride.boardedPerf < 500) return
      leaveRide()
      event.preventDefault()
    }
    window.addEventListener('keydown', down)
    return () => window.removeEventListener('keydown', down)
  }, [playing])

  // A notice ("Someone just got on the seesaw first") shows for four seconds.
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (ride.notice === '' || Date.now() - ride.noticeAt > 4000) return
    setNotice(ride.notice)
    const timer = window.setTimeout(() => setNotice(''), 4000)
    return () => window.clearTimeout(timer)
  }, [ride.noticeAt])

  if (!inWorld) return null
  if (!playing) {
    return notice !== '' ? (
      <div className="pointer-events-none absolute inset-x-0 top-24 z-20 flex justify-center px-4">
        <p className="rounded-full bg-stone-900/80 px-4 py-2 text-sm font-semibold text-amber-200 shadow-lg">{notice}</p>
      </div>
    ) : null
  }

  const info = PLAY_SLOTS[slot]
  const fill = Math.max(0, Math.min(1, left / RIDE_S))
  // On a desktop the chip sits bottom left: in the middle it covered the rider at the foot of a slide.
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-24 z-20 flex justify-center px-4 sm:bottom-28 pointer-fine:min-[900px]:bottom-12 pointer-fine:min-[900px]:justify-start pointer-fine:min-[900px]:px-3">
      <div
        className="pointer-events-auto flex items-center gap-3 rounded-full bg-stone-900/85 py-1.5 pl-4 pr-1.5 text-amber-100 shadow-xl ring-2 ring-amber-400/70"
        role="status"
        aria-live="polite"
      >
        <div className="flex flex-col">
          <span className="text-[0.65rem] font-black uppercase tracking-[0.18em] text-amber-300">{info.title}</span>
          <span className="text-sm font-semibold tabular-nums">{clock(left)} left</span>
          <span className="mt-0.5 h-1 w-24 overflow-hidden rounded-full bg-stone-700" aria-hidden>
            <span className="block h-full rounded-full bg-amber-300" style={{ width: `${fill * 100}%` }} />
          </span>
        </div>
        <button
          type="button"
          onClick={() => leaveRide()}
          className="select-none rounded-full bg-amber-300 px-4 py-2 text-sm font-bold text-stone-900 shadow-md transition hover:bg-amber-200 focus-visible:outline-2 focus-visible:outline-white active:scale-95"
        >
          Get off
          <span className="ml-2 rounded bg-stone-900/15 px-1.5 py-0.5 text-[0.65rem] font-bold tracking-wider">E</span>
        </button>
      </div>
    </div>
  )
}
