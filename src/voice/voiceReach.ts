/**
 * Per-peer voice reach: friends hear each other a bit further away.
 *
 * A multiplier on DISTANCE, not on volume. With a reach of 1.6 a friend 16 m
 * away is opened, ranked and panned as if they stood 10 m away — the edge of
 * the ordinary audible range — so they fade out over a longer walk instead of
 * being turned up. Nobody is ever louder than someone standing beside you.
 *
 * Written by whoever knows who your friends are (src/world/friends) and read by
 * the voice tick. A plain module, like `localPose`, so src/voice still imports
 * nothing from src/world. It never touches the microphone: it only changes how
 * far away people you can ALREADY hear may be.
 */

/** How much further a friend's voice carries. */
export const FRIEND_VOICE_REACH = 1.6
/** No peer is ever given more reach than this, whatever a caller asks. */
const MAX_REACH = 2

const reach = new Map<string, number>()

/** Sets one peer's reach. 1 (or anything not above it) removes the entry. */
export function setVoiceReach(peerId: string, multiplier: number): void {
  if (!Number.isFinite(multiplier) || multiplier <= 1) {
    reach.delete(peerId)
    return
  }
  reach.set(peerId, Math.min(MAX_REACH, multiplier))
}

export function clearVoiceReach(): void {
  reach.clear()
}

/** 1 for everyone who has not been given more. */
export function voiceReachFor(peerId: string): number {
  return reach.get(peerId) ?? 1
}
