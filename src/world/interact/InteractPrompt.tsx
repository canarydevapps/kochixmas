/**
 * The single "press E" pill for every registered activity (see registry.ts).
 * DOM, not 3D, and polled at 8 Hz from `localPose`, exactly like the jetty's
 * BoatPassPrompt, for the reasons given there.
 */
import { useEffect, useSyncExternalStore } from 'react'

import { localPose } from '../../player/localPose'
import {
  activeInteraction,
  subscribeInteractions,
  updateInteractions,
  triggerActiveInteraction,
} from './registry'

const POLL_MS = 125

export default function InteractPrompt({ inWorld }: { inWorld: boolean }) {
  const prompt = useSyncExternalStore(subscribeInteractions, activeInteraction, activeInteraction)

  useEffect(() => {
    if (!inWorld) return
    const timer = window.setInterval(() => updateInteractions(localPose.x, localPose.z), POLL_MS)
    return () => window.clearInterval(timer)
  }, [inWorld])

  useEffect(() => {
    if (!inWorld) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'KeyE' || event.repeat) return
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target
      if (target instanceof HTMLElement) {
        const tag = target.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
          return
        }
      }
      if (triggerActiveInteraction()) event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [inWorld])

  if (!inWorld || !prompt) return null

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-24 z-20 flex justify-center px-4 sm:bottom-28">
      <button
        type="button"
        onClick={() => triggerActiveInteraction()}
        className="pointer-events-auto rounded-full bg-amber-300 px-5 py-2 text-sm font-semibold text-stone-900 shadow-lg transition hover:bg-amber-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white active:scale-95"
      >
        {prompt.label}
        <span className="ml-2 rounded bg-stone-900/15 px-1.5 py-0.5 text-[0.65rem] font-bold tracking-wider">
          E
        </span>
      </button>
      <p className="sr-only" aria-live="polite">
        {prompt.label}. Press E.
      </p>
    </div>
  )
}
