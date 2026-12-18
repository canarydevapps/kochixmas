import { useEffect, useState } from 'react'
import { localPose } from '../player/localPose'

/** Faster than a standing sway; the controller reports 0 when idle. */
const MOVING_SPEED = 0.05
const POLL_MS = 200

/**
 * True once the player has walked while `active`. It stays true for the life of
 * the component: callers that want a fresh start per visit remount it.
 *
 * First-visit help (the controls card, the hint line) should go away when the
 * visitor shows they have it, not on a timer that can expire while a dialog is
 * covering it. Polls the shared pose rather than subscribing to the
 * controller, so the overlay imports nothing from the 3D world.
 */
export function useFirstMove(active: boolean): boolean {
  const [moved, setMoved] = useState(false)

  useEffect(() => {
    if (!active || moved) return
    const id = window.setInterval(() => {
      if (localPose.speed > MOVING_SPEED) setMoved(true)
    }, POLL_MS)
    return () => window.clearInterval(id)
  }, [active, moved])

  return active && moved
}
