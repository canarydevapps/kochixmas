import { EVENT } from '../event'
import type { Countdown as CountdownValue } from '../hooks/useCountdown'
import { ControlsHelpButton, ControlsHelpCard, useControlsHelp } from './ControlsHelp'
import Countdown, { CountdownStrip } from './Countdown'
import ParadeToast from './parade/ParadeToast'
import WorldLoading from './WorldLoading'

/**
 * The read-only chrome: the wordmark, the clock, and the controls card. Nothing
 * here changes state the world cares about, which is why it can sit on its own
 * layer underneath the interactive panels.
 *
 * TWO LAYOUTS, and the difference between them is the whole point of this file.
 *
 *   lobby — you are nobody yet and there is nothing to walk, so the clock IS
 *     the page: wordmark and countdown locked up together across the bottom,
 *     centred, with the top-right corner left free for the entry panel.
 *
 *   world — you are a person on a promenade. The countdown shrinks to a single
 *     line in a corner pill, because a 48-point clock in the middle of the
 *     screen is something you walk BEHIND. That was the specific complaint and
 *     this is the specific fix.
 *
 * COLLISIONS ARE THE REAL CONSTRAINT HERE, so, written down:
 *   · Nothing of ours is ever centred at the TOP — that is where a centred
 *     wordmark would run into the entry panel on every screen under a laptop.
 *   · In the world the pill drops the wordmark below `sm`, leaving the clock
 *     alone, so it and the identity chip opposite both fit across 320px.
 *   · A phone on its side is only ~375px tall: the hero clock would reach up
 *     into the entry panel, so under 560px of height the lobby shows the same
 *     one-line strip the world uses.
 */

type HudProps = {
  value: CountdownValue
  /** The visitor is in the world and walking: shrink to the corner pill. */
  inWorld: boolean
  /** No WebGL means no camera and no avatar, so there are no controls to teach. */
  canRender3D: boolean
  /** Thumbs or a mouse — decides which control list the help card shows. */
  coarsePointer: boolean
}

function Wordmark() {
  return (
    <h1 className="flex flex-col items-center gap-1">
      <span className="text-lg leading-none font-semibold tracking-[0.3em] text-white/90 lowercase sm:text-2xl">
        {EVENT.brand}
      </span>
      <span className="text-[0.55rem] tracking-[0.4em] text-white/50 uppercase sm:text-[0.65rem]">
        {EVENT.city}
      </span>
    </h1>
  )
}

export default function Hud({ value, inWorld, canRender3D, coarsePointer }: HudProps) {
  // Called before the early return below, as hooks must be; it only counts
  // steps taken in the world.
  const help = useControlsHelp(coarsePointer, inWorld && canRender3D)

  /* ---------------- in the world ---------------- */

  if (inWorld) {
    return (
      <div className="pointer-events-none absolute top-0 left-0 z-10 flex flex-col items-start gap-2 pt-[calc(0.75rem+env(safe-area-inset-top))] pr-3 pb-3 pl-[calc(0.75rem+env(safe-area-inset-left))] sm:pt-[calc(1.5rem+env(safe-area-inset-top))] sm:pr-6 sm:pb-6 sm:pl-[calc(1.5rem+env(safe-area-inset-left))]">
        {/*
          Wordmark and clock in one pill, kept to the brand's own line height so
          the whole strip is about as tall as a browser tab, and about as
          intrusive. On a phone the wordmark is what gives way; the clock
          never is.
        */}
        <div className="flex items-center gap-2.5 rounded-full border border-white/12 bg-slate-950/55 px-3.5 py-1.5 shadow-sm backdrop-blur-md">
          {/*
            The page needs exactly one h1 wherever you are in it. Below `sm`
            the wordmark is not drawn — there is no room for it beside the
            identity chip — so the heading survives as screen-reader-only text,
            and is dropped at `sm` where the visible version takes over rather
            than being announced twice.
          */}
          <h1 className="flex items-baseline gap-1.5">
            <span className="sr-only sm:hidden">
              {EVENT.brand} — {EVENT.city}
            </span>
            <span className="hidden text-[0.78rem] leading-none font-semibold tracking-[0.18em] text-white/90 lowercase sm:inline">
              {EVENT.brand}
            </span>
            <span className="hidden text-[0.5rem] tracking-[0.22em] text-white/50 uppercase sm:inline">
              {EVENT.city}
            </span>
          </h1>
          <span aria-hidden="true" className="hidden h-3 w-px bg-white/15 sm:block" />
          <CountdownStrip value={value} />
          {/* The controls live in this pill rather than as a second button
              under it: one anchored cluster per corner. */}
          {/* Below `sm` there is no room in this pill beside the identity chip
              (measured at 360px: the chip covered it), so the button sits
              under the pill there instead. One state, two placements, only
              one ever displayed. */}
          {canRender3D && (
            <>
              <span aria-hidden="true" className="hidden h-3 w-px bg-white/15 sm:block" />
              <ControlsHelpButton state={help} className="max-sm:hidden" />
            </>
          )}
        </div>

        {canRender3D && (
          <ControlsHelpButton
            state={help}
            className="my-0 border-white/15 bg-slate-950/55 backdrop-blur-md sm:hidden pointer-coarse:my-0"
          />
        )}
        {canRender3D && <ControlsHelpCard state={help} />}
        {/* Near the parade route, for a few seconds: "Parade in 1:00". In this
            column, not centred, so it never covers the view or another control. */}
        <ParadeToast held={help.open} />
      </div>
    )
  }

  /* ---------------- the lobby ---------------- */

  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex flex-col justify-end p-5 pb-8 sm:p-8 sm:pb-10">
      {/*
        A scrim, not decoration. The lobby clock is white text laid straight
        over a living scene, and the scene does not hold still — seen in Chrome
        over the lit promenade, "to 2027" and the unit labels were washing out
        against the bulbs. Everything else on screen carries its own glass
        panel; this lockup is the one thing that does not, so it gets the floor
        darkened under it instead. It also protects the map credit in the
        corner, which has to stay legible as a licence condition.
      */}
      <div
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 -z-10 h-56 bg-gradient-to-t from-[#050912]/85 via-[#050912]/45 to-transparent"
      />

      <div className="flex flex-col items-center gap-3">
        <Wordmark />

        {/* The hero clock, wherever there is the height for it. */}
        <div className="flex flex-col items-center gap-3 [@media(max-height:560px)]:hidden">
          <Countdown value={value} />

          {canRender3D && (
            <p className="text-[0.6rem] text-white/45 sm:text-[0.65rem]">
              {coarsePointer
                ? 'drag to look around · pinch to zoom'
                : 'drag to look around · scroll to zoom'}
            </p>
          )}
        </div>

        {/* A phone on its side. One line, so it cannot reach the entry panel. */}
        <div className="hidden [@media(max-height:560px)]:block">
          <CountdownStrip value={value} />
        </div>

        {/* Not a countdown: how far the world has loaded, in % and steps.
            Smaller than the clock, labelled in words, gone once it is up. */}
        <WorldLoading show={canRender3D} />
      </div>
    </div>
  )
}
