import { useCallback, useEffect, useState } from 'react'
import { useAudioMix } from '../audio/useSpatialAudio'

/**
 * Sound controls: the tap that starts audio, the headphones hint, and the three
 * sliders.
 *
 * Why a button at all — browsers refuse to make a sound before a gesture, and
 * a world that is silently waiting for permission looks broken. So the first
 * state of this control is an invitation, not a volume knob.
 *
 * Why three sliders and not four — music, ambience and voices are the three
 * things a visitor actually wants to balance ("too loud", "I can't hear my
 * friend", "I want the sea"). The engine's fourth bus, sfx, rides the ambience
 * slider; see sources.ts.
 */

const HINT_KEY = 'canarymas.audio.hint-seen'

function hintAlreadySeen(): boolean {
  try {
    return localStorage.getItem(HINT_KEY) === '1'
  } catch {
    return false
  }
}

type AudioControlsProps = {
  /** Positioning is the caller's business; this component only styles itself. */
  className?: string
  /**
   * Optional: pass `api.unlock` from `useSpatialAudio` so unlocking also
   * pre-renders the placeholder buffers. Falls back to the engine's own unlock.
   */
  onEnable?: () => Promise<boolean>
  /**
   * In the world. On a narrow screen the headphones tip then hides: it covered
   * a sixth of a phone's view of the scene, and it has already been read.
   */
  inWorld?: boolean
  /**
   * 'icon': a single round icon for the in-world identity chip. Off, it turns
   * sound on; on, it opens the mixer as a popover under the chip.
   */
  variant?: 'full' | 'icon'
}

