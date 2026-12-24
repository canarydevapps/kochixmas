/**
 * The moment the wish box burns: "Let it go. Happy New Year!", and, for a
 * player who dropped a slip, their own words drifting up and fading into the
 * fire. Only they ever see those words.
 *
 * Animated with the Web Animations API, so it needs nothing added to the
 * stylesheet, and it holds still for anyone who asked for reduced motion.
 */

import { useEffect, useRef } from 'react'

import type { Moment } from '../../world/activities/store'
import { MOMENT_MS } from '../../world/activities/midnight'

export default function LetItGoMoment({ moment }: { moment: Moment }) {
  const root = useRef<HTMLDivElement>(null)
  const words = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const reduce =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
    const animations: Animation[] = []
    if (root.current) {
      animations.push(
        root.current.animate(
          [
            { opacity: 0 },
            { opacity: 1, offset: 0.1 },
            { opacity: 1, offset: 0.82 },
            { opacity: 0 },
          ],
          { duration: MOMENT_MS, fill: 'forwards', easing: 'ease-out' },
        ),
      )
    }
    if (words.current) {
      animations.push(
        words.current.animate(
          reduce
            ? [{ opacity: 1 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }]
            : [
                { opacity: 1, transform: 'translateY(0)', filter: 'blur(0)', color: '#ffffff' },
                { opacity: 1, transform: 'translateY(0)', filter: 'blur(0)', color: '#ffe7b0', offset: 0.3 },
                { opacity: 0.8, color: '#ffae4a', offset: 0.6 },
                { opacity: 0, transform: 'translateY(-3.5rem)', filter: 'blur(6px)', color: '#ff7a1a' },
              ],
          { duration: MOMENT_MS * 0.8, fill: 'forwards', easing: 'ease-in' },
        ),
      )
    }
    return () => {
      for (const animation of animations) animation.cancel()
    }
  }, [moment])

  return (
    <div
      ref={root}
      className="pointer-events-none absolute inset-x-0 top-[30%] z-30 flex flex-col items-center gap-3 px-6 text-center"
      role="status"
      aria-live="polite"
    >
      {moment.words.length > 0 && (
        <div ref={words} className="flex max-w-lg flex-col gap-1">
          {moment.words.map((text, i) => (
            <p key={i} className="font-serif text-lg italic text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.8)]">
              “{text}”
            </p>
          ))}
        </div>
      )}
      <p className="font-serif text-3xl font-semibold text-amber-200 drop-shadow-[0_2px_12px_rgba(0,0,0,0.85)] sm:text-4xl">
        Let it go. Happy New Year!
      </p>
    </div>
  )
}
