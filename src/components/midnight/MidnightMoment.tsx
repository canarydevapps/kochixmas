/**
 * The stroke of midnight, on screen: a short "Happy New Year" title card and
 * the "I was there" badge toast. The big 10-second count itself is
 * `MidnightPrompt` (src/world/social/ui), which hands over to this at zero.
 *
 * Mount once, anywhere in App's root; it positions itself. It also attaches
 * the T-0 listener (the cheer and the badge), so it must stay mounted in the
 * lobby too — it simply does nothing there.
 */

import { useEffect, useRef } from 'react'

import { EVENT } from '../../event'
import { usePhotoActive } from '../../hooks/usePhotoActive'
import { GREETING_MALAYALAM } from '../../world/pappanji/midnightSequence'
import { attachMidnightMoment, useMidnightMoment, type BadgeToast } from '../../world/midnight/moment'

export default function MidnightMoment({ inWorld }: { inWorld: boolean }) {
  const inWorldRef = useRef(inWorld)
  useEffect(() => {
    inWorldRef.current = inWorld
  }, [inWorld])

  useEffect(() => attachMidnightMoment(() => inWorldRef.current), [])

  const { titleCard, toast } = useMidnightMoment()
  const photoActive = usePhotoActive()
  if (!inWorld || photoActive || (!titleCard && toast === null)) return null

  return (
    <div className="pointer-events-none absolute inset-x-0 top-[14%] z-20 flex flex-col items-center gap-4 px-4 text-center">
      <style href="midnight-moment-keyframes" precedence="default">{
        `@keyframes midnight-card {
            0%   { opacity: 0; transform: translateY(12px) scale(0.92); }
            18%  { opacity: 1; transform: translateY(0) scale(1); }
            85%  { opacity: 1; }
            100% { opacity: 0; }
          }
          @keyframes midnight-toast {
            0%, 12% { opacity: 0; transform: translateY(8px); }
            22%     { opacity: 1; transform: translateY(0); }
            90%     { opacity: 1; }
            100%    { opacity: 0; }
          }`
      }</style>

      {titleCard && (
        <div
          role="status"
          aria-live="polite"
          className="flex animate-[midnight-card_7s_ease-out_forwards] flex-col items-center gap-1 motion-reduce:animate-none"
        >
          <span
            className="font-semibold text-amber-200 drop-shadow-[0_2px_22px_rgba(251,191,36,0.55)]"
            style={{ fontSize: 'clamp(2.25rem, 9vmin, 6rem)', lineHeight: 1 }}
          >
            Happy New Year {EVENT.year}!
          </span>
          <span
            lang="ml"
            className="text-base font-medium text-amber-100/90 drop-shadow-[0_1px_10px_rgba(0,0,0,0.85)] sm:text-xl"
          >
            {GREETING_MALAYALAM}
          </span>
        </div>
      )}

      {toast !== null && <Toast toast={toast} />}
    </div>
  )
}

function Toast({ toast }: { toast: BadgeToast }) {
  const title = toast.kind === 'rehearsal' ? `I was there — ${EVENT.city} ${EVENT.year}` : toast.badge.title
  const note =
    toast.kind === 'new'
      ? 'Badge earned'
      : toast.kind === 'kept'
        ? 'Already in your collection'
        : 'Rehearsal — badge not saved'
  return (
    <div
      aria-live="polite"
      className="flex animate-[midnight-toast_9s_ease-out_forwards] items-center gap-3 rounded-2xl bg-stone-950/75 py-2 pr-4 pl-2 text-left shadow-lg ring-1 ring-amber-200/40 backdrop-blur-sm motion-reduce:animate-none"
    >
      <span
        aria-hidden="true"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-300 text-lg text-stone-900"
      >
        ★
      </span>
      <span className="flex flex-col">
        <span className="text-sm font-semibold text-amber-100">{title}</span>
        <span className="text-xs text-stone-300">{note}</span>
      </span>
    </div>
  )
}
