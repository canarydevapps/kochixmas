import { EVENT } from '../event'
import type { Countdown as CountdownValue } from '../hooks/useCountdown'

const pad = (value: number) => String(value).padStart(2, '0')

type CountdownProps = {
  value: CountdownValue
  /** Hidden when the 3D world isn't rendering — there's nothing to drag. */
  showControlsHint?: boolean
  /** Walking the world needs a different hint than orbiting it. */
  firstPerson?: boolean
}

function Unit({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex flex-col items-center">
      <span className="font-mono text-3xl leading-none font-semibold tabular-nums text-white sm:text-5xl">
        {value}
      </span>
      <span className="mt-1.5 text-[0.6rem] tracking-[0.25em] text-white/45 uppercase sm:text-[0.65rem]">
        {label}
      </span>
    </div>
  )
}

/** Deliberately sparse — the world is the point, this just keeps the time. */
export default function Countdown({
  value,
  showControlsHint = true,
  firstPerson = false,
}: CountdownProps) {
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-5 sm:p-8">
      <header className="text-center">
        <p className="text-base font-semibold tracking-[0.3em] text-white/85 lowercase sm:text-xl">
          {EVENT.brand}
        </p>
        <p className="mt-1 text-[0.55rem] tracking-[0.4em] text-white/40 uppercase sm:text-[0.65rem]">
          {EVENT.venue} · {EVENT.city}
        </p>
      </header>

      <footer className="flex flex-col items-center gap-3">
        {value.arrived ? (
          <p className="bg-gradient-to-b from-amber-200 to-amber-400 bg-clip-text text-5xl font-bold tracking-tight text-transparent drop-shadow-lg sm:text-8xl">
            Happy New Year {EVENT.year}
          </p>
        ) : (
          <>
            <div className="flex items-start gap-5 sm:gap-9">
              <Unit value={String(value.days)} label="Days" />
              <Unit value={pad(value.hours)} label="Hours" />
              <Unit value={pad(value.minutes)} label="Minutes" />
              <Unit value={pad(value.seconds)} label="Seconds" />
            </div>
            <p className="text-[0.6rem] tracking-[0.35em] text-white/40 uppercase sm:text-xs">
              to {EVENT.year}
            </p>
          </>
        )}

        {showControlsHint && (
          <p className="mt-1 text-[0.6rem] text-white/25 sm:text-[0.65rem]">
            {firstPerson
              ? 'drag to look · W A S D or hold to walk'
              : 'drag to look around · scroll to zoom'}
          </p>
        )}
      </footer>
    </div>
  )
}
