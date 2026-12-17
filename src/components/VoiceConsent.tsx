import { useEffect, useRef } from 'react'

type VoiceConsentProps = {
  open: boolean
  /** Runs inside the click, so `getUserMedia` counts as user-initiated. */
  onAllow: () => void
  /** "Not now" — no microphone, but we still start audio so you can hear people. */
  onDecline: () => void
}

/**
 * The one time we ask about the microphone.
 *
 * WHY A MODAL AT ALL: the browser's own permission prompt gives no context — it
 * appears, says "wants to use your microphone", and people say no. This explains
 * what the mic is for before the browser asks, so the real prompt is expected.
 *
 * It never requests the mic itself. `onAllow` is wired to the hook's
 * `enableMic`, which is the only call site of `getUserMedia` in the app, and it
 * only runs from this button's click handler.
 *
 * The copy is deliberately plain about what happens: who can hear you, that the
 * audio is peer-to-peer, that nothing is recorded, and that "Not now" still lets
 * you listen.
 */
export default function VoiceConsent({ open, onAllow, onDecline }: VoiceConsentProps) {
  const allowRef = useRef<HTMLButtonElement>(null)
  const declineRef = useRef<HTMLButtonElement>(null)
  const restoreRef = useRef<Element | null>(null)

  useEffect(() => {
    if (!open) return
    restoreRef.current = document.activeElement
    allowRef.current?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        // Escape is a user gesture too, so the audio context can still start.
        onDecline()
        return
      }
      if (event.key !== 'Tab') return
      // Two focusable things; keep Tab inside the dialog.
      const allow = allowRef.current
      const decline = declineRef.current
      if (!allow || !decline) return
      event.preventDefault()
      ;(document.activeElement === allow ? decline : allow).focus()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      const restore = restoreRef.current
      if (restore instanceof HTMLElement) restore.focus()
    }
  }, [open, onDecline])

  if (!open) return null

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget) onDecline()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="voice-consent-title"
        aria-describedby="voice-consent-body"
        className="w-full max-w-sm rounded-2xl border border-white/15 bg-slate-950/90 p-5 text-white shadow-2xl"
      >
        <h2 id="voice-consent-title" className="text-base font-medium">
          Turn on your mic to talk to people near you
        </h2>
        <div id="voice-consent-body" className="mt-2 space-y-2 text-xs leading-relaxed text-white/70">
          <p>
            Your mic is off. Turn it on and people within about 10 metres can hear you — the closer
            you stand, the louder you are.
          </p>
          <p>
            Voice goes straight between browsers, not through our server, and nothing is recorded.
            You can mute anyone, or switch your mic back off, at any time.
          </p>
        </div>
        <div className="mt-4 flex items-center gap-2">
          <button
            ref={allowRef}
            type="button"
            onClick={onAllow}
            className="rounded-lg bg-white/90 px-3.5 py-2 text-xs font-medium text-slate-900 transition hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            Allow
          </button>
          <button
            ref={declineRef}
            type="button"
            onClick={onDecline}
            className="rounded-lg border border-white/15 px-3.5 py-2 text-xs text-white/75 transition hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            Not now
          </button>
        </div>
        <p className="mt-3 text-[0.65rem] text-white/45">
          Not now is fine — you&apos;ll still hear everyone around you. The mic button is in the
          corner whenever you change your mind.
        </p>
      </div>
    </div>
  )
}
