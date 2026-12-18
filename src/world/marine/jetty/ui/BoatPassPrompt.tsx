/**
 * "Take a boat pass" — the one piece of interface the jetty needs.
 *
 * THE SHAPE OF IT, and why it is this and not a dialog: you walk up to the
 * kiosk, a pill appears at the bottom of the screen, you press E or tap it,
 * and the pill becomes your pass. Nothing is modal, nothing takes the camera,
 * nothing has to be dismissed. Walking away is a valid answer and costs no
 * clicks — which matters, because most people who come near this kiosk are
 * on their way out to the end of the pier and not stopping.
 *
 * IT IS DOM, NOT 3D, for the same reasons `MidnightPrompt` is: a floating
 * label in the world is a draw call, is unreadable at a grazing camera angle,
 * cannot be read aloud, and needs a texture re-rendered whenever it changes.
 * In the overlay it is crisp at any DPI, free, and announced to assistive tech.
 *
 * IT POLLS, IT IS NOT PUSHED. Where the player is lives in `localPose`, which
 * the controller writes every frame inside the Canvas and does not publish
 * through React — so this runs an 8 Hz timer and asks. 8 Hz is a tenth of a
 * second's lag on a prompt for a kiosk you walk up to at 2 m/s, which nobody
 * can perceive, and it re-renders only when the answer actually changes.
 */

import { useEffect, useSyncExternalStore } from 'react'

import { localPose } from '../../../../player/localPose'
import {
  boatPassState,
  returnBoatPass,
  subscribeBoatPass,
  takeBoatPass,
  updateKioskProximity,
} from '../boatPass'

/** 8 Hz. See the header — a prompt you walk into does not need 60. */
const POLL_MS = 125

export type BoatPassPromptProps = {
  /** True once the player is walking the world. Hidden in the lobby, where
   *  there is no avatar and so no distance to measure. */
  inWorld: boolean
  /** Turn the keyboard shortcut off (a custom input scheme, or a test). */
  keyboard?: boolean
}

export default function BoatPassPrompt({ inWorld, keyboard = true }: BoatPassPromptProps) {
  const pass = useSyncExternalStore(subscribeBoatPass, boatPassState, boatPassState)

  useEffect(() => {
    if (!inWorld) return
    const timer = window.setInterval(() => {
      updateKioskProximity(localPose.x, localPose.z)
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [inWorld])

  useEffect(() => {
    if (!inWorld || !keyboard) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'KeyE' || event.repeat) return
      if (event.metaKey || event.ctrlKey || event.altKey) return
      // A keystroke in a text field means text. The entry panel and the name
      // box are both still in the tree while the world runs.
      const target = event.target
      if (target instanceof HTMLElement) {
        const tag = target.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable) return
      }
      // `takeBoatPass` refuses away from the kiosk, so this cannot hand a pass
      // out from the far side of the park — the guard lives with the state, not
      // with the key.
      if (takeBoatPass()) event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [inWorld, keyboard])

  if (!inWorld) return null
  if (!pass.near && !pass.held) return null

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-24 z-20 flex flex-col items-center gap-2 px-4 text-center sm:bottom-28">
      {pass.held ? (
        <div className="pointer-events-auto flex items-center gap-3 rounded-2xl border border-amber-200/40 bg-slate-950/70 px-4 py-2.5 shadow-lg backdrop-blur-md">
          <span aria-hidden="true" className="text-lg leading-none">
            🎟
          </span>
          <span className="flex flex-col items-start leading-tight">
            <span className="text-sm font-semibold text-amber-200">Boat pass</span>
            <span className="text-[0.7rem] text-stone-300 tabular-nums">
              {pass.label} · no. {String(pass.serial).padStart(3, '0')}
            </span>
          </span>
          {pass.near && (
            <button
              type="button"
              onClick={returnBoatPass}
              className="ml-1 rounded-full border border-white/15 px-2.5 py-1 text-[0.68rem] font-medium text-stone-300 transition hover:border-white/35 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              Hand back
            </button>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={takeBoatPass}
          className="pointer-events-auto rounded-full bg-amber-300 px-5 py-2 text-sm font-semibold text-stone-900 shadow-lg transition hover:bg-amber-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white active:scale-95"
        >
          Take a boat pass
          {/* The key legend IS the hint — one pill, not a pill and a tooltip. */}
          <span className="ml-2 rounded bg-stone-900/15 px-1.5 py-0.5 text-[0.65rem] font-bold tracking-wider">
            E
          </span>
        </button>
      )}

      {/*
        One sentence, only when it changes. The pill is light and motion at the
        bottom of a busy screen, which is no use to a player who cannot see it,
        and taking a ticket is precisely the kind of thing it is worst to be
        unable to tell you have done.
      */}
      <p className="sr-only" aria-live="polite">
        {pass.held
          ? `Boat pass taken. ${pass.label}, number ${pass.serial}.`
          : 'Ticket kiosk. A boat pass is available.'}
      </p>
    </div>
  )
}
