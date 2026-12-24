/**
 * The lantern stand's panel: write a wish (optional), pay, let go.
 *
 * Opened from the shared "press E" pill (src/world/interact) at the stand on
 * the walkway. While it is open the pill hides and E does nothing, so typing a
 * wish with an "e" in it cannot buy a second lantern. It closes on Esc, on
 * "Not now", on letting go, or on walking away from the stand.
 *
 * The wish is shown back once, as the lantern rises, and then only to the
 * person who wrote it: it never leaves the device (see store.ts).
 *
 * DOM, outside the Canvas. Mount once in App beside the interact prompt.
 */

import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'

import { useCoarsePointer } from '../../hooks/useCoarsePointer'
import { usePhotoActive } from '../../hooks/usePhotoActive'
import { localPose } from '../../player/localPose'
import { holdInteractions, registerInteraction } from '../../world/interact/registry'
import { EARN_HINT, LANTERN_COST, LANTERN_STAND, WISH_MAX_CHARS } from '../../world/lanterns/config'
import {
  checkLantern,
  cleanWish,
  closeLanternPanel,
  isLanternPanelOpen,
  lanternVersion,
  openLanternPanel,
  releaseLantern,
  subscribeLanterns,
} from '../../world/lanterns/store'
import { subscribeWallet, walletState } from '../../world/tokens/wallet'

/** How long the "your lantern is rising" line stays up, ms. */
const CAPTION_MS = 8000
/** Walk this far past the pill's radius and the panel closes itself. */
const WALK_AWAY_SLACK = 2

type Caption = { wish: string; key: number }

export default function LanternPanel({ inWorld }: { inWorld: boolean }) {
  useSyncExternalStore(subscribeLanterns, lanternVersion, lanternVersion)
  const open = isLanternPanelOpen()
  const photoActive = usePhotoActive()
  const [caption, setCaption] = useState<Caption | null>(null)

  useEffect(() => {
    if (!inWorld) return
    const off = registerInteraction({
      id: 'sky-lanterns',
      x: LANTERN_STAND.useX,
      z: LANTERN_STAND.useZ,
      radius: LANTERN_STAND.useRadius,
      label: 'Light a sky lantern',
      onUse: openLanternPanel,
    })
    return () => {
      off()
      closeLanternPanel()
    }
  }, [inWorld])

  useEffect(() => {
    if (caption === null) return
    const timer = window.setTimeout(() => setCaption(null), CAPTION_MS)
    return () => window.clearTimeout(timer)
  }, [caption])

  if (!inWorld || photoActive) return null

  return (
    <>
      {open && <LanternDialog onReleased={(wish) => setCaption({ wish, key: Date.now() })} />}
      {caption !== null && !open && (
        <div className="pointer-events-none absolute inset-x-0 bottom-40 z-20 flex justify-center px-4 sm:bottom-44">
          <div
            key={caption.key}
            role="status"
            className="max-w-sm rounded-2xl border border-amber-200/30 bg-slate-950/70 px-4 py-2.5 text-center shadow-lg backdrop-blur-md"
          >
            <p className="text-sm font-semibold text-amber-200">Your lantern is rising over the sea</p>
            {caption.wish.length > 0 && (
              <p className="mt-0.5 text-sm break-words text-stone-200">
                “{caption.wish}”
                <span className="block text-[0.7rem] text-stone-400">Only you can see your wish.</span>
              </p>
            )}
          </div>
        </div>
      )}
    </>
  )
}

