import { EVENT } from '../event'
import type { Countdown as CountdownValue } from '../hooks/useCountdown'

/**
 * The clock to midnight, in two sizes.
 *
 * `Countdown` is the lobby hero — the thing you see before you are anybody.
 * `CountdownStrip` is what survives into the world: one line, no bigger than
 * the brand beside it, because a visitor walking the promenade wants to see the
 * promenade. Same numbers, same source, two very different jobs.
 *
 * NOTE: this component only draws. Where it sits is the caller's business —
 * that is the whole reason the full-screen wrapper came out of here.
 */

const pad = (value: number) => String(value).padStart(2, '0')

/**
 * One sentence for screen readers, replacing four unlabelled numbers that a
 * screen reader would otherwise announce every single second. The visual digits
 * are hidden from the accessibility tree; this is what is actually read out.
 */
function spoken(value: CountdownValue): string {
  if (value.arrived) return `Happy New Year ${EVENT.year}`
  const parts: string[] = []
  if (value.days > 0) parts.push(`${value.days} day${value.days === 1 ? '' : 's'}`)
  if (value.hours > 0) parts.push(`${value.hours} hour${value.hours === 1 ? '' : 's'}`)
  parts.push(`${value.minutes} minute${value.minutes === 1 ? '' : 's'}`)
  return `${parts.join(', ')} until ${EVENT.year}`
}

function Unit({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex flex-col items-center">
      <span className="font-mono text-[2.1rem] leading-none font-semibold text-white tabular-nums sm:text-5xl">
        {value}
      </span>
      <span className="mt-1.5 text-[0.55rem] tracking-[0.22em] text-white/55 uppercase sm:text-[0.65rem]">
        {label}
      </span>
    </div>
  )
}

/**
 * The lobby clock. `aria-hidden` on the digits plus a single polite live region
 * means assistive tech hears "4 days, 2 hours, 11 minutes until 2027" when it
 * matters, not a torrent of bare integers.
 */
export default function Countdown({ value }: { value: CountdownValue }) {
  if (value.arrived) {
    return (
      <p className="bg-gradient-to-b from-amber-200 to-amber-400 bg-clip-text text-center text-[2.4rem] leading-tight font-bold tracking-tight text-transparent drop-shadow-lg sm:text-7xl">
        Happy New Year {EVENT.year}
      </p>
    )
  }

  return (
    <div className="flex flex-col items-center gap-2.5">
      <div aria-hidden="true" className="flex items-start gap-4 sm:gap-9">
        <Unit value={String(value.days)} label="Days" />
        <Unit value={pad(value.hours)} label="Hours" />
        <Unit value={pad(value.minutes)} label="Minutes" />
        <Unit value={pad(value.seconds)} label="Seconds" />
      </div>
      <p
        aria-hidden="true"
        className="text-[0.6rem] tracking-[0.3em] text-white/50 uppercase sm:text-xs"
      >
        to {EVENT.year}
      </p>
      {/*
        Updated once a minute's worth of change, not once a second: the text
        only mentions minutes, so re-announcing per tick would be noise. React
        re-renders this string every second but screen readers only speak a live
        region when its text actually changes.
      */}
      <span role="status" aria-live="polite" className="sr-only">
        {spoken(value)}
      </span>
    </div>
  )
}

/**
 * The in-world clock: `13d 04:22:10`. Monospaced and tabular so the digits do
 * not jitter the brand beside them every second.
 */
export function CountdownStrip({ value }: { value: CountdownValue }) {
  if (value.arrived) {
    return (
      <span className="text-[0.7rem] font-semibold tracking-wide text-amber-200">
        Happy New Year {EVENT.year}
      </span>
    )
  }

  return (
    <span className="flex items-baseline gap-1.5">
      <span
        aria-hidden="true"
        className="font-mono text-[0.78rem] leading-none font-medium text-white/90 tabular-nums"
      >
        {value.days > 0 && `${value.days}d `}
        {pad(value.hours)}:{pad(value.minutes)}:{pad(value.seconds)}
      </span>
      {/*
        Dropped below `sm`. On a 320px phone the pill and the identity chip
        opposite it have to share one row, and measured in Chrome those three
        words were the ~48px that pushed them into each other. The digits are
        the information; "to 2027" is the caption.
      */}
      <span
        aria-hidden="true"
        className="hidden text-[0.5rem] tracking-[0.18em] text-white/40 uppercase sm:inline"
      >
        to {EVENT.year}
      </span>
      <span className="sr-only">{spoken(value)}</span>
    </span>
  )
}
