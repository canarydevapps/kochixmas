import { useEffect, useRef, useState } from 'react'
import type { ProximityVoice, VoiceSpeaker } from '../voice/useProximityVoice'
import type { VoiceReportReason } from '../voice/signalling'

type VoiceControlsProps = {
  voice: ProximityVoice
}

const REPORT_REASONS: { value: VoiceReportReason; label: string }[] = [
  { value: 'harassment', label: 'Harassment' },
  { value: 'abuse', label: 'Abuse or slurs' },
  { value: 'spam', label: 'Spam or noise' },
  { value: 'other', label: 'Something else' },
]

/**
 * The whole voice UI: mic toggle, push-to-talk, who is talking near you, and the
 * per-player mute / block / report menu.
 *
 * SAFETY REACHABILITY: muting is a single tap on the row itself — no menu, no
 * confirmation — because the moment you want someone quiet is the moment you do
 * not want to go hunting through settings. Block and report are one tap further,
 * behind the row's "…" menu, with the report reasons as four plain buttons. Worst
 * case from "this person is awful" to "reported and gone" is three taps.
 */
export default function VoiceControls({ voice }: VoiceControlsProps) {
  const [openMenu, setOpenMenu] = useState<string | null>(null)
  const [reporting, setReporting] = useState<string | null>(null)
  const [reported, setReported] = useState<string[]>([])
  const rootRef = useRef<HTMLDivElement>(null)

  // Close the per-player menu on an outside click or Escape.
  useEffect(() => {
    if (!openMenu) return
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return
      if (!rootRef.current?.contains(event.target)) {
        setOpenMenu(null)
        setReporting(null)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpenMenu(null)
      setReporting(null)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [openMenu])

  if (!voice.available) return null

  const { micEnabled, micStatus, pushToTalk, pttActive } = voice
  const talking = micEnabled && (!pushToTalk || pttActive)

  const handleReport = (playerId: string, reason: VoiceReportReason) => {
    voice.report(playerId, reason)
    setReported((prev) => (prev.includes(playerId) ? prev : [...prev, playerId]))
    setReporting(null)
    setOpenMenu(null)
  }

  return (
    <div
      ref={rootRef}
      className="pointer-events-auto flex w-56 flex-col gap-2 rounded-xl border border-white/15 bg-slate-950/60 p-2 text-white shadow-lg backdrop-blur-md"
    >
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-pressed={micEnabled}
          aria-label={micEnabled ? 'Turn microphone off' : 'Turn microphone on'}
          onClick={() => {
            if (micEnabled) voice.disableMic()
            else void voice.enableMic()
          }}
          disabled={micStatus === 'requesting'}
          className={`flex flex-1 items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
            micEnabled
              ? 'bg-emerald-400/90 text-slate-900 hover:bg-emerald-300'
              : 'border border-white/15 text-white/75 hover:bg-white/10 hover:text-white'
          }`}
        >
          <span
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 rounded-full ${
              talking ? 'bg-slate-900' : micEnabled ? 'bg-slate-900/40' : 'bg-white/40'
            }`}
          />
          {micStatus === 'requesting' ? 'Asking…' : micEnabled ? 'Mic on' : 'Mic off'}
        </button>

        <button
          type="button"
          aria-pressed={pushToTalk}
          aria-label="Push to talk"
          title="Push to talk (hold V)"
          onClick={() => {
            voice.setPushToTalk(!pushToTalk)
          }}
          className={`rounded-lg px-2 py-1.5 text-[0.65rem] transition ${
            pushToTalk
              ? 'bg-white/90 text-slate-900'
              : 'border border-white/15 text-white/60 hover:bg-white/10 hover:text-white'
          }`}
        >
          PTT
        </button>
      </div>

      {pushToTalk && micEnabled && (
        <button
          type="button"
          aria-label="Hold to talk"
          aria-pressed={pttActive}
          onPointerDown={() => {
            voice.setPttActive(true)
          }}
          onPointerUp={() => {
            voice.setPttActive(false)
          }}
          // Dragging off the button, or the browser stealing the pointer, must
          // not leave the mic stuck open.
          onPointerLeave={() => {
            voice.setPttActive(false)
          }}
          onPointerCancel={() => {
            voice.setPttActive(false)
          }}
          className={`rounded-lg px-2.5 py-2 text-xs font-medium transition select-none ${
            pttActive ? 'bg-emerald-400/90 text-slate-900' : 'border border-white/15 text-white/75'
          }`}
        >
          {pttActive ? 'Talking…' : 'Hold to talk (V)'}
        </button>
      )}

      {micStatus === 'denied' && (
        <p className="text-[0.65rem] leading-relaxed text-amber-200/80">
          Your browser is blocking the mic. Allow it in the address-bar padlock, then tap Mic off.
        </p>
      )}
      {micStatus === 'unavailable' && (
        <p className="text-[0.65rem] leading-relaxed text-white/50">
          No microphone found — you can still hear everyone around you.
        </p>
      )}
      {voice.networkWarning && (
        <p className="text-[0.65rem] leading-relaxed text-amber-200/80">
          This network is blocking peer-to-peer audio, so some voices may not come through.
        </p>
      )}
      {voice.nearStage && (
        <p className="text-[0.65rem] leading-relaxed text-white/60" role="status">
          It&apos;s loud here — move away from the stage to talk.
        </p>
      )}

      <div className="flex flex-col gap-0.5">
        <p className="px-1 text-[0.6rem] tracking-wide text-white/35 uppercase">
          Near you{voice.speakers.length > 0 ? ` · ${voice.speakers.length}` : ''}
        </p>
        {voice.speakers.length === 0 && (
          <p className="px-1 py-1 text-[0.65rem] text-white/40">
            Nobody within earshot. Walk closer to someone to talk.
          </p>
        )}
        {voice.speakers.map((speaker) => (
          <SpeakerRow
            key={speaker.id}
            speaker={speaker}
            blocked={voice.blockedIds.includes(speaker.id)}
            reported={reported.includes(speaker.id)}
            menuOpen={openMenu === speaker.id}
            reportOpen={reporting === speaker.id}
            onToggleMenu={() => {
              setOpenMenu((prev) => (prev === speaker.id ? null : speaker.id))
              setReporting(null)
            }}
            onToggleMute={() => {
              voice.mute(speaker.id)
            }}
            onBlock={() => {
              voice.block(speaker.id, true)
              setOpenMenu(null)
            }}
            onOpenReport={() => {
              setReporting(speaker.id)
            }}
            onReport={(reason) => {
              handleReport(speaker.id, reason)
            }}
          />
        ))}
      </div>
    </div>
  )
}

type SpeakerRowProps = {
  speaker: VoiceSpeaker
  blocked: boolean
  reported: boolean
  menuOpen: boolean
  reportOpen: boolean
  onToggleMenu: () => void
  onToggleMute: () => void
  onBlock: () => void
  onOpenReport: () => void
  onReport: (reason: VoiceReportReason) => void
}

function SpeakerRow({
  speaker,
  blocked,
  reported,
  menuOpen,
  reportOpen,
  onToggleMenu,
  onToggleMute,
  onBlock,
  onOpenReport,
  onReport,
}: SpeakerRowProps) {
  return (
    <div className="rounded-lg px-1 py-0.5 hover:bg-white/5">
      <div className="flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className={`h-1.5 w-1.5 shrink-0 rounded-full transition ${
            speaker.speaking && !speaker.muted
              ? 'bg-emerald-300 shadow-[0_0_6px_1px_rgba(110,231,183,0.8)]'
              : 'bg-white/20'
          }`}
        />
        <span className="min-w-0 flex-1 truncate text-xs" title={speaker.name}>
          {speaker.name}
          {speaker.speaking && !speaker.muted && <span className="sr-only"> is speaking</span>}
        </span>
        <span className="shrink-0 text-[0.6rem] text-white/35">
          {speaker.distance < 10 ? `${speaker.distance.toFixed(0)} m` : '—'}
        </span>
        <button
          type="button"
          aria-pressed={speaker.muted}
          aria-label={speaker.muted ? `Unmute ${speaker.name}` : `Mute ${speaker.name}`}
          onClick={onToggleMute}
          className={`shrink-0 rounded px-1.5 py-0.5 text-[0.6rem] transition ${
            speaker.muted
              ? 'bg-white/20 text-white'
              : 'text-white/45 hover:bg-white/10 hover:text-white'
          }`}
        >
          {speaker.muted ? 'Muted' : 'Mute'}
        </button>
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label={`More options for ${speaker.name}`}
          onClick={onToggleMenu}
          className="shrink-0 rounded px-1 py-0.5 text-[0.7rem] leading-none text-white/45 transition hover:bg-white/10 hover:text-white"
        >
          ⋯
        </button>
      </div>

      {menuOpen && (
        <div role="menu" className="mt-1 mb-1 ml-3 flex flex-col gap-0.5 border-l border-white/10 pl-2">
          {!reportOpen && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={onBlock}
                disabled={blocked}
                className="rounded px-1.5 py-1 text-left text-[0.65rem] text-white/70 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
              >
                {blocked ? 'Blocked' : 'Block — hide and silence them'}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={onOpenReport}
                disabled={reported}
                className="rounded px-1.5 py-1 text-left text-[0.65rem] text-white/70 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
              >
                {reported ? 'Reported' : 'Report to moderators'}
              </button>
            </>
          )}
          {reportOpen &&
            REPORT_REASONS.map((reason) => (
              <button
                key={reason.value}
                type="button"
                role="menuitem"
                onClick={() => {
                  onReport(reason.value)
                }}
                className="rounded px-1.5 py-1 text-left text-[0.65rem] text-white/70 transition hover:bg-white/10 hover:text-white"
              >
                {reason.label}
              </button>
            ))}
        </div>
      )}
    </div>
  )
}
