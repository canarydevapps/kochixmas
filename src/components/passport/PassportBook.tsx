/**
 * The passport book: every stamp, collected or still to find, the explorer
 * badge. A modal over the world; the parent owns
 * open/close and the keyboard (see world/passport/bookKeys).
 */

import { useEffect, useRef, useSyncExternalStore } from 'react'

import {
  LANDMARKS,
  STAMP_TOTAL,
  passportState,
  subscribePassport,
} from '../../world/passport'
import StampSeal, { StampGlyph } from './StampSeal'

const TIME_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
}

function when(ms: number): string {
  try {
    return new Date(ms).toLocaleString(undefined, TIME_FORMAT)
  } catch {
    return ''
  }
}

export default function PassportBook({ onClose }: { onClose: () => void }) {
  const passport = useSyncExternalStore(subscribePassport, passportState, passportState)
  const closeRef = useRef<HTMLButtonElement>(null)
  const count = Object.keys(passport.stamps).length
  const complete = passport.completedAt !== null

  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true })
  }, [])

  return (
    <div
      className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-black/55 p-3 backdrop-blur-[2px]"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="passport-title"
        className="passport-paper animate-rise relative max-h-[calc(100dvh-1.5rem)] w-full max-w-[46rem] overflow-y-auto rounded-2xl shadow-2xl ring-1 ring-amber-900/25"
      >
        {/* Cover band */}
        <header className="sticky top-0 z-10 flex items-start gap-3 border-b border-amber-900/15 bg-[#7a1f2b] px-4 py-3 text-amber-50 sm:px-6">
          <div className="min-w-0 flex-1">
            <p className="text-[0.6rem] font-semibold tracking-[0.24em] text-amber-200/80 uppercase">
              Festival passport
            </p>
            <h2 id="passport-title" className="text-lg leading-tight font-bold sm:text-xl">
              Kochi New Year 2027
            </h2>
            <p className="mt-0.5 text-xs text-amber-100/85">
              {count} of {STAMP_TOTAL} stamps
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close passport"
            aria-keyshortcuts="Escape"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-amber-50 transition hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-200 pointer-coarse:h-11 pointer-coarse:w-11"
          >
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </header>

        <div className="px-4 pt-4 pb-5 sm:px-6">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <div
              className={`flex min-w-0 flex-1 items-center gap-3 rounded-xl border px-3 py-2 ${
                complete
                  ? 'passport-badge-in border-amber-500/60 bg-gradient-to-r from-amber-200 to-yellow-100'
                  : 'border-dashed border-amber-900/25'
              }`}
            >
              <span
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${
                  complete ? 'bg-amber-500 text-white shadow-md' : 'text-amber-900/30 ring-1 ring-amber-900/20'
                }`}
              >
                <StampGlyph icon="star" size={24} />
              </span>
              <div className="min-w-0">
                <p className={`text-sm font-bold ${complete ? 'text-amber-950' : 'text-amber-950/55'}`}>
                  Kochi 2027 Explorer
                </p>
                <p className="text-xs text-amber-950/65">
                  {complete
                    ? `Every stamp found${passport.completedAt ? ` · ${when(passport.completedAt)}` : ''}`
                    : `Collect all ${STAMP_TOTAL} stamps for this badge`}
                </p>
              </div>
            </div>
          </div>

          <ul className="grid grid-cols-2 gap-x-2 gap-y-4 min-[440px]:grid-cols-3 sm:grid-cols-5">
            {LANDMARKS.map((landmark) => {
              const at = passport.stamps[landmark.id]
              const inked = at !== undefined
              return (
                <li key={landmark.id} className="flex flex-col items-center text-center">
                  <StampSeal
                    id={landmark.id}
                    name={landmark.name}
                    icon={landmark.icon}
                    ink={landmark.ink}
                    inked={inked}
                    className="h-24 w-24 sm:h-[6.5rem] sm:w-[6.5rem]"
                  />
                  <p className={`mt-1 text-xs leading-tight font-bold ${inked ? 'text-amber-950' : 'text-amber-950/60'}`}>
                    {landmark.name}
                  </p>
                  <p className={`mt-0.5 max-w-[9rem] text-[0.68rem] leading-snug ${inked ? 'text-amber-950/70' : 'text-amber-950/50 italic'}`}>
                    {inked ? when(at) : landmark.hint}
                  </p>
                </li>
              )
            })}
          </ul>

          <p className="mt-5 border-t border-amber-900/15 pt-3 text-center text-[0.72rem] text-amber-950/65">
            Walk to a landmark to stamp it. Faint gold rings in the
            world show the ones you have not found yet.
          </p>
        </div>
      </section>
    </div>
  )
}
