/**
 * The festival passport, on screen: the HUD button, the book, the stamp
 * animation, the "3 / 10" toast, the "hold still" hint and the celebration
 * when the set is complete. Also runs the stamping check.
 *
 * WHERE. The button sits on the LEFT EDGE, half way down: every corner is
 * spoken for (see App.tsx), the thumbstick is bottom-left and the help card
 * opens top-left, so mid-left is the one spot a thumb reaches that nothing
 * else uses. The toast and the hint are top-centre, under the hint line.
 *
 * THE CHECK runs at 5 Hz from `localPose` -- distance tests only, no
 * allocation -- rather than in a useFrame, so the stamping rule lives with the
 * UI it drives and nothing in the Canvas has to know about it.
 *
 * Photo mode hides all of it but keeps the check running; a stamp earned while
 * framing a shot plays its animation when photo mode closes.
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import { resetAvatarInput } from '../../avatar/useAvatarInput'
import { usePhotoActive } from '../../hooks/usePhotoActive'
import { localPose } from '../../player/localPose'
import { holdInteractions } from '../../world/interact/registry'
import {
  LANDMARKS,
  STAMP_TOTAL,
  attachBookKeys,
  collectStamp,
  createStampTracker,
  hasStamp,
  landmarkById,
  onStampCollected,
  passportState,
  subscribePassport,
  type StampEvent,
} from '../../world/passport'
import { playSetChime, playStampThump } from '../../world/passport/stampSound'
import PassportBook from './PassportBook'
import StampSeal, { StampGlyph } from './StampSeal'
import { stampTilt } from './stampTilt'
import './passport.css'

const CHECK_MS = 200
const BURST_MS = 2200
/** When in the burst the stamp hits the paper, for the thump. */
const SLAM_AT_MS = 300
const CELEBRATION_MS = 4200

/* -------------------------------------------------------------- pieces --- */

