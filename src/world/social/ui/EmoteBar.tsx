/**
 * The emote control. Bottom centre, in world only.
 *
 * WHY BOTTOM CENTRE. Every other corner is spoken for (the overlay comments in
 * App.tsx lay them out: wordmark and clock top-left, identity top-right,
 * thumbstick bottom-left, voice bottom-right), and bottom-centre is free as
 * soon as the player walks — the lobby countdown that lives there is gone by
 * then. It is also the one place both thumbs can reach on a phone held in two
 * hands without crossing the joystick or the mic.
 *
 * WHY BUTTONS AND NOT A WHEEL. A radial menu looks better in a screenshot and
 * is worse in every other way: it needs a press-and-hold, it cannot be reached
 * by keyboard, it cannot be read by a screen reader, and on a phone it covers
 * the thing you are trying to emote at. Five labelled buttons are reachable by
 * Tab, operable by 1-5, and take up a strip 44 px tall.
 *
 * THE COOLDOWN IS SHOWN, NOT HIDDEN. The rate limiter will refuse emotes, and a
 * button that silently does nothing is the worst possible way to tell someone
 * that. So the bar dims and counts, which reads as "in a moment" rather than
 * "broken".
 */

import { socialBus } from '../bus'
import { EMOTES, EMOTE_COLOR, type EmoteId } from '../emotes'
import { useSocialReadout } from './useSocialReadout'

/** Short glyphs for the buttons. Text, not icons: text scales, translates, and
 *  needs no atlas — and these five words are short enough to be icons. */
const LABEL: Record<EmoteId, string> = {
  wave: 'Wave',
  cheer: 'Cheer',
  clap: 'Clap',
  dance: 'Dance',
  point: 'Point',
}

function cssColor(emote: EmoteId, alpha: number): string {
  const [r, g, b] = EMOTE_COLOR[emote]
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${alpha})`
}

export type EmoteBarProps = {
  /** Hidden in the lobby and during photo mode. */
  visible: boolean
}

export default function EmoteBar({ visible }: EmoteBarProps) {
  const readout = useSocialReadout()
  if (!visible || readout.photoActive) return null

  const cooling = readout.emoteCooldown > 0
  const roar = readout.roar

  return (
    /*
      On a narrow screen there is no free bottom-centre: the voice panel takes
      the right and, on touch, the thumbstick the left, and the three collided.
      So below `sm` the bar sits above the taller of the two. `--voice-clear` is
      published by VoiceControls; 11.5rem is the thumbstick's own footprint
      (p-4 + 132px + its 2.25rem bottom padding, see TouchJoystick).
    */
    <div className="pointer-events-none absolute bottom-0 left-1/2 z-20 flex -translate-x-1/2 flex-col items-center gap-1.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] max-sm:pb-[calc(max(var(--voice-clear,0px),0.75rem)+0.5rem+env(safe-area-inset-bottom))] max-sm:pointer-coarse:pb-[calc(max(var(--voice-clear,0px),11.5rem)+0.5rem+env(safe-area-inset-bottom))] sm:pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
      {/*
        The crowd meter. Only appears once more than a couple of people are
        doing something at once — below that it is noise, and a meter that is
        always on screen stops meaning anything.
      */}
      {roar > 0.15 && (
        <div className="pointer-events-none flex items-center gap-2 rounded-full bg-black/35 px-3 py-1 backdrop-blur-sm">
          <span className="text-[0.6rem] font-semibold tracking-[0.18em] text-amber-200/80 uppercase">
            {readout.cheerers > 1 ? `${readout.cheerers} together` : 'with you'}
          </span>
          <span className="relative block h-1 w-20 overflow-hidden rounded-full bg-white/15">
            <span
              className="absolute inset-y-0 left-0 rounded-full bg-amber-300 transition-[width] duration-200"
              style={{ width: `${Math.round(roar * 100)}%` }}
            />
          </span>
        </div>
      )}

      <div
        className="pointer-events-auto flex items-stretch gap-1 rounded-2xl bg-black/45 p-1 shadow-lg ring-1 ring-white/10 backdrop-blur-sm"
        role="group"
        aria-label="Emotes"
      >
        {EMOTES.map((emote, index) => (
          <button
            key={emote}
            type="button"
            // Not `disabled`: a disabled button cannot be focused, so a
            // keyboard user loses their place in the bar every time the
            // cooldown ticks. It stays focusable and simply refuses, which the
            // rate limiter does anyway.
            aria-disabled={cooling}
            aria-keyshortcuts={String(index + 1)}
            onClick={() => socialBus.requestEmote(emote)}
            className="group relative flex min-w-[3.1rem] flex-col items-center justify-center rounded-xl px-2 py-1.5 text-[0.68rem] font-semibold text-stone-100 transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 active:scale-95 pointer-coarse:min-h-11 sm:min-w-[3.6rem] sm:text-xs"
            style={{ opacity: cooling ? 0.45 : 1 }}
          >
            <span
              aria-hidden
              className="mb-1 block h-1 w-5 rounded-full"
              style={{ backgroundColor: cssColor(emote, 0.9) }}
            />
            {LABEL[emote]}
            <span className="mt-0.5 hidden text-[0.55rem] font-normal text-stone-400 sm:block">
              {index + 1}
            </span>
          </button>
        ))}
      </div>

      {cooling && (
        <span className="pointer-events-none text-[0.6rem] text-stone-400" aria-live="polite">
          ready in {readout.emoteCooldown.toFixed(1)}s
        </span>
      )}
    </div>
  )
}
