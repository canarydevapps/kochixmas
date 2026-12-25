import { useEffect, useState } from 'react'
import type { SpatialAudioApi } from '../audio/useSpatialAudio'

/**
 * "🔊 Tap to hear the DJ" — shown near the big stage while the sound is
 * locked, muted or the music slider is down, because the world ships muted
 * and the speaker icon in the corner is easy to miss with a stage in front of
 * you. One tap unlocks the audio, unmutes, and brings the music up if it was
 * at zero. Gone the moment the DJ is audible.
 */

/** Show the hint within this many metres of the PA. */
export const HINT_RANGE = 120

export type HintReason = 'locked' | 'muted' | 'slider' | null

/** Why the DJ is not audible from here, or null when it is (or you are far). */
export function djHintReason(running: boolean, muted: boolean, music: number, distance: number): HintReason {
  if (!(distance < HINT_RANGE)) return null
  if (!running) return 'locked'
  if (muted) return 'muted'
  if (music < 0.05) return 'slider'
  return null
}

export default function DjSoundHint({ audio }: { audio: SpatialAudioApi }) {
  const [reason, setReason] = useState<HintReason>(null)

  useEffect(() => {
    const check = () => {
      const engine = audio.engine
      const mix = engine.getMix()
      const d = audio.debug().distanceToPa
      setReason(djHintReason(engine.running, mix.muted, mix.music, d))
    }
    check()
    const id = window.setInterval(check, 500)
    return () => window.clearInterval(id)
  }, [audio])

  if (!reason) return null

  const turnOn = async () => {
    const ok = audio.engine.running || (await audio.unlock())
    if (!ok) return
    audio.engine.setMuted(false)
    if (audio.engine.getMix().music < 0.3) audio.engine.setVolume('music', 0.8)
    setReason(null)
  }

  return (
    <div className="pointer-events-none absolute inset-x-0 top-[22%] z-30 flex justify-center px-4">
      <button
        type="button"
        onClick={() => void turnOn()}
        className="pointer-events-auto flex min-h-11 items-center gap-2 rounded-full border border-amber-300/50 bg-slate-950/80 px-5 py-2 text-sm font-semibold text-amber-100 shadow-[0_0_24px_rgba(251,191,36,0.35)] backdrop-blur-md transition hover:bg-slate-900/90 motion-safe:animate-pulse"
      >
        <span aria-hidden>🔊</span>
        {reason === 'slider' ? 'Music is at zero: tap to hear the DJ' : 'Tap to hear the DJ'}
      </button>
    </div>
  )
}
