import { useEffect, useId, useRef, useState } from 'react'
import { useCoarsePointer } from '../hooks/useCoarsePointer'
import type { ProximityVoice, VoiceSpeaker } from '../voice/useProximityVoice'
import type { VoiceReportReason } from '../voice/signalling'

type VoiceControlsProps = {
  voice: ProximityVoice
  /**
   * The first tap on Talk, while the mic consent question is unanswered. The
   * app opens the consent dialog then, not on arrival: a mic request is easier
   * to say yes to when you have just asked to talk.
   */
  onRequestTalk?: () => void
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
 *
 * COLLAPSED ON TOUCH, and not for tidiness. Measured in Chrome at 320px: the
 * open panel is ~208px wide and ~220px tall in the bottom-right corner, and the
 * thumbstick is 132px wide in the bottom-left — they overlapped, and the names
 * disappeared behind the pad. On a phone the roster therefore starts folded to
 * its heading, which still answers "who is near me" with a count, and the panel
 * lifts clear of the stick when it is opened. A mouse gets it open, as before:
 * there is no stick to collide with and the screen has room.
 */
export default function VoiceControls({ voice, onRequestTalk }: VoiceControlsProps) {
  const [openMenu, setOpenMenu] = useState<string | null>(null)
  const [reporting, setReporting] = useState<string | null>(null)
  const [reported, setReported] = useState<string[]>([])
  const rootRef = useRef<HTMLDivElement>(null)
  const coarsePointer = useCoarsePointer()
  const rosterId = useId()
  // Initialised from the pointer at mount. Deliberately NOT re-synced: once a
  // visitor has opened or closed this themselves, a tablet's keyboard being
  // attached is no reason to overrule them.
  const [rosterOpen, setRosterOpen] = useState(() => !coarsePointer)
  /*
   * Collapsed to a single "Talk" pill until it is needed: tapped, or someone
   * comes within earshot. The full panel's permanent "Nobody within earshot"
   * state was a quarter of the corner spent saying nothing.
   */
  const [expanded, setExpanded] = useState(false)
  const someoneNear = voice.speakers.length > 0
  const panelOpen = expanded || someoneNear

  /*
   * Publish how much of the bottom of the screen this panel takes, as
   * `--voice-clear` on <html>. On a narrow screen the emote bar is centred
   * along the same bottom edge and has to sit above this panel, whose height
   * changes as the roster opens and people come and go.
   */
  useEffect(() => {
    const element = rootRef.current
    if (!element) return
    const root = document.documentElement
    const publish = () => {
      const clear = Math.max(0, window.innerHeight - element.getBoundingClientRect().top)
      root.style.setProperty('--voice-clear', `${Math.round(clear)}px`)
    }
    publish()
    const observer = new ResizeObserver(publish)
    observer.observe(element)
    window.addEventListener('resize', publish)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', publish)
      root.style.removeProperty('--voice-clear')
    }
  }, [rosterOpen, panelOpen])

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

  if (!panelOpen) {
    const near = voice.speakers.length
    return (
      <div ref={rootRef} className="pointer-events-auto motion-safe:animate-rise">
        <button
          type="button"
          onClick={() => {
            setExpanded(true)
            if (voice.consentNeeded) onRequestTalk?.()
          }}
          aria-label={`Voice chat: ${micEnabled ? 'mic on' : 'mic off'}, ${near} near you. Open voice controls`}
          className={`flex h-10 items-center gap-2.5 rounded-full border border-white/15 bg-slate-950/65 pr-3.5 pl-3 text-xs text-white shadow-lg backdrop-blur-md transition hover:bg-slate-900/80 pointer-coarse:h-11 ${
            talking ? 'ring-2 ring-emerald-400/80' : ''
          }`}
        >
          <MicIcon />
          <span className="font-medium">{micEnabled ? (talking ? 'Talking' : 'Mic on') : 'Talk'}</span>
          {micEnabled && pushToTalk && !coarsePointer && (
            <span className="text-[0.68rem] text-white/50">hold V</span>
          )}
          <span className="border-l border-white/15 pl-2.5 text-white/60">{near} near</span>
        </button>
      </div>
    )
  }

  const handleReport = (playerId: string, reason: VoiceReportReason) => {
    voice.report(playerId, reason)
    setReported((prev) => (prev.includes(playerId) ? prev : [...prev, playerId]))
    setReporting(null)
    setOpenMenu(null)
  }

  return (
    <div
      ref={rootRef}
      className={`pointer-events-auto flex flex-col gap-2 rounded-xl border border-white/15 bg-slate-950/65 p-2 text-white shadow-lg backdrop-blur-md motion-safe:animate-rise ${
        rosterOpen
          ? // Open on a touch screen, the panel is lifted a thumbstick's height
            // off the bottom so the two controls never share a pixel.
            'w-52 pointer-coarse:mb-44 sm:w-56'
          : 'w-auto'
      }`}
    >
      <div className="flex items-center gap-1.5">
        {!someoneNear && (
          <button
            type="button"
            onClick={() => setExpanded(false)}
            aria-label="Collapse voice controls"
            title="Collapse"
            className="flex min-h-9 w-7 items-center justify-center rounded-lg text-white/55 transition hover:bg-white/10 hover:text-white pointer-coarse:min-h-11 pointer-coarse:w-9"
          >
            <span aria-hidden="true">▾</span>
          </button>
        )}
        <button
          type="button"
          aria-pressed={micEnabled}
          aria-label={micEnabled ? 'Turn microphone off' : 'Turn microphone on'}
          onClick={() => {
            if (micEnabled) voice.disableMic()
            else void voice.enableMic()
          }}
          disabled={micStatus === 'requesting'}
          className={`flex min-h-9 flex-1 items-center gap-2 rounded-lg px-2.5 text-xs font-medium transition disabled:opacity-50 pointer-coarse:min-h-11 ${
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
          className={`min-h-9 rounded-lg px-2.5 text-[0.65rem] transition pointer-coarse:min-h-11 ${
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
          className={`min-h-10 rounded-lg px-2.5 text-xs font-medium transition select-none pointer-coarse:min-h-14 ${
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

      {/*
        The heading IS the control. Collapsed it still carries the headline
        answer — how many people are within earshot — so folding the list away
        costs the visitor information they have to go looking for, not
        information they lose.
      */}
      <button
        type="button"
        onClick={() => setRosterOpen((v) => !v)}
        aria-expanded={rosterOpen}
        aria-controls={rosterId}
        className="flex min-h-6 items-center gap-1 rounded px-1 text-[0.6rem] tracking-wide text-white/55 uppercase transition hover:text-white pointer-coarse:min-h-9"
      >
        <span
          aria-hidden="true"
          className={`text-[0.55rem] ${rosterOpen ? 'rotate-90' : ''}`}
        >
          ▸
        </span>
        Near you{voice.speakers.length > 0 ? ` · ${voice.speakers.length}` : ''}
      </button>

      {/*
        Bounded on purpose. A crowded promenade can put a dozen people within
        earshot, and an unbounded list would grow up the screen and over the
        thumbstick — the one control the visitor cannot do without.

        Closed with a class rather than the `hidden` attribute: Tailwind's
        `display:flex` beats the attribute's UA `display:none`, so the list
        would stay on screen while telling assistive tech it was shut.
      */}
      <div
        id={rosterId}
        className={`max-h-40 flex-col gap-0.5 overflow-y-auto overscroll-contain pointer-coarse:max-h-32 ${
          rosterOpen ? 'flex' : 'hidden'
        }`}
      >
        {voice.speakers.length === 0 && (
          <p className="px-1 py-1 text-[0.65rem] text-white/55">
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
  // "Audible" is the voice layer's own word for in-range AND inside the
  // nearest-eight playback budget. Someone outside it is listed — they are
  // still beside you — but shown as what they are: present, not yet hearable.
  const live = speaker.speaking && !speaker.muted && speaker.audible

  return (
    <div className={`rounded-lg px-1 py-0.5 hover:bg-white/5 ${speaker.audible ? '' : 'opacity-60'}`}>
      <div className="flex items-center gap-1.5">
        {/*
          A level meter, not a lamp. `level` is the smoothed 0..1 loudness the
          voice layer already computes, so the dot swells with how loudly
          someone is actually talking — which is what tells you who is saying
          the thing you just heard, in a crowd where four dots are lit.

          Driven by an inline style rather than a CSS animation: it is a value,
          not motion for its own sake, so it stays truthful under
          prefers-reduced-motion instead of being frozen by it.
        */}
        <span
          aria-hidden="true"
          style={
            live
              ? {
                  transform: `scale(${(1 + speaker.level * 0.7).toFixed(3)})`,
                  boxShadow: `0 0 ${4 + speaker.level * 7}px ${speaker.level * 1.5}px rgba(110,231,183,${0.35 + speaker.level * 0.5})`,
                }
              : undefined
          }
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
            live ? 'bg-emerald-300' : 'bg-white/20'
          }`}
        />
        <span className="min-w-0 flex-1 truncate text-xs" title={speaker.name}>
          {speaker.name}
          {live && <span className="sr-only"> is speaking</span>}
        </span>
        <span
          className="shrink-0 text-[0.6rem] text-white/50 tabular-nums"
          title={speaker.audible ? undefined : 'Out of earshot — walk closer'}
        >
          {speaker.audible ? `${Math.round(speaker.distance)} m` : 'far'}
        </span>
        <button
          type="button"
          aria-pressed={speaker.muted}
          aria-label={speaker.muted ? `Unmute ${speaker.name}` : `Mute ${speaker.name}`}
          onClick={onToggleMute}
          className={`flex min-h-6 shrink-0 items-center rounded px-1.5 text-[0.6rem] transition pointer-coarse:min-h-9 pointer-coarse:px-2 ${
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
          className="flex min-h-6 min-w-5 shrink-0 items-center justify-center rounded text-[0.8rem] leading-none text-white/45 transition hover:bg-white/10 hover:text-white pointer-coarse:min-h-9 pointer-coarse:min-w-9"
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
                className="flex min-h-7 items-center rounded px-1.5 text-left text-[0.65rem] text-white/70 transition hover:bg-white/10 hover:text-white disabled:opacity-40 pointer-coarse:min-h-10"
              >
                {blocked ? 'Blocked' : 'Block — hide and silence them'}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={onOpenReport}
                disabled={reported}
                className="flex min-h-7 items-center rounded px-1.5 text-left text-[0.65rem] text-white/70 transition hover:bg-white/10 hover:text-white disabled:opacity-40 pointer-coarse:min-h-10"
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
                className="flex min-h-7 items-center rounded px-1.5 text-left text-[0.65rem] text-white/70 transition hover:bg-white/10 hover:text-white pointer-coarse:min-h-10"
              >
                {reason.label}
              </button>
            ))}
        </div>
      )}
    </div>
  )
}

function MicIcon() {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  )
}
