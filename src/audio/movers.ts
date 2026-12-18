/**
 * MOVING SOUND SOURCES, published by whoever moves them.
 *
 * ---------------------------------------------------------------------------
 * WHY A REGISTRY AND NOT A PROP
 *
 * `useSpatialAudio` is mounted at the top of the app and `setMovers` replaces
 * the whole list at once. That is exactly right for a scene that owns every
 * mover — the traffic renderer did, when the streets were on — and exactly
 * wrong for a world where several modules each carry their own: the second
 * caller silences the first, and nothing in the type system notices.
 *
 * So a module with sound of its own publishes under its own key, mutates its
 * entries in place, and releases on unmount. The hook merges every key into
 * the emitter list it builds, alongside whatever the scene set directly. It is
 * the same pattern the water module uses for reflectors and the bridge for its
 * soffit, and it is here for the same reason: these modules are flat siblings
 * in the scene graph with no prop path between them.
 *
 * ---------------------------------------------------------------------------
 * HOW TO USE IT
 *
 *   const movers = useMemo(() => boats.map(makeEmitter), [boats])
 *   useEffect(() => {
 *     registerMovers('boats', movers)
 *     return () => releaseMovers('boats')
 *   }, [movers])
 *   useFrame(() => { for (...) { mover.x = boat.x; mover.vx = ... } })
 *
 * MUTATE, DO NOT REBUILD. The engine diffs loop voices on `key`: a new object
 * with the same key is fine, a CHANGED key stops and restarts the voice, which
 * is heard as a click. Keys must therefore be stable for the life of the
 * emitter, and the array the registry holds is read live — so writing new
 * values into the same objects every frame is both cheapest and correct.
 */

import type { SourceId } from './sources'

/** One source of sound that carries itself about the world. */
export type MovingEmitter = {
  /** Stable for the life of this emitter. The engine diffs on it. */
  readonly key: string
  readonly sourceId: SourceId
  /** World metres. Written every frame by whoever owns the thing. */
  x: number
  z: number
  /** Velocity in m/s, for Doppler. Zero is fine; absent is not. */
  vx: number
  vz: number
  /** Extra 0..1 trim: how big the rig is, how hard it is working. */
  gain: number
}

const published = new Map<string, readonly MovingEmitter[]>()

/** Publish a module's movers. Re-publishing under a key replaces that list. */
export function registerMovers(key: string, movers: readonly MovingEmitter[]): void {
  published.set(key, movers)
}

export function releaseMovers(key: string): void {
  published.delete(key)
}

/**
 * Visit every registered mover. Allocation-free, because this runs inside the
 * engine's own ~22 Hz emitter build and a few hundred throwaway arrays a second
 * is the kind of garbage that shows up as jank on a phone.
 */
export function eachMover(visit: (mover: MovingEmitter) => void): void {
  for (const list of published.values()) {
    for (const mover of list) visit(mover)
  }
}

/** How many movers are registered, for the debug overlay. */
export function moverCount(): number {
  let n = 0
  for (const list of published.values()) n += list.length
  return n
}

/** Clears the registry. For tests, so one suite cannot leak into the next. */
export function clearMovers(): void {
  published.clear()
}
