/**
 * burstBus.ts — the channel from the sky to the ears.
 *
 * ## Why this file exists at all
 *
 * `useSpatialAudio` has published `api.firework(burst)` since the audio engine
 * was written, and `fireworkDelay.ts` behind it does the one genuinely clever
 * thing in the whole mix: it schedules the bang for `distance / 343` seconds
 * after the flash, which is what makes a shell over the harbour mouth read as a
 * kilometre away rather than painted on the inside of a helmet.
 *
 * Nothing ever called it. The fireworks have been silent for the entire life of
 * the project, and a `grep` for `audio.firework(` outside `src/audio/` returns
 * one hit: a comment in `ThirdPersonController.tsx` noting that it is on the
 * list of hooks "published by their owners and then written by nobody".
 *
 * The obvious wiring — have `Scene.tsx` pass `audio.firework` down into
 * `<Fireworks>` — is not available: three agents hold Scene.tsx and the
 * composition, and a prop threaded through them is a prop that gets reverted in
 * the next merge. So the engine PUBLISHES and the audio layer SUBSCRIBES, and
 * neither has to know the other exists. The subscription lives inside
 * `useSpatialAudio` itself, which means it cannot be bypassed by a caller who
 * forgets a prop: if the audio engine is mounted at all, it is listening.
 *
 * ## No delay here
 *
 * `publishBurst` is called at the VISIBLE break. The speed-of-sound delay, the
 * rate limit and the merging of a barrage into one report are all
 * `fireworkDelay.ts`'s job and are already written. Adding any timing here
 * would double it.
 *
 * ## Shape
 *
 * Deliberately the same subscribe/unsubscribe shape as `midnightBus` in
 * `pappanji/midnightSequence.ts` — `on()` returns its own cleanup, a throwing
 * subscriber is caught and logged rather than taking down the frame loop that
 * published. Unlike `midnightBus` there is no state channel and nothing is
 * replayed: a burst is an instant, and re-delivering last minute's bang to a
 * component that just mounted would be a lie.
 *
 * Pure module, no React, no three. The engine's `#break` runs inside a
 * `useFrame` callback, so this has to be callable from a hot loop: one `Set`
 * iteration over (in practice) one listener, no allocation per burst beyond the
 * caller's own argument object.
 */

/** A shell breaking, in WORLD survey metres. */
export type SkyBurst = {
  readonly x: number
  readonly z: number
  /** Shell size, 1 = ordinary. Scales level, not delay. */
  readonly size?: number
}

export type BurstListener = (burst: SkyBurst) => void

const listeners = new Set<BurstListener>()

/**
 * Subscribe to visible shell breaks. Returns an unsubscribe function, usable
 * directly as a `useEffect` cleanup.
 */
export function onBurst(listener: BurstListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Announce a shell breaking. Called from the fireworks engine at the moment the
 * break is drawn.
 *
 * Safe with zero subscribers — which is the normal case, because the audio
 * engine is only mounted once a visitor is in the world — and safe against a
 * subscriber that throws, because the caller is a render loop and must not be
 * taken down by the mixer.
 */
export function publishBurst(burst: SkyBurst): void {
  if (listeners.size === 0) return
  for (const listener of listeners) {
    try {
      listener(burst)
    } catch (error) {
      console.warn('[burstBus] listener threw', error)
    }
  }
}

/** How many subscribers there are. For tests and the dev overlay only. */
export function burstListenerCount(): number {
  return listeners.size
}