function PassportButton({
  count,
  pulse,
  onOpen,
}: {
  count: number
  pulse: number
  onOpen: () => void
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Festival passport, ${count} of ${STAMP_TOTAL} stamps`}
      aria-keyshortcuts="B"
      title="Festival passport (B)"
      // `key` restarts the pulse animation on every new stamp.
      key={pulse}
      className={`pointer-events-auto flex flex-col items-center gap-0.5 rounded-2xl border border-white/12 bg-slate-950/55 px-2 py-2 text-amber-100 shadow-sm backdrop-blur-md transition hover:bg-slate-900/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 active:scale-95 pointer-coarse:min-h-11 pointer-coarse:min-w-11 ${
        pulse > 0 ? 'passport-pulse' : ''
      }`}
    >
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 3.5h12.5a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5H5z" fill="#7a1f2b" stroke="#f5d48a" />
        <path d="M5 3.5v17" stroke="#f5d48a" />
        <circle cx="12" cy="11" r="3.6" stroke="#f5d48a" />
        <path d="M8.5 16.5h7" stroke="#f5d48a" />
      </svg>
      <span className="text-[0.62rem] leading-none font-bold tabular-nums">
        {count}/{STAMP_TOTAL}
      </span>
      <span className="hidden text-[0.5rem] leading-none text-white/45 pointer-fine:block">B</span>
    </button>
  )
}

function StampBurst({ event }: { event: StampEvent }) {
  const { landmark } = event
  const tilt = stampTilt(landmark.id)
  return (
    <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center" aria-hidden="true">
      <div className="passport-thud relative">
        <span
          className="passport-ink-ring absolute inset-0 rounded-full border-[6px]"
          style={{ borderColor: landmark.ink }}
        />
        <div
          className="passport-slam rounded-full bg-[#f7edd8]/92 p-2 shadow-[0_10px_40px_rgba(0,0,0,0.45)]"
          style={{ ['--tilt' as string]: `${tilt}deg` }}
        >
          <StampSeal
            id={landmark.id}
            name={landmark.name}
            icon={landmark.icon}
            ink={landmark.ink}
            inked
            tilt={false}
            className="h-40 w-40 sm:h-48 sm:w-48"
          />
        </div>
      </div>
    </div>
  )
}

function StampToast({ event }: { event: StampEvent }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-[calc(3.6rem+env(safe-area-inset-top))] z-30 flex justify-center px-3 sm:top-[calc(4.4rem+env(safe-area-inset-top))]">
      <div className="passport-toast flex items-center gap-2 rounded-full border border-amber-200/25 bg-slate-950/70 px-4 py-1.5 text-sm text-amber-50 shadow-lg backdrop-blur-md">
        <span style={{ color: event.landmark.ink }} className="rounded-full bg-amber-50 p-0.5">
          <StampGlyph icon={event.landmark.icon} size={16} />
        </span>
        <span className="font-semibold">{event.landmark.name}</span>
        <span className="text-amber-100/80 tabular-nums">
          {event.count} / {event.total} stamps
        </span>
        <span className="font-semibold text-amber-300">+{event.tokens}</span>
      </div>
    </div>
  )
}

const CONFETTI_COLOURS = ['#f59e0b', '#ef4444', '#22c55e', '#3b82f6', '#a855f7', '#ec4899', '#fde047']

function Celebration() {
  // Fixed per mount, so it does not reshuffle on re-render.
  const pieces = useMemo(
    () =>
      Array.from({ length: 44 }, (_, i) => ({
        left: `${(i * 37 + 11) % 100}%`,
        colour: CONFETTI_COLOURS[i % CONFETTI_COLOURS.length],
        delay: `${((i * 53) % 90) / 100}s`,
        fall: `${2.2 + ((i * 29) % 13) / 10}s`,
        drift: `${((i * 71) % 160) - 80}px`,
        spin: `${360 + ((i * 97) % 540)}deg`,
        round: i % 3 === 0,
      })),
    [],
  )
  return (
    <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden" aria-live="polite">
      {pieces.map((p, i) => (
        <span
          key={i}
          className="passport-confetti"
          style={{
            left: p.left,
            backgroundColor: p.colour,
            borderRadius: p.round ? '999px' : undefined,
            ['--delay' as string]: p.delay,
            ['--fall' as string]: p.fall,
            ['--drift' as string]: p.drift,
            ['--spin' as string]: p.spin,
          }}
        />
      ))}
      <div className="absolute inset-x-0 top-[28%] flex justify-center px-4">
        <div className="passport-badge-in passport-paper flex items-center gap-3 rounded-2xl px-5 py-3 shadow-2xl ring-2 ring-amber-400/70">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-amber-500 text-white shadow-md">
            <StampGlyph icon="star" size={28} />
          </span>
          <div>
            <p className="text-[0.6rem] font-semibold tracking-[0.22em] text-amber-900/70 uppercase">
              Badge earned
            </p>
            <p className="text-lg leading-tight font-bold text-amber-950">Kochi 2027 Explorer</p>
            <p className="text-xs text-amber-950/70">You found every stamp!</p>
          </div>
        </div>
      </div>
    </div>
  )
}

function DwellHint({ id, progress }: { id: string; progress: number }) {
  const landmark = landmarkById(id)
  if (!landmark) return null
  return (
    <div className="pointer-events-none absolute inset-x-0 top-[calc(3.6rem+env(safe-area-inset-top))] z-20 flex justify-center px-3 sm:top-[calc(4.4rem+env(safe-area-inset-top))]">
      <div className="flex items-center gap-2 rounded-full border border-white/12 bg-slate-950/60 px-3.5 py-1.5 text-xs text-amber-50 backdrop-blur-md">
        <span style={{ color: landmark.ink }} className="rounded-full bg-amber-50 p-0.5">
          <StampGlyph icon={landmark.icon} size={14} />
        </span>
        Stay here to stamp {landmark.name}
        <span className="relative block h-1 w-14 overflow-hidden rounded-full bg-white/15">
          <span
            className="absolute inset-y-0 left-0 rounded-full bg-amber-300 transition-[width] duration-200 ease-linear"
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </span>
      </div>
    </div>
  )
}

/* ----------------------------------------------------------- the HUD ---- */

export default function PassportHud({ inWorld }: { inWorld: boolean }) {
  const photoActive = usePhotoActive()
  const passport = useSyncExternalStore(subscribePassport, passportState, passportState)
  const count = Object.keys(passport.stamps).length

  const [open, setOpen] = useState(false)
  // The book shuts if the player leaves or photo mode opens. Adjusted during
  // render (React's "storing information from previous renders" pattern)
  // rather than in an effect, so there is no frame with it wrongly open.
  const visible = inWorld && !photoActive
  const [wasVisible, setWasVisible] = useState(visible)
  if (wasVisible !== visible) {
    setWasVisible(visible)
    if (!visible) setOpen(false)
  }
  const openRef = useRef(false)
  const photoActiveRef = useRef(photoActive)
  useEffect(() => {
    openRef.current = open
    photoActiveRef.current = photoActive
  }, [open, photoActive])
  const buttonRef = useRef<HTMLDivElement>(null)

  const [queue, setQueue] = useState<StampEvent[]>([])
  const [celebrating, setCelebrating] = useState(false)
  const [pulse, setPulse] = useState(0)
  const [dwell, setDwell] = useState<{ id: string; progress: number } | null>(null)

  const close = useCallback(() => setOpen(false), [])
  const toggle = useCallback(() => {
    if (photoActiveRef.current) return
    setOpen((value) => !value)
  }, [])

  /* The stamping check. */
  useEffect(() => {
    if (!inWorld) return
    const tracker = createStampTracker(LANDMARKS)
    let lastId: string | null = null
    let lastStep = -1
    const timer = window.setInterval(() => {
      const due = tracker.update(localPose.x, localPose.z, performance.now(), hasStamp)
      if (due) collectStamp(due)
      const { id, progress } = tracker.dwell
      const step = id ? Math.floor(progress * 10) : -1
      if (id !== lastId || step !== lastStep) {
        lastId = id
        lastStep = step
        setDwell(id ? { id, progress } : null)
      }
    }, CHECK_MS)
    return () => {
      window.clearInterval(timer)
      setDwell(null)
    }
  }, [inWorld])

  /* New stamps go into the animation queue. */
  useEffect(
    () =>
      onStampCollected((event) => {
        setQueue((items) => [...items, event])
      }),
    [],
  )

  /* Play the head of the queue, one at a time; held while photo mode is open. */
  const current = queue[0] ?? null
  useEffect(() => {
    if (!current || photoActive) return
    const thump = window.setTimeout(playStampThump, SLAM_AT_MS)
    const done = window.setTimeout(() => {
      setQueue((items) => items.slice(1))
      setPulse((n) => n + 1)
      if (current.completed) {
        setCelebrating(true)
        playSetChime()
      }
    }, BURST_MS)
    return () => {
      window.clearTimeout(thump)
      window.clearTimeout(done)
    }
  }, [current, photoActive])

  useEffect(() => {
    if (!celebrating) return
    const timer = window.setTimeout(() => setCelebrating(false), CELEBRATION_MS)
    return () => window.clearTimeout(timer)
  }, [celebrating])

  /* B and Escape, and nothing else reaching the game while the book is open. */
  useEffect(() => {
    if (!inWorld) return
    return attachBookKeys(window, {
      isOpen: () => openRef.current,
      toggle,
      close,
    })
  }, [inWorld, toggle, close])

  /* While open: no "press E", no keys still held from before, and the book
     closes itself if the player leaves or photo mode opens. */
  useEffect(() => {
    if (!open) return
    const release = holdInteractions()
    resetAvatarInput()
    const button = buttonRef.current
    return () => {
      release()
      button?.querySelector('button')?.focus({ preventScroll: true })
    }
  }, [open])


  if (!inWorld || photoActive) return null

  return (
    <>
      <div
        ref={buttonRef}
        className="pointer-events-none absolute top-1/2 left-0 z-20 -translate-y-1/2 pl-[calc(0.75rem+env(safe-area-inset-left))] sm:pl-[calc(1.5rem+env(safe-area-inset-left))]"
      >
        <PassportButton count={count} pulse={pulse} onOpen={() => setOpen(true)} />
      </div>

      {dwell && !current && <DwellHint id={dwell.id} progress={dwell.progress} />}
      {current && <StampBurst key={`${current.landmark.id}-b`} event={current} />}
      {current && <StampToast key={`${current.landmark.id}-t`} event={current} />}
      {celebrating && <Celebration />}
      {open && <PassportBook onClose={close} />}
      <p className="sr-only" aria-live="polite">
        {current ? `${current.landmark.name} stamped. ${current.count} of ${current.total} stamps.` : ''}
      </p>
    </>
  )
}