function LanternDialog({ onReleased }: { onReleased: (wish: string) => void }) {
  const titleId = useId()
  const bodyId = useId()
  const inputId = useId()
  const statusId = useId()
  const coarse = useCoarsePointer()
  const input = useRef<HTMLInputElement>(null)
  const [wish, setWish] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const wallet = useSyncExternalStore(subscribeWallet, walletState, walletState)

  // The pill hides and E is ignored while this is open.
  useEffect(() => holdInteractions(), [])

  // A ticking clock for the cooldown line, and the walk-away check.
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now())
      const away = Math.hypot(localPose.x - LANTERN_STAND.useX, localPose.z - LANTERN_STAND.useZ)
      if (away > LANTERN_STAND.useRadius + WALK_AWAY_SLACK) closeLanternPanel()
    }, 250)
    return () => window.clearInterval(timer)
  }, [])

  // Keyboard users land in the wish field. Not on touch: popping the keyboard
  // over the world for an optional field is the wrong default there.
  useEffect(() => {
    if (!coarse) input.current?.focus()
  }, [coarse])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      close()
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [])

  const check = checkLantern(now)
  const length = Array.from(wish).length

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const result = releaseLantern({
      wish,
      x: localPose.x,
      z: localPose.z,
      heading: localPose.heading,
    })
    if (!result.ok) {
      setNow(Date.now())
      return
    }
    onReleased(cleanWish(wish))
    close()
  }

  let status: string
  if (check.ok) status = `You have ${wallet.balance} tokens.`
  else if (check.reason === 'cooldown')
    status = `Your last lantern is still climbing. You can light another in ${check.waitS} s.`
  else if (check.reason === 'full') status = 'The sky is full of lanterns right now. Try again in a minute.'
  else status = `A lantern costs ${LANTERN_COST} tokens and you have ${wallet.balance}. ${EARN_HINT}`

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-24 z-30 flex justify-center px-4 sm:bottom-28">
      <form
        role="dialog"
        aria-labelledby={titleId}
        aria-describedby={`${bodyId} ${statusId}`}
        onSubmit={submit}
        className="pointer-events-auto w-full max-w-sm rounded-2xl border border-amber-200/40 bg-slate-950/85 p-4 text-left shadow-lg backdrop-blur-md"
      >
        <h2 id={titleId} className="text-base font-semibold text-amber-200">
          Sky lantern
        </h2>
        <p id={bodyId} className="mt-1 text-sm text-stone-300">
          Make a wish if you like, then let it go over the sea. Your wish stays on this device.
          Everyone else just sees the lantern.
        </p>

        <label htmlFor={inputId} className="mt-3 flex items-baseline justify-between text-xs font-medium text-stone-300">
          <span>Your wish (optional)</span>
          <span className="tabular-nums text-stone-400" aria-hidden="true">
            {length}/{WISH_MAX_CHARS}
          </span>
        </label>
        <input
          id={inputId}
          ref={input}
          type="text"
          value={wish}
          onChange={(event) => setWish(Array.from(event.target.value).slice(0, WISH_MAX_CHARS).join(''))}
          maxLength={WISH_MAX_CHARS * 2}
          autoComplete="off"
          enterKeyHint="send"
          placeholder="A good year for all of us"
          className="mt-1 w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-stone-500 focus-visible:border-amber-200/70 focus-visible:outline-none"
        />

        <p id={statusId} role="status" aria-live="polite" className="mt-2 text-xs text-stone-400">
          {status}
        </p>

        <div className="mt-3 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={close}
            className="min-h-10 rounded-full border border-white/15 px-4 py-2 text-sm font-medium text-stone-300 transition hover:border-white/35 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            Not now
          </button>
          <button
            type="submit"
            disabled={!check.ok}
            className="min-h-10 rounded-full bg-amber-300 px-5 py-2 text-sm font-semibold text-stone-900 shadow-lg transition hover:bg-amber-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white active:scale-95 disabled:cursor-not-allowed disabled:bg-stone-600 disabled:text-stone-300 disabled:active:scale-100"
          >
            Light and let go · {LANTERN_COST} tokens
          </button>
        </div>
      </form>
    </div>
  )
}

/** Closes the panel and hands the keyboard back to the world. */
function close(): void {
  const active = document.activeElement
  if (active instanceof HTMLElement) active.blur()
  closeLanternPanel()
}
