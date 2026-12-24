/**
 * The DOM half of greetings: the "Greet <name>" chip, the send menu, received
 * cards at the side of the screen, and the Cards list.
 *
 * Who "Greet" means is worked out here at 8 Hz from the room's interpolated
 * players and `localPose` (like InteractPrompt), so nothing re-renders per
 * frame; the 3D half (src/world/greetings/GreetingsWorld) adds click/tap
 * targets on the bodies and the sparkles.
 *
 * Keys: G greets the player in front of you (opens the menu), Esc closes.
 * Both ignored while a text field has focus.
 */

import { useEffect, useRef, useState } from 'react'

import { usePhotoActive } from '../../hooks/usePhotoActive'
import type { RemotePlayerView } from '../../net/interpolation'
import type { RoomApi } from '../../net/useRoom'
import { localPose } from '../../player/localPose'
import {
  SendGuard,
  acceptGreeting,
  cardSenderName,
  pickGreetTarget,
  refusalText,
  GREET_REACH_M,
} from '../../world/greetings/logic'
import {
  MENU_PRESETS,
  WAVE_BACK_CODE,
  greetingFromCode,
} from '../../world/greetings/presets'
import { greetingsStore, useGreetings, type InboxCard } from '../../world/greetings/store'
import { holdInteractions } from '../../world/interact/registry'
import { socialBus } from '../../world/social/bus'
import GreetingCard from './GreetingCard'

const POLL_MS = 125
/** How long a received card stays up (paused while hovered or focused). */
const CARD_SHOW_MS = 8000

type GreetRoom = Pick<RoomApi, 'status' | 'selfId' | 'playerCount' | 'sample' | 'sendGreeting' | 'subscribeGreetings'>

