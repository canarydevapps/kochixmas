import { useEffect, useState } from 'react'

/**
 * Does this visitor ask the OS to keep motion down?
 *
 * Tailwind's `motion-reduce:` variant covers CSS, but three of the things that
 * move here are not CSS — the turntable in the avatar picker, the pulse on the
 * "near you" dots, and the entry panel's own transitions. Those need the answer
 * as a boolean in React, so this is the one place that reads the query.
 *
 * Live, not read-once: macOS and Windows both let you flip this setting while
 * the tab is open, and someone who turns it on mid-session has almost certainly
 * just been made ill by something on screen.
 */
const QUERY = '(prefers-reduced-motion: reduce)'

function read(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia(QUERY).matches
}

export function usePrefersReducedMotion(): boolean {
  // Read during the first render, not in an effect: the picker would otherwise
  // spin for one frame before being told not to.
  const [reduced, setReduced] = useState(read)

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const query = window.matchMedia(QUERY)
    const sync = () => setReduced(query.matches)
    sync()
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])

  return reduced
}
