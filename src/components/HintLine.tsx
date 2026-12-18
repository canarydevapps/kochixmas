import { useEffect, useState } from 'react'
import { useFirstMove } from '../hooks/useFirstMove'
import { usePhotoActive } from '../hooks/usePhotoActive'

const FADE_MS = 700

/**
 * One line at the top centre on arrival, so a first-timer knows what there is
 * to do: the critique found nothing on screen said where to go or what was
 * coming. It fades on the first step and is then removed, so it can never sit
 * over the scene or block a click.
 *
 * Not drawn below `sm`: on a phone the top edge belongs to the clock pill and
 * the identity chip, and there is no free centre between them.
 *
 * Mount it only while in the world: each visit then starts with it showing.
 * It hides itself in photo mode rather than being unmounted there, so leaving
 * photo mode does not bring back a hint the visitor already walked past.
 */
export default function HintLine() {
  const moved = useFirstMove(true)
  const [gone, setGone] = useState(false)
  const photoActive = usePhotoActive()

  useEffect(() => {
    if (!moved) return
    const id = window.setTimeout(() => setGone(true), FADE_MS)
    return () => window.clearTimeout(id)
  }, [moved])

  if (gone || photoActive) return null

  return (
    <p
      role="status"
      className={`pointer-events-none absolute top-[calc(1.5rem+env(safe-area-inset-top))] left-1/2 z-10 hidden -translate-x-1/2 rounded-full border border-white/12 bg-slate-950/55 px-4 py-1.5 text-[0.78rem] whitespace-nowrap text-white/85 shadow-sm backdrop-blur-md transition-opacity duration-700 sm:block ${
        moved ? 'opacity-0' : 'opacity-100'
      }`}
    >
      Walk the rain tree and the market ·{' '}
      <span className="font-semibold text-amber-300">fireworks build to midnight</span>
    </p>
  )
}
