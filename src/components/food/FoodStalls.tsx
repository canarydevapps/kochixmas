/**
 * Buying food at the stalls, and what you are holding.
 *
 *   - Registers one "press E" spot at every food stall's counter
 *     (src/world/interact/registry.ts), e.g. "Buy chai and snacks (from 3 tokens)".
 *   - E (or a tap on the pill) opens that stall's small menu. While it is open
 *     the shared prompt is held, Esc or Close shuts it, and walking away does too.
 *   - Buying spends festival tokens (src/world/tokens/wallet.ts) and puts the
 *     item in your right hand for 40 seconds; a small chip shows what you hold,
 *     how long is left, and a Finish button.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'

import type { FoodId } from '../../net/protocol'
import { localPose } from '../../player/localPose'
import { holdInteractions, registerInteraction } from '../../world/interact/registry'
import { buyFood, finishFood, heldFood, secondsLeft, subscribeHeld } from '../../world/food/held'
import { FOOD, capitalised, promptLabel } from '../../world/food/menu'
import { foodSpots, type FoodSpot } from '../../world/food/stallSpots'
import { subscribeWallet, walletState } from '../../world/tokens/wallet'

/** Metres past the spot's radius before an open menu closes itself. */
const WALK_AWAY = 1.5

function HeldChip() {
  const held = useSyncExternalStore(subscribeHeld, heldFood, heldFood)
  const [now, setNow] = useState(() => performance.now())

  useEffect(() => {
    if (held.item === null) return
    const timer = window.setInterval(() => setNow(performance.now()), 1000)
    return () => window.clearInterval(timer)
  }, [held.item])

  if (held.item === null) return null
  const item = FOOD[held.item]
  return (
    <div className="pointer-events-auto flex items-center gap-2.5 rounded-full border border-amber-200/40 bg-slate-950/70 py-1.5 pr-1.5 pl-3.5 text-xs text-white shadow-lg backdrop-blur-md">
      <span>
        <span className="font-semibold text-amber-200">{capitalised(item.name)}</span>
        <span className="ml-1.5 text-stone-300 tabular-nums">{secondsLeft(now)} s</span>
      </span>
      <button
        type="button"
        onClick={finishFood}
        className="min-h-7 rounded-full border border-white/15 px-2.5 text-[0.7rem] font-medium text-stone-200 transition hover:border-white/35 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white pointer-coarse:min-h-9"
      >
        Finish
      </button>
    </div>
  )
}

function Menu({ spot, onClose }: { spot: FoodSpot; onClose: () => void }) {
  const wallet = useSyncExternalStore(subscribeWallet, walletState, walletState)
  const first = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    first.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    // Walked away from the counter: close.
    const timer = window.setInterval(() => {
      const far = Math.hypot(localPose.x - spot.x, localPose.z - spot.z) > spot.radius + WALK_AWAY
      if (far) onClose()
    }, 250)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.clearInterval(timer)
    }
  }, [spot, onClose])

  const buy = (id: FoodId) => {
    if (buyFood(id, performance.now()) === 'bought') onClose()
  }

  return (
    <div
      role="dialog"
      aria-label={spot.menu.title}
      className="pointer-events-auto w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-amber-200/40 bg-slate-950/80 p-3 text-white shadow-lg backdrop-blur-md motion-safe:animate-rise"
    >
      <div className="mb-2 flex items-baseline justify-between gap-2 px-1">
        <h2 className="text-sm font-semibold text-amber-200">{spot.menu.title}</h2>
        <span className="text-[0.7rem] text-stone-300 tabular-nums">{wallet.balance} tokens</span>
      </div>
      <ul className="flex flex-col gap-1.5">
        {spot.menu.items.map((id, i) => {
          const item = FOOD[id]
          const short = item.price > wallet.balance
          return (
            <li key={id}>
              <button
                ref={i === 0 ? first : undefined}
                type="button"
                disabled={short}
                onClick={() => buy(id)}
                className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl bg-white/5 px-3 py-1.5 text-left transition hover:bg-white/12 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber-200 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="flex flex-col leading-tight">
                  <span className="text-sm font-medium">{capitalised(item.name)}</span>
                  <span className="text-[0.68rem] text-stone-300">
                    {short ? `Need ${item.price - wallet.balance} more tokens` : item.note}
                  </span>
                </span>
                <span className="shrink-0 rounded-full bg-amber-300 px-2 py-0.5 text-xs font-semibold text-stone-900 tabular-nums">
                  {item.price}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      <button
        type="button"
        onClick={onClose}
        className="mt-2 w-full rounded-full border border-white/15 py-1.5 text-[0.7rem] font-medium text-stone-300 transition hover:border-white/35 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white pointer-coarse:py-2.5"
      >
        Close (Esc)
      </button>
    </div>
  )
}

export default function FoodStalls({ inWorld }: { inWorld: boolean }) {
  const [open, setOpen] = useState<FoodSpot | null>(null)
  const [said, setSaid] = useState('')
  const close = useCallback(() => setOpen(null), [])

  // One spot per food stall, while in the world.
  useEffect(() => {
    if (!inWorld) return
    const offs = foodSpots().map((spot) =>
      registerInteraction({
        id: spot.id,
        x: spot.x,
        z: spot.z,
        radius: spot.radius,
        label: promptLabel(spot.menu),
        onUse: () => setOpen(spot),
      }),
    )
    return () => {
      for (const off of offs) off()
    }
  }, [inWorld])

  // Leaving the world closes the menu.
  const menu = inWorld ? open : null

  // The menu takes E while it is open.
  useEffect(() => {
    if (menu === null) return
    return holdInteractions()
  }, [menu])

  // Say what happened, for screen readers.
  useEffect(() => {
    let last = heldFood().item
    return subscribeHeld(() => {
      const now = heldFood().item
      if (now !== null && now !== last) {
        setSaid(`You bought ${FOOD[now].name} for ${FOOD[now].price} tokens.`)
      } else if (now === null && last !== null) {
        setSaid(`Finished your ${FOOD[last].name}.`)
      }
      last = now
    })
  }, [])

  if (!inWorld) return null

  return (
    <>
      {menu !== null && (
        <div className="pointer-events-none absolute inset-x-0 bottom-24 z-30 flex justify-center px-4 sm:bottom-28">
          <Menu spot={menu} onClose={close} />
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 flex justify-center px-4 sm:bottom-20">
        <HeldChip />
      </div>
      <p className="sr-only" aria-live="polite">
        {said}
      </p>
    </>
  )
}

