/**
 * Photo mode's interface: the framing guides and the shutter.
 *
 * THE INTERFACE IS THE PROBLEM photo mode exists to solve, so almost all of it
 * is absent. What remains:
 *
 *   - LETTERBOX. The chosen aspect is drawn as four opaque bars over the
 *     canvas, matching `cropRect` exactly. This is not decoration: the file is
 *     a different shape from the window, and composing to the window and then
 *     cropping is how you lose the top of the Pappanji. The bars ARE the frame.
 *   - THIRDS. Two lines each way, faint, toggleable.
 *   - A row of controls at the very bottom, and nothing else.
 *
 * No sliders for pitch, yaw or dolly: those are the drag and the wheel, which
 * the rig attaches to the canvas itself. A slider for something a drag already
 * does is a slider in the way of the picture.
 *
 * Everything in the main overlay — the clock, the emote bar, the mic, the
 * joystick — is hidden while this is open, by checking `photoActive`. That is
 * the whole promise of a photo mode and it has to be kept completely; one
 * surviving badge in a corner ruins every picture taken that evening.
 */

import { useEffect, useState } from 'react'

import { socialBus } from '../bus'
import { PHOTO_ASPECTS, aspectRatioFor, cropRect, type PhotoAspectId } from '../photo'
import { usePrefersReducedMotion } from '../../../hooks/usePrefersReducedMotion'
import { useSocialReadout } from './useSocialReadout'

export type PhotoModeOverlayProps = {
  /** False in the lobby; photo mode needs an avatar to orbit. */
  available: boolean
}

