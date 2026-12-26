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

/*
 * WHERE IT SITS. It used to be centred at 22% from the top, which is exactly
 * where the Pappanji countdown board and the DJ stage are when you walk up to
 * them: the one thing it was nagging you to hear, it covered.
 *
 * Now it is a small pill on the right edge, stacked directly above the
 * locate/home buttons (ResetButtons: two 2.5rem buttons + 0.5rem gap, 2.75rem
 * on touch, centred at 50% — so half the column is at most 3rem; +0.5rem gap).
 * Same right inset as those buttons, so the column reads as one cluster.
 *
 * Why not bottom-centre: every "press E" and activity panel lives at
 * bottom-24/28 (InteractPrompt, dance game, food, boat pass…), and by the
 * stage the dance-game prompt is there. Why not beside Talk: between ~640 and
 * ~1000px wide the centred emote bar reaches it, and on a phone the emote bar
 * is lifted to sit right above the voice panel.
 *
 * Short screens (a phone on its side, < 500px tall): above the buttons would
 * reach the Friends button, so it sits to their LEFT instead, centred on them
 * (a 3.25rem margin = button width 2.75rem + 0.5rem gap, on top of the same
 * right inset, so it never competes with the `sm:` padding).
 */
export const HINT_PLACEMENT =
  'pointer-events-none absolute right-0 bottom-[calc(50%+3.5rem)] z-30 flex max-w-[calc(100vw-1.5rem)] justify-end pr-[calc(0.75rem+env(safe-area-inset-right))] sm:pr-[calc(1.5rem+env(safe-area-inset-right))] [@media(max-height:500px)]:top-1/2 [@media(max-height:500px)]:bottom-auto [@media(max-height:500px)]:mr-[3.25rem] [@media(max-height:500px)]:-translate-y-1/2'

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
    <div className={HINT_PLACEMENT}>
      <button
        type="button"
        onClick={() => void turnOn()}
        className="pointer-events-auto flex min-h-9 items-center gap-1.5 rounded-full border border-amber-300/50 bg-slate-950/80 px-3.5 py-1.5 text-left text-xs font-semibold text-amber-100 shadow-[0_0_18px_rgba(251,191,36,0.3)] backdrop-blur-md transition hover:bg-slate-900/90 motion-safe:animate-pulse pointer-coarse:min-h-11"
      >
        <span aria-hidden>🔊</span>
        {reason === 'slider' ? 'Music is at zero: tap to hear the DJ' : 'Tap to hear the DJ'}
      </button>
    </div>
  )
}
