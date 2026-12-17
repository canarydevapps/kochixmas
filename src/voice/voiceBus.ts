/**
 * voiceBus — a tiny typed event emitter that publishes what proximity voice is
 * doing, so other systems can react without importing anything from `src/voice`.
 *
 * WHY a bus instead of props: the music/ambience engine, the avatar renderer and
 * the voice stack are owned by different parts of the app and mount in any order.
 * A module-level bus with a replayed last value means a late subscriber (the
 * audio engine mounting after someone has already started talking) still gets the
 * current state immediately instead of waiting for the next change.
 *
 * Consumers only ever read. `publish` is called by useProximityVoice.
 *
 * Typical consumer (music/ambience engine):
 *
 *   import { voiceBus } from '../voice/voiceBus'
 *   useEffect(() => voiceBus.on('state', ({ ducking }) => {
 *     musicGain.gain.setTargetAtTime(ducking ? 0.35 : 1, ctx.currentTime, 0.12)
 *   }), [])
 */

export type VoiceBusState = {
  /**
   * True while somebody within 5 m is talking. Music/ambience should dip a
   * little (around -9 dB is plenty) and come back when it goes false. It is
   * already hysteresis-smoothed by the publisher, so you can follow it directly
   * without debouncing again.
   */
  ducking: boolean
  /** Player ids currently detected as speaking, including the local player. */
  speakingIds: string[]
  /**
   * Additive to the agreed contract, but needed to honour "a blocked player is
   * neither heard nor seen": the avatar renderer should skip these ids entirely.
   */
  blockedIds: string[]
}

export const INITIAL_VOICE_STATE: VoiceBusState = {
  ducking: false,
  speakingIds: [],
  blockedIds: [],
}

/** Only one topic today; named so call sites read as a normal emitter. */
export type VoiceBusEvent = 'state'

type Listener = (value: VoiceBusState) => void

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false
  return true
}

class VoiceBus {
  #state: VoiceBusState = INITIAL_VOICE_STATE
  readonly #listeners = new Set<Listener>()

  /** The last published state. Safe to read at any time, including during render. */
  get state(): VoiceBusState {
    return this.#state
  }

  /**
   * Subscribe. The listener is called once straight away with the current state
   * (see the WHY above) and then on every change. Returns an unsubscribe
   * function, which is also a valid React effect cleanup.
   */
  on(event: VoiceBusEvent, listener: Listener): () => void {
    void event // keeps call sites future-proof if a second topic is ever added
    this.#listeners.add(listener)
    listener(this.#state)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  /**
   * Publish a new state. Ignored when nothing actually changed — voice updates
   * tick at ~10 Hz and we do not want to wake every consumer ten times a second
   * for an unchanged value.
   */
  publish(next: VoiceBusState): void {
    const prev = this.#state
    if (
      prev.ducking === next.ducking &&
      sameIds(prev.speakingIds, next.speakingIds) &&
      sameIds(prev.blockedIds, next.blockedIds)
    ) {
      return
    }
    this.#state = next
    for (const listener of this.#listeners) {
      // One bad consumer must not break the rest of the fan-out, nor the
      // voice loop that called us.
      try {
        listener(next)
      } catch (error) {
        console.warn('[voiceBus] listener threw', error)
      }
    }
  }

  /** Back to silence — used when voice shuts down so consumers un-duck. */
  reset(): void {
    this.publish(INITIAL_VOICE_STATE)
  }
}

export const voiceBus = new VoiceBus()
