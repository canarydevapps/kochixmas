/**
 * The star hunt's HUD: a small "★ 4/12" counter, a hint compass that unlocks
 * after six, a toast for each find, and a short Star Finder moment for all
 * twelve.
 *
 * WHERE: the left edge, stacked directly ABOVE the festival passport button
 * (which sits at the vertical middle; see components/passport/PassportHud),
 * as a matching tile. Above rather than below because below it, on a phone
 * held sideways, is where the thumbstick lives. The toast and the info card
 * open to the right of the tile; the hint row sits on top. Everything is
 * `pointer-events-none` apart from the two buttons, so a drag that starts
 * beside them still turns the camera. The passport's own toasts are top
 * centre, so the two never land on each other.
 *
 * DOM only. The stars and the pickup are in the Canvas (world/starhunt); this
 * reads the shared store and polls the compass a few times a second while the
 * hint is open, re-rendering only when the rough reading changes.
 */

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'

import { starCompass } from '../../world/starhunt/compass'
import { distanceWord, type DistanceWord } from '../../world/starhunt/rules'
import { FINDER_BONUS_TOKENS, HINT_UNLOCK, STAR_TOKENS, STAR_TOTAL } from '../../world/starhunt/spots'
import {
  onStarFound,
  setStarPlayer,
  starFoundCount,
  starHasBadge,
  starHuntVersion,
  subscribeStarHunt,
  type StarEvent,
} from '../../world/starhunt/store'
import './starhunt.css'

const TOAST_MS = 2600
const FINDER_MS = 5200
const COMPASS_POLL_MS = 250

type Toast = { key: number; text: string; finder: boolean }

type Reading = { bearing: number; word: DistanceWord } | null

function StarGlyph({ className = '', style }: { className?: string; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className} style={style} fill="currentColor">
      <path d="M12 2.5l2.8 6.1 6.7.7-5 4.5 1.4 6.6L12 17l-5.9 3.4 1.4-6.6-5-4.5 6.7-.7z" />
    </svg>
  )
}

