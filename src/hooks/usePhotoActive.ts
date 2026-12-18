import { useEffect, useState } from 'react'
import { socialBus } from '../world/social'

/**
 * Whether photo mode is open, and nothing else.
 *
 * `useSocialReadout()` re-renders on any of its twelve fields (crowd roar, name
 * tags drawn, emote cooldown...), several times a second. The overlay wrappers
 * that hide chrome in photo mode only need this one bit, so they read it here
 * and re-render only when it flips. Photo mode opens and closes through bus
 * events, so subscribing is enough; the slow poll is a safety net.
 */
export function usePhotoActive(): boolean {
  const [active, setActive] = useState(() => socialBus.readout.photoActive)

  useEffect(() => {
    const read = () => setActive(socialBus.readout.photoActive)
    const unsubscribe = socialBus.subscribe(read)
    const timer = window.setInterval(read, 1000)
    return () => {
      unsubscribe()
      window.clearInterval(timer)
    }
  }, [])

  return active
}
