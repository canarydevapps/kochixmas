/**
 * What the panels call. Each works online (the server places and shares) and
 * offline (the same rules run locally), and the caller does not need to know
 * which.
 */

import { serverNow } from '../../net/serverClock'
import { sendActivity } from './net'
import { RATE_MS, cleanText, encodeHang, encodeSlip } from './protocol'
import { activityState, applySlipped, hangLocal, notify, ownerToken, rememberMySlip } from './store'
import { nearestFreeSlot, slotNearest } from './slots'

export type ActionResult = 'sent' | 'local' | 'empty' | 'wait'

let lastHang = Number.NEGATIVE_INFINITY
let lastSlip = Number.NEGATIVE_INFINITY

/** Hang a resolution at the free slot nearest (x, z). */
export function hangResolution(text: string, name: string, x: number, z: number): ActionResult {
  const clean = cleanText(text)
  if (clean.length === 0) return 'empty'
  const now = Date.now()
  if (now - lastHang < RATE_MS) {
    notify('One moment — try again in a few seconds.')
    return 'wait'
  }
  lastHang = now
  const taken = new Set(activityState.stars.map((s) => s.slot))
  const slot = nearestFreeSlot(slotNearest(x, z), taken)
  if (sendActivity(encodeHang(clean, slot, ownerToken()))) return 'sent'
  hangLocal(clean, name.trim() || 'you', slot, serverNow())
  return 'local'
}

/**
 * Drop a slip. The words are kept on this device (for the moment they burn)
 * and NEVER passed to anything that talks to the network: `encodeSlip` takes no
 * arguments at all.
 */
export function dropSlip(text: string): ActionResult {
  const clean = cleanText(text)
  if (clean.length === 0) return 'empty'
  const now = Date.now()
  if (now - lastSlip < RATE_MS) {
    notify('One moment — try again in a few seconds.')
    return 'wait'
  }
  lastSlip = now
  rememberMySlip(clean, serverNow())
  if (sendActivity(encodeSlip())) return 'sent'
  applySlipped(serverNow(), true)
  return 'local'
}

/** For tests. */
export function resetActionClocks(): void {
  lastHang = Number.NEGATIVE_INFINITY
  lastSlip = Number.NEGATIVE_INFINITY
}
