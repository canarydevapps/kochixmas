import { useEffect, useState } from 'react'
import { useLoadProgress } from '../world/loading/progress'
// For its side effect: three's loaders report into the progress above.
import '../world/loading/threeAssets'

/**
 * "Loading the world · 46%", a thin bar, and the step under way:
 * "Preparing graphics (48/104)".
 *
 * It sits under the New-Year clock in the lobby, deliberately smaller and
 * quieter than it: the big numbers count down to 2027, this counts the world
 * coming up, and it says so in words. No seconds: see world/loading/stages.ts
 * for why a time estimate was dropped.
 *
 * CHEAP BY CONSTRUCTION. Plain DOM outside the canvas, re-rendered at most 5
 * times a second by the store. Some stages freeze the main thread for seconds
 * (the scene build, the first uploads) and nothing can re-render then, so the
 * track carries a moving highlight on `transform` alone, which the compositor
 * keeps running through a freeze: the bar never looks dead.
 */

const FADE_MS = 600

export default function WorldLoading({ show }: { show: boolean }) {
  const progress = useLoadProgress()
  const [gone, setGone] = useState(progress.ready)

  useEffect(() => {
    if (!progress.ready) return
    const id = setTimeout(() => setGone(true), FADE_MS)
    return () => clearTimeout(id)
  }, [progress.ready])

  if (!show || gone) return null

  const { ready, percent, line, fraction } = progress
  return (
    <div
      className={`flex flex-col items-center gap-1.5 transition-opacity ease-out ${ready ? 'opacity-0' : 'opacity-100'}`}
      style={{ transitionDuration: `${FADE_MS}ms` }}
    >
      <p className="text-[0.68rem] text-white/80 tabular-nums sm:text-xs">
        <span className="text-white/55">Loading the world</span>
        <span aria-hidden="true" className="px-1.5 text-white/30">·</span>
        <span className="font-medium text-white/90">{percent}</span>
      </p>
      <div
        role="progressbar"
        aria-label="Loading the world"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(fraction * 100)}
        aria-valuetext={`${percent}, ${line}`}
        className="relative h-[3px] w-48 overflow-hidden rounded-full bg-white/12 sm:w-60"
      >
        <div
          className="h-full w-full origin-left rounded-full bg-gradient-to-r from-amber-200 to-amber-400 transition-transform duration-500 ease-out"
          style={{ transform: `scaleX(${fraction})` }}
        />
        <div
          aria-hidden="true"
          className="absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/45 to-transparent will-change-transform motion-safe:animate-shimmer motion-reduce:hidden"
        />
      </div>
      <p aria-hidden="true" className="text-[0.58rem] tracking-[0.08em] text-white/45 tabular-nums sm:text-[0.62rem]">
        {ready ? 'Here it comes' : line}
      </p>
      {/* Spoken when the step changes, not on every tick of its count. */}
      <span aria-live="polite" className="sr-only">
        {ready ? 'The world is ready' : progress.label}
      </span>
    </div>
  )
}
