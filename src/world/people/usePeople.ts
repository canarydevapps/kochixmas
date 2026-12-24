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
import { loadPortraits, type Portraits } from './portraits'

/** Still loading, loaded, or not coming. */
export type Loaded<T> = T | null | 'failed'

/**
 * A promise as something React can subscribe to. The load starts with the
 * first subscriber, not at import: nothing here costs anything on a page that
 * never shows a person.
 */
function resource<T>(load: () => Promise<T>) {
  let value: Loaded<T> = null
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
        load().then(settle, () => settle('failed'))
      }
      return () => {
        listeners.delete(listener)
      }
    },
    read: (): Loaded<T> => value,
  }
}

const people = resource<People>(loadPeople)
const portraits = resource<Portraits>(loadPortraits)

/** The loaded figures; null while loading; 'failed' if they will not arrive. */
export function usePeople(): Loaded<People> {
  return useSyncExternalStore(people.subscribe, people.read, people.read)
}

/** Everyone's portrait by person id; null while loading; 'failed' if none. */
export function usePortraits(): Loaded<Portraits> {
  return useSyncExternalStore(portraits.subscribe, portraits.read, portraits.read)
}