export type GreetingsOverlayProps = {
  inWorld: boolean
  room: GreetRoom
  /** The voice layer's block list: those players are neither seen nor heard,
   *  so their greetings are dropped too. */
  blockedIds?: ReadonlySet<string>
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

/** Scratch for name lookups and targeting; reused, never reallocated. */
const views: RemotePlayerView[] = []

function nameOf(sample: GreetRoom['sample'], id: string): string {
  const n = sample(views)
  for (let i = 0; i < n; i++) if (views[i].id === id) return cardSenderName(views[i].name)
  return 'Someone'
}

const guard = new SendGuard()

export default function GreetingsOverlay({ inWorld, room, blockedIds }: GreetingsOverlayProps) {
  const state = useGreetings()
  const { status, selfId, playerCount, sample, sendGreeting, subscribeGreetings } = room
  const online = status === 'connected' && sendGreeting !== undefined
  const [announce, setAnnounce] = useState('')
  const photoActive = usePhotoActive()

  // Latest values for listeners that must not resubscribe on every render.
  const latest = useRef({ selfId, blockedIds, sample })
  useEffect(() => {
    latest.current = { selfId, blockedIds, sample }
  }, [selfId, blockedIds, sample])

  useEffect(() => {
    greetingsStore.ensureLoaded()
  }, [])

  // Leaving the world clears what is on screen; saved cards stay.
  useEffect(() => {
    if (!inWorld) greetingsStore.resetSession()
  }, [inWorld])

  // ---- Who is in front of me, 8 times a second.
  useEffect(() => {
    if (!inWorld || !online) {
      greetingsStore.setTarget(null)
      return
    }
    const isExcluded = (id: string) =>
      latest.current.blockedIds?.has(id) === true || greetingsStore.isBlocked(id)
    const timer = window.setInterval(() => {
      const n = latest.current.sample(views)
      const current = greetingsStore.state.target?.id ?? null
      const pick = pickGreetTarget(localPose.x, localPose.z, localPose.heading, views, n, isExcluded, current)
      if (pick === -1) {
        greetingsStore.setTarget(null)
      } else {
        const v = views[pick]
        greetingsStore.setTarget({ id: v.id, name: cardSenderName(v.name) })
      }
      // An open menu closes once its player is well out of reach.
      const menu = greetingsStore.state.menu
      if (menu !== null) {
        let near = false
        for (let i = 0; i < n; i++) {
          const v = views[i]
          if (v.id !== menu.id) continue
          near = Math.hypot(v.x - localPose.x, v.z - localPose.z) <= GREET_REACH_M + 1.5
          break
        }
        if (!near) {
          greetingsStore.closeMenu()
          greetingsStore.notify(`${menu.name} is too far away now.`)
        }
      }
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [inWorld, online])

  // ---- Inbound greetings.
  useEffect(() => {
    if (!inWorld || subscribeGreetings === undefined) return
    return subscribeGreetings((message) => {
      const now = Date.now()
      if (message.refused !== null) {
        greetingsStore.notify(refusalText(message.refused))
        return
      }
      const from = message.from
      if (from === null) return
      const { selfId: self, blockedIds: voiceBlocked, sample: sampleNow } = latest.current
      const accepted = acceptGreeting(
        from,
        self,
        greetingsStore.state.muted,
        (id) => voiceBlocked?.has(id) === true || greetingsStore.isBlocked(id),
      )
      if (!accepted) return
      greetingsStore.queueSparkle(from, now)
      const preset = greetingFromCode(message.code)
      if (preset === null) return // a bystander's sparkle only
      const name = nameOf(sampleNow, from)
      greetingsStore.receive(from, name, preset.code, now)
      setAnnounce(`${name} sent you a card: ${preset.text}`)
    })
  }, [inWorld, subscribeGreetings])

  // ---- While the menu or the Cards list is open, "press E" stands down.
  const panelOpen = state.menu !== null || state.cardsOpen
  useEffect(() => {
    if (!panelOpen) return
    return holdInteractions()
  }, [panelOpen])

  // ---- Keys.
  useEffect(() => {
    if (!inWorld) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return
      if (isTyping(event.target)) return
      if (event.code === 'Escape') {
        if (greetingsStore.state.menu !== null) {
          greetingsStore.closeMenu()
          event.preventDefault()
        } else if (greetingsStore.state.cardsOpen) {
          greetingsStore.setCardsOpen(false)
          event.preventDefault()
        }
        return
      }
      if (event.code !== 'KeyG') return
      if (socialBus.photo.active) return
      event.preventDefault()
      const s = greetingsStore.state
      if (s.menu !== null) {
        greetingsStore.closeMenu()
      } else if (s.target !== null) {
        greetingsStore.openMenu(s.target)
      } else if (!online) {
        greetingsStore.notify('Greetings need other players. You are offline right now.')
      } else {
        greetingsStore.notify('Stand near someone and face them to greet them.')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [inWorld, online])

  const send = (to: string, toName: string, code: number) => {
    const preset = greetingFromCode(code)
    if (preset === null) return false
    const now = Date.now()
    const wait = guard.waitMs(to, now)
    if (wait > 0) {
      greetingsStore.notify(`Wait ${Math.ceil(wait / 1000)} s before greeting again.`)
      return false
    }
    if (sendGreeting === undefined || !sendGreeting(to, code)) {
      greetingsStore.notify('Greetings need the room server. You are offline right now.')
      return false
    }
    guard.record(to, now)
    greetingsStore.queueSparkle(null, now)
    greetingsStore.notify(
      code === WAVE_BACK_CODE ? `You waved back at ${toName}.` : `Sent "${preset.text}" to ${toName}.`,
    )
    return true
  }

  // Photo mode promises a clean frame. Stays mounted (cards still arrive and are
  // filed in the Cards list), but draws nothing.
  if (!inWorld || photoActive) return null

  return (
    <>
      {/* Spoken for screen readers: received cards, and status lines. */}
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>
      <p className="sr-only" aria-live="polite">
        {state.notice ?? ''}
      </p>

      {/* The chip and the status line, bottom-centre above the "press E" pill. */}
      {(state.notice !== null || (state.target !== null && state.menu === null && !state.cardsOpen)) && (
        <div className="pointer-events-none absolute inset-x-0 bottom-40 z-20 flex flex-col items-center gap-2 px-4 max-sm:pointer-coarse:bottom-[17.5rem] sm:bottom-44">
          {state.notice !== null && (
            <span className="rounded-full bg-black/60 px-3 py-1 text-xs text-white/90 shadow backdrop-blur-sm">
              {state.notice}
            </span>
          )}
          {state.target !== null && state.menu === null && !state.cardsOpen && (
            <button
              type="button"
              onClick={() => state.target !== null && greetingsStore.openMenu(state.target)}
              aria-keyshortcuts="G"
              className="pointer-events-auto flex items-center gap-2 rounded-full border border-amber-200/40 bg-slate-950/75 px-4 py-1.5 text-sm font-semibold text-amber-100 shadow-lg backdrop-blur-sm transition hover:bg-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 active:scale-95 pointer-coarse:min-h-11"
            >
              <span aria-hidden>👋</span>
              <span className="max-w-[12rem] truncate">Greet {state.target.name}</span>
              <span className="rounded bg-white/15 px-1.5 py-0.5 text-[0.65rem] font-bold tracking-wider pointer-coarse:hidden">
                G
              </span>
            </button>
          )}
        </div>
      )}

      {state.menu !== null && (
        <SendMenu
          name={state.menu.name}
          onPick={(code) => {
            const menu = greetingsStore.state.menu
            if (menu !== null && send(menu.id, menu.name, code)) greetingsStore.closeMenu()
          }}
          onBlock={() => {
            const menu = greetingsStore.state.menu
            if (menu === null) return
            greetingsStore.block(menu.id, menu.name)
            greetingsStore.notify(`You won't get greetings from ${menu.name} this visit.`)
          }}
          onClose={() => greetingsStore.closeMenu()}
        />
      )}

      {/* Received cards, middle of the right edge. */}
      {state.inbox.length > 0 && (
        <div className="pointer-events-none absolute top-1/2 right-0 z-30 flex w-[17.5rem] max-w-[calc(100vw-1.5rem)] -translate-y-1/2 flex-col gap-2 pr-[calc(0.75rem+env(safe-area-inset-right))]">
          {state.inbox.map((card) => (
            <ReceivedCard
              key={card.key}
              card={card}
              onWaveBack={() => {
                socialBus.requestEmote('wave')
                send(card.fromId, card.fromName, WAVE_BACK_CODE)
                greetingsStore.dismiss(card.key)
              }}
              onBlock={() => {
                greetingsStore.block(card.fromId, card.fromName)
                greetingsStore.notify(`You won't get greetings from ${card.fromName} this visit.`)
              }}
            />
          ))}
        </div>
      )}

      {state.cardsOpen && (
        <CardsPanel online={online && playerCount > 1} onClose={() => greetingsStore.setCardsOpen(false)} />
      )}
    </>
  )
}

function SendMenu({
  name,
  onPick,
  onBlock,
  onClose,
}: {
  name: string
  onPick: (code: number) => void
  onBlock: () => void
  onClose: () => void
}) {
  const first = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    first.current?.focus()
  }, [])
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-36 z-30 flex justify-center px-3 max-sm:pointer-coarse:bottom-[16rem] sm:bottom-40">
      <div
        role="dialog"
        aria-label={`Send ${name} a greeting`}
        className="pointer-events-auto w-full max-w-[26rem] rounded-2xl border border-white/15 bg-slate-950/85 p-3 text-white shadow-[0_8px_32px_-12px_rgba(0,0,0,0.9)] backdrop-blur-xl motion-safe:animate-rise"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="truncate text-sm font-semibold">
            Send <span className="text-amber-200">{name}</span> a card
          </p>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/15 text-white/75 hover:bg-white/10 pointer-coarse:h-10 pointer-coarse:w-10"
          >
            ✕
          </button>
        </div>
        <div className="grid max-h-[45vh] grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
          {MENU_PRESETS.map((preset, index) => (
            <button
              key={preset.code}
              ref={index === 0 ? first : undefined}
              type="button"
              onClick={() => onPick(preset.code)}
              className="rounded-xl transition hover:brightness-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 active:scale-[0.98]"
            >
              <GreetingCard preset={preset} size="sm" />
            </button>
          ))}
        </div>
        <div className="mt-2 flex justify-end">
          <button
            type="button"
            onClick={onBlock}
            className="text-[0.7rem] text-white/55 underline-offset-2 hover:text-white hover:underline"
          >
            Block greetings from {name}
          </button>
        </div>
      </div>
    </div>
  )
}

function ReceivedCard({
  card,
  onWaveBack,
  onBlock,
}: {
  card: InboxCard
  onWaveBack: () => void
  onBlock: () => void
}) {
  const preset = greetingFromCode(card.code)
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    if (paused) return
    const timer = window.setTimeout(() => greetingsStore.dismiss(card.key), CARD_SHOW_MS)
    return () => window.clearTimeout(timer)
  }, [paused, card.key])
  if (preset === null) return null
  return (
    <div
      className="pointer-events-auto motion-safe:animate-rise"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div className="rounded-xl shadow-[0_10px_30px_-10px_rgba(0,0,0,0.8)]">
        <GreetingCard preset={preset} caption={`from ${card.fromName}`} />
      </div>
      <div className="mt-1 flex items-center justify-end gap-1.5">
        {card.code !== WAVE_BACK_CODE && (
          <button
            type="button"
            onClick={onWaveBack}
            className="rounded-full bg-amber-300 px-3 py-1 text-xs font-semibold text-stone-900 shadow transition hover:bg-amber-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white active:scale-95 pointer-coarse:min-h-10"
          >
            👋 Wave back
          </button>
        )}
        <button
          type="button"
          onClick={onBlock}
          aria-label={`Block greetings from ${card.fromName}`}
          className="rounded-full border border-white/20 bg-black/45 px-2.5 py-1 text-[0.68rem] text-white/75 transition hover:bg-black/60 hover:text-white pointer-coarse:min-h-10"
        >
          Block
        </button>
        <button
          type="button"
          onClick={() => greetingsStore.dismiss(card.key)}
          aria-label="Dismiss card"
          className="flex h-7 w-7 items-center justify-center rounded-full border border-white/20 bg-black/45 text-xs text-white/75 hover:text-white pointer-coarse:h-10 pointer-coarse:w-10"
        >
          ✕
        </button>
      </div>
    </div>
  )
}

function CardsPanel({ online, onClose }: { online: boolean; onClose: () => void }) {
  const state = useGreetings()
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    closeRef.current?.focus()
  }, [])
  const blocked = [...state.blocked]
  return (
    <div
      className="absolute inset-0 z-40 flex items-center justify-center bg-black/40 p-3"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="greet-cards-title"
        className="flex max-h-[80vh] w-full max-w-sm flex-col rounded-2xl border border-white/15 bg-slate-950/90 p-4 text-white shadow-[0_8px_32px_-12px_rgba(0,0,0,0.9)] backdrop-blur-xl motion-safe:animate-rise"
      >
        <div className="mb-1 flex items-center justify-between">
          <h2 id="greet-cards-title" className="text-sm font-semibold">
            Your cards
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 text-white/75 hover:bg-white/10 pointer-coarse:h-10 pointer-coarse:w-10"
          >
            ✕
          </button>
        </div>
        <p className="mb-3 text-[0.7rem] text-white/60">
          {online
            ? 'Stand near someone, face them and press G (or tap them) to send a card.'
            : 'Greetings need other players nearby. Nobody else is here right now.'}
        </p>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {state.cards.length === 0 ? (
            <p className="py-6 text-center text-xs text-white/50">No cards yet tonight.</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {state.cards.map((card, index) => {
                const preset = greetingFromCode(card.code)
                if (preset === null) return null
                return (
                  <li key={`${card.at}-${index}`}>
                    <GreetingCard
                      preset={preset}
                      size="sm"
                      caption={`from ${card.from} · ${new Date(card.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
                    />
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        <div className="mt-3 flex flex-col gap-2 border-t border-white/10 pt-3 text-xs">
          <label className="flex cursor-pointer items-center justify-between gap-2">
            <span>Mute greetings</span>
            <input
              type="checkbox"
              checked={state.muted}
              onChange={(event) => greetingsStore.setMuted(event.target.checked)}
              className="h-4 w-4 accent-amber-300 pointer-coarse:h-6 pointer-coarse:w-6"
            />
          </label>
          {blocked.length > 0 && (
            <div>
              <p className="mb-1 text-white/60">Blocked this visit</p>
              <ul className="flex flex-wrap gap-1">
                {blocked.map(([id, name]) => (
                  <li key={id}>
                    <button
                      type="button"
                      onClick={() => greetingsStore.unblock(id)}
                      aria-label={`Unblock ${name}`}
                      className="rounded-full border border-white/20 px-2 py-0.5 text-[0.68rem] text-white/75 hover:bg-white/10 pointer-coarse:min-h-9"
                    >
                      {name} ✕
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {state.cards.length > 0 && (
            <button
              type="button"
              onClick={() => greetingsStore.clearCards()}
              className="self-start text-[0.7rem] text-white/55 underline-offset-2 hover:text-white hover:underline"
            >
              Clear all cards
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