export default function StarHuntHud({
  inWorld,
  playerName,
}: {
  inWorld: boolean
  playerName: string | null
}) {
  // Who is hunting follows who is in the world.
  useEffect(() => {
    setStarPlayer(inWorld ? playerName : null)
  }, [inWorld, playerName])

  useSyncExternalStore(subscribeStarHunt, starHuntVersion, starHuntVersion)
  const count = starFoundCount()
  const badge = starHasBadge()

  const [toast, setToast] = useState<Toast | null>(null)
  const [bump, setBump] = useState(0)
  const [hintOn, setHintOn] = useState(false)
  const [reading, setReading] = useState<Reading>(null)
  const [infoOpen, setInfoOpen] = useState(false)
  const toastTimer = useRef<number | undefined>(undefined)

  // A find: toast, and a little bump on the counter.
  useEffect(
    () =>
      onStarFound((event: StarEvent) => {
        const text = event.finder
          ? `Star Finder! All ${event.total} stars found · +${event.tokens} tokens`
          : `Star ${event.count} of ${event.total} · +${event.tokens} tokens`
        setToast({ key: Date.now(), text, finder: event.finder })
        setBump((b) => b + 1)
        window.clearTimeout(toastTimer.current)
        toastTimer.current = window.setTimeout(() => setToast(null), event.finder ? FINDER_MS : TOAST_MS)
      }),
    [],
  )
  useEffect(() => () => window.clearTimeout(toastTimer.current), [])

  const hintAvailable = inWorld && count >= HINT_UNLOCK && count < STAR_TOTAL
  const showCompass = hintAvailable && hintOn

  // Ask the Canvas for a reading only while the arrow is up.
  useEffect(() => {
    starCompass.wanted = showCompass
    if (!showCompass) return
    const poll = () => {
      if (starCompass.target < 0) {
        setReading((prev) => (prev === null ? prev : null))
        return
      }
      const next = { bearing: starCompass.bearing, word: distanceWord(starCompass.distance) }
      setReading((prev) =>
        prev && prev.bearing === next.bearing && prev.word === next.word ? prev : next,
      )
    }
    poll()
    const timer = window.setInterval(poll, COMPASS_POLL_MS)
    return () => {
      window.clearInterval(timer)
      starCompass.wanted = false
    }
  }, [showCompass])

  if (!inWorld) return null

  const complete = count >= STAR_TOTAL
  const counterLabel = complete && badge
    ? `Star hunt: all ${STAR_TOTAL} stars found. Star Finder badge earned.`
    : `Star hunt: ${count} of ${STAR_TOTAL} stars found. Show how it works.`

  return (
    <div className="pointer-events-none absolute bottom-[calc(50%+2.4rem)] left-0 z-20 flex max-w-[calc(100vw-1rem)] flex-col items-start gap-1.5 pl-[calc(0.75rem+env(safe-area-inset-left))] sm:pl-[calc(1.5rem+env(safe-area-inset-left))]">
      {hintAvailable && (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setHintOn((on) => !on)}
            aria-pressed={hintOn}
            title="Point me towards a star"
            className={`pointer-events-auto rounded-full border px-2.5 py-1 text-[0.68rem] font-semibold shadow-sm backdrop-blur-md transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 active:scale-95 pointer-coarse:min-h-9 ${
              hintOn
                ? 'border-amber-300/60 bg-amber-300 text-stone-900'
                : 'border-white/12 bg-slate-950/55 text-white/85 hover:bg-slate-900/70'
            }`}
          >
            Hint
          </button>

          {showCompass && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-full border border-white/12 bg-slate-950/60 py-1 pr-3 pl-1.5 text-[0.72rem] whitespace-nowrap text-white/85 shadow-sm backdrop-blur-md"
            >
              {reading ? (
                <>
                  <svg
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                    className="h-5 w-5 text-amber-300 transition-transform duration-300 motion-reduce:transition-none"
                    style={{ transform: `rotate(${reading.bearing}rad)` }}
                  >
                    <circle cx="12" cy="12" r="10.5" fill="none" stroke="currentColor" strokeOpacity="0.35" />
                    <path d="M12 4.5l4.2 9.5L12 11.8 7.8 14z" fill="currentColor" />
                  </svg>
                  <span>
                    A star is <span className="font-semibold text-amber-200">{reading.word}</span>
                    <span className="sr-only">, {describeBearing(reading.bearing)}</span>
                  </span>
                </>
              ) : (
                <span className="pl-1.5">Looking…</span>
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex items-center gap-2">
        {/* Same tile as the passport button below it, so the two read as a pair. */}
        <button
          type="button"
          onClick={() => setInfoOpen((open) => !open)}
          aria-expanded={infoOpen}
          aria-label={counterLabel}
          title="Star hunt"
          className={`pointer-events-auto flex shrink-0 flex-col items-center gap-0.5 rounded-2xl border px-2 py-2 shadow-sm backdrop-blur-md transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 active:scale-95 pointer-coarse:min-h-11 pointer-coarse:min-w-11 ${
            complete
              ? 'border-amber-300/50 bg-amber-300/20 text-amber-100'
              : 'border-white/12 bg-slate-950/55 text-amber-100 hover:bg-slate-900/70'
          }`}
        >
          <span key={bump} className={`flex ${bump ? 'starhunt-bump' : ''}`}>
            <StarGlyph className="h-[22px] w-[22px] text-amber-300" />
          </span>
          <span aria-hidden="true" className="text-[0.62rem] leading-none font-bold tabular-nums">
            {count}/{STAR_TOTAL}
          </span>
        </button>

        <div className="flex min-w-0 flex-col items-start gap-1.5">
          {toast && (
            <div
              key={toast.key}
              aria-hidden="true"
              className={`starhunt-toast relative flex items-center gap-2 rounded-2xl border border-amber-300/40 bg-slate-950/75 px-3.5 py-1.5 font-semibold text-amber-100 shadow-lg backdrop-blur-md ${
                toast.finder ? 'text-[0.9rem]' : 'text-[0.8rem]'
              }`}
              style={{ '--starhunt-life': `${(toast.finder ? FINDER_MS : TOAST_MS) / 1000}s` } as CSSProperties}
            >
              <StarGlyph className="h-4 w-4 shrink-0 text-amber-300" />
              <span>{toast.text}</span>
              {toast.finder && <Celebration />}
            </div>
          )}

          {infoOpen && (
            <p className="pointer-events-auto max-w-[16rem] rounded-xl border border-white/12 bg-slate-950/80 px-3 py-2 text-[0.74rem] leading-snug text-white/85 shadow-sm backdrop-blur-md">
              {complete
                ? `You found all ${STAR_TOTAL} golden stars. Star Finder badge earned!`
                : `${STAR_TOTAL} golden stars are hidden round the festival. Walk into one to collect it: +${STAR_TOKENS} tokens each, +${FINDER_BONUS_TOKENS} more for all ${STAR_TOTAL}.`}
              {!complete && count < HINT_UNLOCK && (
                <span className="mt-1 block text-white/55">Find {HINT_UNLOCK} to unlock a hint.</span>
              )}
            </p>
          )}
        </div>
      </div>

      {/* Announced once per find; the visible toast is aria-hidden. */}
      <p className="sr-only" aria-live="polite">
        {toast?.text ?? ''}
      </p>
    </div>
  )
}

/** Twelve little stars flying out from the toast. CSS only; not drawn for reduced motion. */
function Celebration() {
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-0">
      {Array.from({ length: 12 }, (_, i) => (
        <StarGlyph
          key={i}
          className="starhunt-ray text-amber-300"
          style={
            {
              '--angle': `${i * 30}deg`,
              '--delay': `${(i % 3) * 0.12}s`,
              '--reach': `${70 + (i % 4) * 18}px`,
            } as CSSProperties
          }
        />
      ))}
    </span>
  )
}

function describeBearing(bearing: number): string {
  const eighth = Math.round(bearing / (Math.PI / 4))
  switch (eighth) {
    case 0:
      return 'straight ahead'
    case 1:
      return 'ahead to the right'
    case 2:
      return 'to your right'
    case 3:
      return 'behind you to the right'
    case -1:
      return 'ahead to the left'
    case -2:
      return 'to your left'
    case -3:
      return 'behind you to the left'
    default:
      return 'behind you'
  }
}
