import { useEffect, useState } from 'react'

/**
 * Is this a thumb rather than a mouse?
 *
 * Used to decide what the controls panel teaches ("drag to look" vs "W A S D")
 * and to keep the on-screen stick out of a desktop visitor's way. A touchscreen
 * laptop matches BOTH, and we would rather show a touch hint to someone poking
 * the glass than hide it, so `(pointer: coarse)` — the PRIMARY pointer — is the
 * query, matching TouchJoystick.
 *
 * Live rather than read-once because a tablet with a keyboard case attached or
 * removed flips this without reloading the page.
 */
const QUERY = '(pointer: coarse)'

function read(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia(QUERY).matches
}

export function useCoarsePointer(): boolean {
  const [coarse, setCoarse] = useState(read)

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const query = window.matchMedia(QUERY)
    const sync = () => setCoarse(query.matches)
    sync()
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])

  return coarse
}
