import { useEffect, useRef } from 'react'

import { MAX_FRIEND_POINTERS, MEET_POINTER_SLOT, registerPointerSlot } from '../../world/friends/pointers'

/**
 * The pointer slots at the screen edge. This component only provides the
 * elements; `FriendsLayer` inside the Canvas moves, rotates, labels and hides
 * them every frame without a React render.
 *
 * Decorative for assistive technology: the same information (who, how far) is
 * in the Friends panel as text.
 */
const SLOT_INDICES = Array.from({ length: MAX_FRIEND_POINTERS + 1 }, (_, i) => i)

function PointerSlotView({ index }: { index: number }) {
  const root = useRef<HTMLDivElement>(null)
  const arrow = useRef<HTMLDivElement>(null)
  const label = useRef<HTMLDivElement>(null)
  const meet = index === MEET_POINTER_SLOT

  useEffect(() => {
    if (root.current === null || arrow.current === null || label.current === null) return
    return registerPointerSlot(index, root.current, arrow.current, label.current)
  }, [index])

  return (
    <div ref={root} hidden className="absolute top-0 left-0 will-change-transform">
      <div className="flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1">
        <div
          className={`flex h-8 w-8 items-center justify-center rounded-full border shadow-[0_2px_10px_rgba(0,0,0,0.5)] backdrop-blur-sm ${
            meet
              ? 'border-amber-200 bg-amber-400/90 text-slate-950'
              : 'border-amber-300/80 bg-slate-950/75 text-amber-300'
          }`}
        >
          <div ref={arrow} className="flex h-full w-full items-center justify-center">
            <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 4l15 8-15 8 4-8z" fill="currentColor" />
            </svg>
          </div>
        </div>
        <div
          ref={label}
          className="rounded-full bg-slate-950/75 px-2 py-0.5 text-[0.65rem] leading-tight font-medium whitespace-nowrap text-amber-100 shadow-sm backdrop-blur-sm"
        />
      </div>
    </div>
  )
}

export default function FriendPointers({ inWorld }: { inWorld: boolean }) {
  if (!inWorld) return null
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-[15] overflow-hidden">
      {SLOT_INDICES.map((index) => (
        <PointerSlotView key={index} index={index} />
      ))}
    </div>
  )
}
