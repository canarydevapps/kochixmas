/**
 * The real people, for React components outside the world's canvas (the entry
 * panel's picker and preview).
 *
 * Both hooks ride the same cached promises as the world itself, so mounting
 * the picker downloads nothing a second time, and a component that mounts
 * after the load has finished gets its answer on the first render instead of
 * flashing a placeholder.
 */

import { useSyncExternalStore } from 'react'
import { loadPeople, type People } from './assets'
import { afterWorldFrame, keptPortraits, loadPortraits, type Portraits } from './portraits'

/** Still loading, loaded, or not coming. */
export type Loaded<T> = T | null | 'failed'

/**
 * A promise as something React can subscribe to. The load starts with the
 * first subscriber, not at import: nothing here costs anything on a page that
 * never shows a person.
 */
function resource<T>(load: () => Promise<T>, initial: () => T | null = () => null) {
  let value: Loaded<T> | undefined
  const read = (): Loaded<T> => (value ??= initial())
  let started = false
  const listeners = new Set<() => void>()
  const settle = (next: Loaded<T>) => {
    value = next
    for (const listener of listeners) listener()
  }
  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      if (!started) {
        started = true
        // A failure keeps what `initial` already had, rather than throwing a
        // face that is on screen away.
        load().then(settle, () => settle(read() ?? 'failed'))
      }
      return () => {
        listeners.delete(listener)
      }
    },
    read,
  }
}

const people = resource<People>(loadPeople)
/*
 * Seeded with the pictures kept from an earlier visit (portraitCache.ts), so a
 * returning visitor's own face is on the welcome card on the first paint, not
 * after the world's first frame. Empty kept set -> null, i.e. "still loading".
 */
const portraits = resource<Portraits>(loadPortraits, () => {
  const kept = keptPortraits()
  return kept.size > 0 ? kept : null
})
const worldFrame = resource<true>(() => afterWorldFrame().then(() => true as const))

/** The loaded figures; null while loading; 'failed' if they will not arrive. */
export function usePeople(): Loaded<People> {
  return useSyncExternalStore(people.subscribe, people.read, people.read)
}

/** Everyone's portrait by person id; null while loading; 'failed' if none. */
export function usePortraits(): Loaded<Portraits> {
  return useSyncExternalStore(portraits.subscribe, portraits.read, portraits.read)
}

/**
 * True once the world has drawn its first frame (or given up waiting; see
 * `afterWorldFrame`). A second WebGL canvas started before that compiles and
 * uploads behind the world's whole first-frame queue, synchronously, on the
 * main thread -- measured at ~3 s for the entry panel's preview figure.
 */
export function useWorldDrawn(): boolean {
  return useSyncExternalStore(worldFrame.subscribe, worldFrame.read, worldFrame.read) === true
}
