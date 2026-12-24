/**
 * Which stall game is open, if any. A tiny external store so the "press E"
 * spots (registered outside React's tree order) and the overlay agree.
 */
import type { StallGameId } from './config'

let open: StallGameId | null = null
const listeners = new Set<() => void>()

export function openStallGame(): StallGameId | null {
  return open
}

export function setOpenStallGame(next: StallGameId | null): void {
  if (next === open) return
  open = next
  for (const listener of listeners) listener()
}

export function subscribeStallGame(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
