/**
 * Greetings state, shared by the DOM overlay and the 3D layer.
 *
 * Same pattern as src/world/social/bus.ts: one module-level object. The DOM
 * side re-renders through `useGreetings` (useSyncExternalStore) only when
 * something discrete changes — a target comes into reach, a card arrives, a
 * menu opens. The 3D side never re-renders: it drains the sparkle queue and
 * reads `greetingsStore.state` from inside useFrame.
 */

import { useSyncExternalStore } from 'react'

import {
  GREETINGS_STORAGE_KEY,
  MAX_SAVED_CARDS,
  parseSavedGreetings,
  serializeSavedGreetings,
  type SavedCard,
} from './logic'

export type GreetTarget = { id: string; name: string }

export type InboxCard = {
  key: number
  fromId: string
  fromName: string
  code: number
  at: number
}

export type GreetingsState = {
  /** Who "Greet" means right now (nearest player in front), or null. */
  target: GreetTarget | null
  /** The send menu is open for this player. */
  menu: GreetTarget | null
  /** Cards on screen right now, oldest first. */
  inbox: readonly InboxCard[]
  /** Collected this visit, newest first. Persisted. */
  cards: readonly SavedCard[]
  /** Incoming greetings are dropped while muted. Persisted. */
  muted: boolean
  /** Senders whose greetings are dropped for this session: id -> name. */
  blocked: ReadonlyMap<string, string>
  cardsOpen: boolean
  /** A short status line ("Wait a moment..."), cleared after a few seconds. */
  notice: string | null
}

/** Cards on screen at once; a fourth pushes the oldest off. */
export const MAX_INBOX = 3
const NOTICE_MS = 3500

/** Sparkles waiting for the 3D layer. `id` null means the local player. */
export type SparkleRequest = { id: string | null; at: number }
const SPARKLE_CAPACITY = 8

type Listener = () => void

function readStorage(): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(GREETINGS_STORAGE_KEY)
  } catch {
    return null
  }
}

function writeStorage(text: string): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(GREETINGS_STORAGE_KEY, text)
  } catch {
    /* private mode or full: cards simply will not survive a reload */
  }
}

class GreetingsStore {
  private listeners = new Set<Listener>()
  private loaded = false
  private nextKey = 1
  private noticeTimer: ReturnType<typeof setTimeout> | null = null
  private readonly sparkles: SparkleRequest[] = []

  state: GreetingsState = {
    target: null,
    menu: null,
    inbox: [],
    cards: [],
    muted: false,
    blocked: new Map(),
    cardsOpen: false,
    notice: null,
  }

  /** Loads saved cards and the mute flag once, on first use in a browser. */
  ensureLoaded(now = Date.now()): void {
    if (this.loaded) return
    this.loaded = true
    const saved = parseSavedGreetings(readStorage(), now)
    this.state = { ...this.state, cards: saved.cards, muted: saved.muted }
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): GreetingsState => this.state

  private set(patch: Partial<GreetingsState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) {
      try {
        listener()
      } catch (cause) {
        console.warn('[greetings] listener threw', cause)
      }
    }
  }

  private persist(): void {
    writeStorage(serializeSavedGreetings({ muted: this.state.muted, cards: [...this.state.cards] }))
  }

  setTarget(target: GreetTarget | null): void {
    const current = this.state.target
    if (current === target) return
    if (current !== null && target !== null && current.id === target.id && current.name === target.name) return
    this.set({ target })
  }

  openMenu(target: GreetTarget): void {
    this.set({ menu: target, cardsOpen: false })
  }

  closeMenu(): void {
    if (this.state.menu !== null) this.set({ menu: null })
  }

  /** Shows a card and files it in the Cards list. */
  receive(fromId: string, fromName: string, code: number, at: number): InboxCard {
    this.ensureLoaded(at)
    const card: InboxCard = { key: this.nextKey++, fromId, fromName, code, at }
    const inbox = [...this.state.inbox, card]
    while (inbox.length > MAX_INBOX) inbox.shift()
    const cards = [{ from: fromName, code, at }, ...this.state.cards].slice(0, MAX_SAVED_CARDS)
    this.set({ inbox, cards })
    this.persist()
    return card
  }

  dismiss(key: number): void {
    const inbox = this.state.inbox.filter((c) => c.key !== key)
    if (inbox.length !== this.state.inbox.length) this.set({ inbox })
  }

  setMuted(muted: boolean): void {
    this.ensureLoaded()
    if (this.state.muted === muted) return
    // Muting also clears what is on screen: "stop" should mean stop.
    this.set(muted ? { muted, inbox: [] } : { muted })
    this.persist()
  }

  block(id: string, name: string): void {
    const blocked = new Map(this.state.blocked)
    blocked.set(id, name)
    const inbox = this.state.inbox.filter((c) => c.fromId !== id)
    const menu = this.state.menu?.id === id ? null : this.state.menu
    this.set({ blocked, inbox, menu })
  }

  unblock(id: string): void {
    if (!this.state.blocked.has(id)) return
    const blocked = new Map(this.state.blocked)
    blocked.delete(id)
    this.set({ blocked })
  }

  isBlocked(id: string): boolean {
    return this.state.blocked.has(id)
  }

  clearCards(): void {
    this.set({ cards: [] })
    this.persist()
  }

  setCardsOpen(open: boolean): void {
    this.ensureLoaded()
    if (this.state.cardsOpen !== open) this.set(open ? { cardsOpen: true, menu: null } : { cardsOpen: false })
  }

  notify(text: string): void {
    if (this.noticeTimer !== null) clearTimeout(this.noticeTimer)
    this.noticeTimer = setTimeout(() => {
      this.noticeTimer = null
      this.set({ notice: null })
    }, NOTICE_MS)
    this.set({ notice: text })
  }

  /** Queues a sparkle over a player's head (null: over your own). */
  queueSparkle(id: string | null, at: number): void {
    if (this.sparkles.length >= SPARKLE_CAPACITY) this.sparkles.shift()
    this.sparkles.push({ id, at })
  }

  /** Takes queued sparkles into `out`; returns how many. Allocation-free. */
  drainSparkles(out: SparkleRequest[]): number {
    const n = this.sparkles.length
    for (let i = 0; i < n; i++) {
      const src = this.sparkles[i]
      const dst = out[i]
      if (dst === undefined) out[i] = { id: src.id, at: src.at }
      else {
        dst.id = src.id
        dst.at = src.at
      }
    }
    this.sparkles.length = 0
    return n
  }

  /** Leaving the world: everything transient goes; saved cards and mute stay. */
  resetSession(): void {
    this.sparkles.length = 0
    this.set({ target: null, menu: null, inbox: [], cardsOpen: false, notice: null })
  }

  /** For tests. */
  resetAll(): void {
    this.loaded = false
    this.sparkles.length = 0
    if (this.noticeTimer !== null) clearTimeout(this.noticeTimer)
    this.noticeTimer = null
    this.state = {
      target: null,
      menu: null,
      inbox: [],
      cards: [],
      muted: false,
      blocked: new Map(),
      cardsOpen: false,
      notice: null,
    }
  }
}

export const greetingsStore = new GreetingsStore()

export function useGreetings(): GreetingsState {
  return useSyncExternalStore(
    greetingsStore.subscribe,
    greetingsStore.getSnapshot,
    greetingsStore.getSnapshot,
  )
}
