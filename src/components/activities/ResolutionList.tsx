/**
 * "Read all": every resolution on the room's tree, newest first, name and
 * words, in a scrollable list. Opened from the resolution panel's "Read all"
 * link and from the Resolution board (E).
 *
 * Holds the shared E prompt and swallows keystrokes like WritePanel does, so
 * scrolling with the keyboard does not walk the player. Escape closes.
 */

import { useEffect, useId, useRef, type KeyboardEvent } from 'react'

import { FILTERED_TEXT, type Star } from '../../world/activities/protocol'
import { holdInteractions } from '../../world/interact/registry'

const PANEL =
  'pointer-events-auto flex max-h-[min(30rem,calc(100dvh-9rem))] w-[min(26rem,calc(100vw-2rem))] flex-col rounded-2xl border border-amber-200/30 bg-slate-950/88 p-3.5 text-white shadow-[0_8px_32px_-12px_rgba(0,0,0,0.9)] backdrop-blur-xl motion-safe:animate-rise'
const PRIMARY =
  'flex min-h-9 items-center justify-center rounded-lg bg-amber-300 px-4 text-xs font-semibold text-stone-900 transition hover:bg-amber-200 active:bg-amber-400 pointer-coarse:min-h-11 pointer-coarse:text-sm'
const GHOST =
  'flex min-h-9 items-center rounded-lg border border-white/20 px-3 text-xs text-white/75 transition hover:bg-white/10 hover:text-white pointer-coarse:min-h-11'

export default function ResolutionList({
  stars,
  onHang,
  onClose,
}: {
  stars: readonly Star[]
  onHang: () => void
  onClose: () => void
}) {
  const id = useId()
  const closeButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const release = holdInteractions()
    closeButton.current?.focus()
    return release
  }, [])

  const onKeyDown = (event: KeyboardEvent) => {
    event.stopPropagation()
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    }
  }

  const newestFirst = stars.slice().reverse()

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-24 z-30 flex justify-center px-4 sm:bottom-28">
      <div className={PANEL} role="dialog" aria-labelledby={`${id}-title`} onKeyDown={onKeyDown}>
        <p id={`${id}-title`} className="text-sm font-semibold text-amber-200">
          ⭐ Resolutions on the tree ({stars.length})
        </p>
        <p className="mt-0.5 text-[0.72rem] leading-snug text-white/70">
          Everyone in the festival can read these. Newest first.
        </p>
        <ul className="mt-2.5 min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain pr-1" tabIndex={0}>
          {newestFirst.length === 0 && (
            <li className="rounded-lg bg-white/6 px-3 py-3 text-center text-sm text-white/70">
              No resolutions yet. Be the first!
            </li>
          )}
          {newestFirst.map((star) => (
            <li key={star.id} className="rounded-lg bg-white/6 px-3 py-2">
              <p className="text-sm leading-snug break-words text-white">
                {star.text === FILTERED_TEXT ? '★ (kept private)' : `“${star.text}”`}
              </p>
              <p className="mt-0.5 text-[0.72rem] font-semibold text-amber-200">— {star.name}</p>
            </li>
          ))}
        </ul>
        <div className="mt-2.5 flex justify-end gap-2">
          <button ref={closeButton} type="button" className={GHOST} onClick={onClose}>
            Close
          </button>
          <button type="button" className={PRIMARY} onClick={onHang}>
            Hang yours
          </button>
        </div>
      </div>
    </div>
  )
}