export default function PhotoModeOverlay({ available }: PhotoModeOverlayProps) {
  const readout = useSocialReadout()
  /*
   * Aspect and grid are read from the BUS, through the readout, rather than
   * mirrored into component state.
   *
   * They were mirrored, and the two drifted the moment anything but these
   * buttons set them — the keyboard, a saved preference, a test harness — which
   * showed up as a letterbox drawn for one aspect while the capture cropped to
   * another. The bus is the single owner; this component is a view of it.
   */
  const aspect: PhotoAspectId = readout.photoAspect
  const grid = readout.photoGrid
  const [flash, setFlash] = useState(false)
  const reduceMotion = usePrefersReducedMotion()
  const [viewport, setViewport] = useState(() => readViewport())

  /* The letterbox has to match the real crop, which is in DEVICE pixels, so it
   * follows the window rather than assuming anything about it. */
  useEffect(() => {
    if (!readout.photoActive) return
    const onResize = () => setViewport(readViewport())
    onResize()
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
    }
  }, [readout.photoActive])

  /* A brief white flash on a successful capture. It is the only feedback that a
   * file was written — the download itself is invisible on most phones — and it
   * is the feedback every camera in history has used. */
  useEffect(() => {
    return socialBus.subscribe((event) => {
      if (event.kind !== 'photo-captured') return
      if (!event.ok) return
      setFlash(true)
      window.setTimeout(() => setFlash(false), 180)
    })
  }, [])

  if (!available) return null

  if (!readout.photoActive) {
    return (
      /*
        Below `sm` the bottom-right belongs to the voice panel, which this
        overlapped, so the pill moves top-left under the controls button.
        From `sm` up it sits just above the voice panel, using the height the
        panel publishes (`--voice-clear`, already including the safe area):
        a fixed 5.4rem left it on top of the panel's mic and roster buttons.
        Capped at the viewport height so a panel taller than a landscape phone
        cannot push the pill off the top of the screen.
      */
      <div className="pointer-events-none absolute right-0 bottom-0 z-20 flex justify-end pr-[calc(0.75rem+env(safe-area-inset-right))] pb-[calc(4.6rem+env(safe-area-inset-bottom))] max-sm:top-[calc(5.4rem+env(safe-area-inset-top))] max-sm:right-auto max-sm:bottom-auto max-sm:left-0 max-sm:justify-start max-sm:pr-0 max-sm:pb-0 max-sm:pl-[calc(0.75rem+env(safe-area-inset-left))] max-sm:pointer-coarse:top-[calc(6.4rem+env(safe-area-inset-top))] sm:pr-[calc(1.5rem+env(safe-area-inset-right))] sm:pb-[calc(min(var(--voice-clear,5.4rem),100dvh-4.5rem)+0.5rem)]">
        <button
          type="button"
          onClick={() => socialBus.openPhoto()}
          aria-keyshortcuts="P"
          className="pointer-events-auto rounded-full bg-black/45 px-3 py-1.5 text-[0.68rem] font-semibold pointer-coarse:min-h-11 pointer-coarse:px-4 tracking-wide text-stone-200 ring-1 ring-white/10 backdrop-blur-sm transition hover:bg-black/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
        >
          Photo
        </button>
      </div>
    )
  }

  const ratio = aspectRatioFor(aspect)
  const crop = cropRect(viewport.width, viewport.height, ratio)
  const barLeft = crop.x
  const barRight = viewport.width - (crop.x + crop.width)
  const barTop = crop.y
  const barBottom = viewport.height - (crop.y + crop.height)

  return (
    <div className="absolute inset-0 z-40">
      {/* Letterbox. `pointer-events-none` so a drag that starts on a bar still
          reaches the canvas and turns the camera. */}
      {barTop > 0 && (
        <div className="pointer-events-none absolute inset-x-0 top-0 bg-black/92" style={{ height: barTop }} />
      )}
      {barBottom > 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/92" style={{ height: barBottom }} />
      )}
      {barLeft > 0 && (
        <div className="pointer-events-none absolute inset-y-0 left-0 bg-black/92" style={{ width: barLeft }} />
      )}
      {barRight > 0 && (
        <div className="pointer-events-none absolute inset-y-0 right-0 bg-black/92" style={{ width: barRight }} />
      )}

      {/* Thirds, inside the crop rather than inside the window — the lines are
          only useful if they are where the file's thirds are. */}
      {grid && (
        <div
          aria-hidden
          className="pointer-events-none absolute"
          style={{ left: crop.x, top: crop.y, width: crop.width, height: crop.height }}
        >
          {[1, 2].map((n) => (
            <span
              key={`v${n}`}
              className="absolute top-0 bottom-0 w-px bg-white/18"
              style={{ left: `${(n * 100) / 3}%` }}
            />
          ))}
          {[1, 2].map((n) => (
            <span
              key={`h${n}`}
              className="absolute right-0 left-0 h-px bg-white/18"
              style={{ top: `${(n * 100) / 3}%` }}
            />
          ))}
        </div>
      )}

      {/* With reduced motion the full-screen white flash (a photosensitivity
          risk, and it is conditionally rendered so the global CSS rule never
          touches it) becomes a brief amber frame around the crop instead. */}
      {flash &&
        (reduceMotion ? (
          <div aria-hidden className="pointer-events-none absolute inset-0 ring-4 ring-amber-300/80 ring-inset" />
        ) : (
          <div aria-hidden className="pointer-events-none absolute inset-0 bg-white/80" />
        ))}

      {/* Controls. One row, bottom, inside the safe area. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-1 rounded-2xl bg-black/55 p-1 ring-1 ring-white/10 backdrop-blur-sm">
          {PHOTO_ASPECTS.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={aspect === option.id}
              onClick={() => {
                socialBus.photo.aspect = option.id
                socialBus.emit({ kind: 'readout' })
              }}
              className={`rounded-xl px-2.5 py-1.5 text-[0.68rem] font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 ${
                aspect === option.id
                  ? 'bg-amber-300 text-stone-900'
                  : 'text-stone-200 hover:bg-white/10'
              }`}
            >
              {option.label}
            </button>
          ))}

          <span aria-hidden className="mx-1 h-5 w-px bg-white/15" />

          <button
            type="button"
            aria-pressed={grid}
            onClick={() => {
              socialBus.photo.grid = !grid
              socialBus.emit({ kind: 'readout' })
            }}
            className={`rounded-xl px-2.5 py-1.5 text-[0.68rem] font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 ${
              grid ? 'bg-white/15 text-stone-100' : 'text-stone-300 hover:bg-white/10'
            }`}
          >
            Grid
          </button>
          <button
            type="button"
            onClick={() => {
              socialBus.photo.resetRequested = true
            }}
            className="rounded-xl px-2.5 py-1.5 text-[0.68rem] font-semibold text-stone-300 transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
          >
            Reset
          </button>

          <span aria-hidden className="mx-1 h-5 w-px bg-white/15" />

          <button
            type="button"
            onClick={() => socialBus.requestCapture()}
            aria-keyshortcuts="Enter"
            className="rounded-xl bg-amber-300 px-4 py-1.5 text-[0.72rem] font-semibold text-stone-900 transition hover:bg-amber-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white active:scale-95"
          >
            Capture
          </button>
          <button
            type="button"
            onClick={() => socialBus.closePhoto()}
            aria-keyshortcuts="Escape P"
            className="rounded-xl px-2.5 py-1.5 text-[0.68rem] font-semibold text-stone-300 transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
          >
            Done
          </button>
        </div>
        <p className="pointer-events-none text-[0.6rem] text-stone-400">
          Drag to orbit · scroll to dolly · Enter to capture · Esc to leave
        </p>
      </div>
    </div>
  )
}

function readViewport(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 1, height: 1 }
  return {
    width: Math.max(1, window.innerWidth),
    height: Math.max(1, window.innerHeight),
  }
}
