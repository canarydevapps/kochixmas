/**
 * The shared moment, as an interface.
 *
 * It asks one thing and reports one thing. "Count it in with everyone" with a
 * button, and then how many people are doing it. That is the whole design, and
 * the restraint is deliberate: at 23:59:52 nobody is going to read a panel, and
 * anything that needs reading at that moment is in the way of the moment.
 *
 * THE NUMBER IS DOM, NOT 3D. A huge "5" floating over the crowd was the obvious
 * version and it is worse: in the world it is a draw call, it fights the
 * fireworks for the same pixels, it is unreadable at a grazing camera angle, it
 * cannot be read aloud by a screen reader, and it has to be re-rendered to a
 * texture every second. In the overlay it is crisp at any DPI, free, announced
 * to assistive tech by `aria-live`, and it can be as large as the viewport.
 *
 * WHAT "JOIN" MEANS. Pressing it fires a cheer — the same four bytes as the
 * emote bar's cheer button, through the same rate limiter — and that is what
 * registers you. There is no separate "join" message on the wire, and that is
 * on purpose: a cheer IS joining in, and inventing a second message would mean
 * a second thing to rate limit, a second thing to spoof, and a state where you
 * had joined but were not cheering.
 */

import { EVENT } from '../../../event'
import { useMidnightMoment } from '../../midnight/moment'
import { socialBus } from '../bus'
import { useSocialReadout } from './useSocialReadout'

export type MidnightPromptProps = {
  visible: boolean
}

export default function MidnightPrompt({ visible }: MidnightPromptProps) {
  const readout = useSocialReadout()
  // At zero the title card (components/midnight/MidnightMoment) takes the
  // centre of the screen; this steps aside rather than stacking under it.
  const { titleCard } = useMidnightMoment()
  if (!visible || readout.photoActive) return null

  const { phase, count, joined, selfJoined } = readout
  if (phase === 'off') return null

  const counting = phase === 'countin' && count > 0
  // A short line once the card has gone, then out of the way: play goes on.
  const after = !titleCard && (phase === 'strike' || phase === 'release')

  return (
    <div className="pointer-events-none absolute inset-x-0 top-[22%] z-20 flex flex-col items-center gap-3 px-4 text-center">
      {/*
        The one keyframe this module needs, carried with the component rather
        than added to the project's global stylesheet — which another agent owns
        tonight, and which should not grow a rule for a thing that is on screen
        for ten seconds a year. React 19 hoists a keyed <style> to the head and
        de-duplicates it, so this is one rule however many times it renders.
      */}
      <style href="social-count-keyframes" precedence="default">{
        `@keyframes social-count {
            0%   { opacity: 0; transform: scale(1.45); }
            35%  { opacity: 1; transform: scale(1); }
            100% { opacity: 0.85; transform: scale(1); }
          }`
      }</style>

      {counting && (
        <span
          // Only the number is live. Announcing the whole panel every second
          // would have a screen reader talking over the last ten seconds of the
          // year, which is precisely the wrong moment to be talked over.
          aria-live="assertive"
          aria-atomic="true"
          /*
           * Keyed on the number itself. React therefore REMOUNTS the element
           * every second, which restarts any entry transition without a timer
           * and without the animation ever drifting out of step with the
           * server clock that produced the number.
           */
          key={count}
          className="block animate-[social-count_0.9s_ease-out] font-semibold text-amber-200 tabular-nums motion-reduce:animate-none"
          style={{
            fontSize: 'clamp(5rem, 26vmin, 16rem)',
            lineHeight: 0.9,
            // Dark under-shadow for legibility over a bright sky, warm glow on
            // top so it reads as part of the night rather than a sticker.
            textShadow: '0 3px 18px rgba(0,0,0,0.8), 0 0 42px rgba(251,191,36,0.45)',
          }}
        >
          {count}
        </span>
      )}
      {counting && (
        <p className="text-xs font-semibold tracking-[0.2em] text-amber-100/90 uppercase drop-shadow-[0_1px_8px_rgba(0,0,0,0.9)] sm:text-sm">
          to {EVENT.year}
        </p>
      )}

      {phase === 'gathering' && !selfJoined && (
        <p className="text-sm font-medium text-stone-200 drop-shadow-[0_1px_10px_rgba(0,0,0,0.8)] sm:text-base">
          Midnight is close. Count it in with everyone.
        </p>
      )}

      {after && (
        <p className="text-base font-semibold text-amber-100 drop-shadow-[0_1px_12px_rgba(0,0,0,0.8)] sm:text-xl">
          {joined > 1 ? `Happy New Year — from ${joined} of you` : 'Happy New Year'}
        </p>
      )}

      {(phase === 'gathering' || phase === 'countin' || phase === 'strike') && (
        <div className="pointer-events-auto flex flex-col items-center gap-1.5">
          {selfJoined ? (
            <span className="rounded-full bg-amber-300/15 px-4 py-1.5 text-xs font-semibold tracking-wide text-amber-200 ring-1 ring-amber-200/40">
              You&rsquo;re in
            </span>
          ) : (
            <button
              type="button"
              onClick={() => socialBus.requestEmote('cheer')}
              className="rounded-full bg-amber-300 px-5 py-2 text-sm font-semibold text-stone-900 shadow-lg transition hover:bg-amber-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white active:scale-95"
            >
              Count me in
            </button>
          )}
          {joined > 0 && (
            <span className="text-[0.68rem] text-stone-300/90 tabular-nums" aria-live="polite">
              {joined === 1 ? '1 person counting' : `${joined} people counting`}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