export default function AudioControls({
  className = '',
  onEnable,
  inWorld = false,
  variant = 'full',
}: AudioControlsProps) {
  const { mix, engine } = useAudioMix()
  const [running, setRunning] = useState(engine.running)
  const [open, setOpen] = useState(false)
  // Read once, during the first render: this app is client-only, and an effect
  // here would flash the hint at a visitor who dismissed it last New Year.
  const [hintSeen, setHintSeen] = useState(hintAlreadySeen)

  // The engine can also be unlocked by a tap anywhere in the world, so poll for
  // the state change rather than assuming our own button caused it. Once a
  // second is plenty for a one-time transition and costs nothing.
  useEffect(() => {
    if (running) return
    const id = window.setInterval(() => {
      if (engine.running) setRunning(true)
    }, 1000)
    return () => window.clearInterval(id)
  }, [engine, running])

  const dismissHint = useCallback(() => {
    setHintSeen(true)
    try {
      localStorage.setItem(HINT_KEY, '1')
    } catch {
      /* private mode: the hint simply comes back next time */
    }
  }, [])

  const enable = useCallback(async () => {
    const ok = onEnable ? await onEnable() : await engine.unlock()
    /*
     * Unmute here, not in the engine. The mix ships muted (see DEFAULT_MIX)
     * and nothing on the page may start sound on its own, so THIS tap is the
     * manual unmute — a button labelled "Turn on sound" that unlocks the
     * context and then leaves every bus at zero is just a broken button.
     * The mute toggle below still works in both directions afterwards.
     */
    if (ok) engine.setMuted(false)
    setRunning(ok)
    setOpen(ok)
    dismissHint()
  }, [engine, onEnable, dismissHint])

  const mixer = (
    <div className="w-56 rounded-lg border border-white/15 bg-slate-950/75 p-3 text-xs text-white shadow-xl backdrop-blur-md motion-safe:animate-rise">
      <Slider
        label="Music"
        hint="Stage PA, chenda"
        value={mix.music}
        disabled={mix.muted}
        onChange={(v) => engine.setVolume('music', v)}
      />
      <Slider
        label="Ambience"
        hint="Sea, bells, streets"
        value={mix.ambience}
        disabled={mix.muted}
        onChange={(v) => engine.setVolume('ambience', v)}
      />
      <Slider
        label="Voices"
        hint="Crowd, vendors, chat"
        value={mix.voice}
        disabled={mix.muted}
        onChange={(v) => engine.setVolume('voice', v)}
      />
      <button
        type="button"
        onClick={() => engine.setMuted(!mix.muted)}
        className="mt-1 flex min-h-9 w-full items-center justify-center rounded-md border border-white/20 px-2 text-[0.7rem] text-white/80 transition hover:bg-white/10 hover:text-white pointer-coarse:min-h-11"
      >
        {mix.muted ? 'Unmute everything' : 'Mute everything'}
      </button>
      {!hintSeen && (
        <p className="mt-2 border-t border-white/10 pt-2 text-[0.62rem] leading-relaxed text-white/60">
          Headphones recommended — sound is placed around your avatar, not
          the camera.{' '}
          <button type="button" onClick={dismissHint} className="underline underline-offset-2 hover:text-white/80">
            Got it
          </button>
        </p>
      )}
    </div>
  )

  if (variant === 'icon') {
    const iconClass =
      'flex h-8 w-8 items-center justify-center rounded-full border border-white/15 text-white/75 transition hover:bg-white/10 hover:text-white pointer-coarse:h-11 pointer-coarse:w-11'
    return (
      <div className={`relative ${className}`}>
        <button
          type="button"
          onClick={() => {
            if (!running) return void enable()
            // Muted: the speaker button UNMUTES (and shows the mixer), rather
            // than opening a panel of greyed-out sliders.
            if (mix.muted) {
              engine.setMuted(false)
              setOpen(true)
              return
            }
            setOpen((v) => !v)
          }}
          aria-expanded={running ? open : undefined}
          aria-label={!running ? 'Turn on sound' : open ? 'Hide sound settings' : 'Sound settings'}
          title={!running ? 'Turn on sound' : 'Sound'}
          className={iconClass}
        >
          <SpeakerIcon muted={!running || mix.muted} />
        </button>
        {running && open && (
          <div className="absolute top-full right-0 z-30 mt-3">{mixer}</div>
        )}
      </div>
    )
  }

  if (!running) {
    return (
      <div className={`pointer-events-auto flex flex-col items-end gap-1.5 ${className}`}>
        <button
          type="button"
          onClick={() => void enable()}
          className="flex min-h-9 items-center gap-2 rounded-lg border border-white/15 bg-slate-950/65 px-3 text-xs text-white shadow-lg backdrop-blur-md transition hover:bg-slate-900/80 pointer-coarse:min-h-11 pointer-coarse:px-4"
        >
          <SpeakerIcon muted />
          Turn on sound
        </button>
        {!hintSeen && (
          <p className={`max-w-[13rem] rounded-lg border ${inWorld ? 'max-sm:hidden' : ''} border-white/10 bg-slate-950/55 px-3 py-2 text-right text-[0.65rem] leading-relaxed text-white/70 shadow-lg backdrop-blur-md`}
          >
            Headphones recommended — the sea, the stage and the crowd are placed
            around you in 3D.
          </p>
        )}
      </div>
    )
  }

  return (
    <div className={`pointer-events-auto flex flex-col items-end gap-1.5 ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={open ? 'Hide sound settings' : 'Sound settings'}
        className="flex min-h-9 items-center gap-2 rounded-lg border border-white/15 bg-slate-950/65 px-2.5 text-xs text-white shadow-lg backdrop-blur-md transition hover:bg-slate-900/80 pointer-coarse:min-h-11 pointer-coarse:px-3.5"
      >
        <SpeakerIcon muted={mix.muted} />
        <span className="text-white/80">{mix.muted ? 'Muted' : 'Sound'}</span>
      </button>

      {open && mixer}
    </div>
  )
}

type SliderProps = {
  label: string
  hint: string
  value: number
  disabled: boolean
  onChange: (value: number) => void
}

function Slider({ label, hint, value, disabled, onChange }: SliderProps) {
  return (
    <label className={`mb-2.5 block ${disabled ? 'opacity-40' : ''}`}>
      <span className="flex items-baseline justify-between">
        <span className="text-[0.7rem] text-white/85">{label}</span>
        <span className="text-[0.6rem] tabular-nums text-white/55">{Math.round(value * 100)}</span>
      </span>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={value}
        disabled={disabled}
        aria-label={`${label} volume`}
        onChange={(event) => onChange(Number(event.target.value))}
        className="mt-1.5 h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/25 accent-white pointer-coarse:h-2.5"
      />
      <span className="mt-0.5 block text-[0.58rem] text-white/50">{hint}</span>
    </label>
  )
}

function SpeakerIcon({ muted }: { muted: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-3.5 w-3.5 fill-none stroke-current stroke-[1.8]">
      <path d="M4 9.5h3.2L12 5.5v13L7.2 14.5H4z" strokeLinejoin="round" />
      {muted ? (
        <path d="M16 9.5l4 5m0-5l-4 5" strokeLinecap="round" />
      ) : (
        <>
          <path d="M15.5 9.2a4 4 0 0 1 0 5.6" strokeLinecap="round" />
          <path d="M18 7a7.5 7.5 0 0 1 0 10" strokeLinecap="round" />
        </>
      )}
    </svg>
  )
}
