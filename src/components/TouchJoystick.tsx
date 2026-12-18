import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { releaseJoystick, setJoystickAxes } from '../avatar/useAvatarInput'

/**
 * Thumbstick for phones. Deliberately DOM rather than drawn into the canvas:
 * the browser gives us pointer capture, hit-testing and compositing for free,
 * and touches never have to wait on a render frame.
 *
 * It sits in a `pointer-events-none` overlay with only the pad itself
 * `pointer-events-auto`, so dragging anywhere else still orbits the camera.
 */

export type TouchJoystickProps = {
  /** Normalised stick position: x right, y FORWARD (screen-up). Both -1..1. */
  onChange?: (x: number, y: number) => void
  /** Also push the value into the shared avatar input. Default true. */
  feedInput?: boolean
  /** `true`/`false` to force, `'auto'` (default) to show only on touch screens. */
  visible?: boolean | 'auto'
  /** Pad diameter in px. Default 132. */
  size?: number
  className?: string
}

export default function TouchJoystick({
  onChange,
  feedInput = true,
  visible = 'auto',
  size = 132,
  className = '',
}: TouchJoystickProps) {
  const [coarsePointer, setCoarsePointer] = useState(false)
  const [active, setActive] = useState(false)
  const pad = useRef<HTMLDivElement>(null)
  const knob = useRef<HTMLDivElement>(null)
  const pointerId = useRef<number | null>(null)

  // A phone is a "coarse pointer". A touchscreen laptop is both, and we would
  // rather show the stick there than hide it from someone poking the screen.
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const query = window.matchMedia('(pointer: coarse)')
    const sync = () => setCoarsePointer(query.matches)
    sync()
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])

  const emit = useCallback(
    (x: number, y: number) => {
      if (feedInput) setJoystickAxes(x, y)
      onChange?.(x, y)
    },
    [feedInput, onChange],
  )

  // The knob moves by writing a transform, not by re-rendering: a thumbstick
  // fires pointermove at screen rate and React does not need to see any of it.
  const moveKnob = useCallback(
    (x: number, y: number) => {
      const node = knob.current
      if (!node) return
      const travel = size / 2 - size * 0.19
      node.style.transform = `translate3d(${x * travel}px, ${-y * travel}px, 0)`
    },
    [size],
  )

  const reset = useCallback(() => {
    pointerId.current = null
    setActive(false)
    moveKnob(0, 0)
    if (feedInput) releaseJoystick()
    onChange?.(0, 0)
  }, [feedInput, moveKnob, onChange])

  const track = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const node = pad.current
      if (!node) return
      const rect = node.getBoundingClientRect()
      const radius = rect.width / 2
      const dx = (event.clientX - (rect.left + radius)) / radius
      // Screen Y grows downward; the avatar's "forward" is up.
      const dy = -(event.clientY - (rect.top + radius)) / radius

      // Clamp to the unit disc, so diagonals are not faster than straight lines.
      const length = Math.hypot(dx, dy)
      const scale = length > 1 ? 1 / length : 1

      moveKnob(dx * scale, dy * scale)
      emit(dx * scale, dy * scale)
    },
    [emit, moveKnob],
  )

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (pointerId.current !== null) return
    pointerId.current = event.pointerId
    event.currentTarget.setPointerCapture(event.pointerId)
    setActive(true)
    track(event)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerId !== pointerId.current) return
    track(event)
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerId !== pointerId.current) return
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    reset()
  }

  // A stick still held when this unmounts would walk the avatar forever.
  useEffect(
    () => () => {
      if (feedInput) releaseJoystick()
    },
    [feedInput],
  )

  const shown = visible === 'auto' ? coarsePointer : visible
  if (!shown) return null

  return (
    <div
      /*
       * Lifted 3.25rem off the bottom rather than sitting in the corner. Two
       * reasons, both learned the hard way: the OpenStreetMap credit lives in
       * this corner and must stay readable, and a pad flush with the bottom
       * edge of a phone fights the system's own swipe-up gesture.
       *
       * It was 2.25rem (36px) until the credit grew to 32px tall on touch
       * (top edge at 40px): the two then overlapped by 4px with the link on
       * top, so pulling the stick back could open OpenStreetMap in a new tab.
       * 3.25rem leaves a 12px gap. EmoteBar's 12.5rem clearance depends on it.
       */
      className={`pointer-events-none fixed bottom-0 left-0 z-20 p-4 pb-[calc(3.25rem+env(safe-area-inset-bottom))] pl-[calc(1rem+env(safe-area-inset-left))] ${className}`}
    >
      <div
        ref={pad}
        role="application"
        aria-label="Movement joystick"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        style={{ width: size, height: size, touchAction: 'none' }}
        className={`pointer-events-auto relative grid touch-none place-items-center rounded-full border border-white/15 backdrop-blur-sm transition-colors select-none ${
          active ? 'bg-white/15' : 'bg-slate-950/35'
        }`}
      >
        {/* Faint inner ring, so the pad reads as a control and not a smudge. */}
        <div className="pointer-events-none absolute inset-3 rounded-full border border-white/10" />
        <div
          ref={knob}
          style={{ width: size * 0.38, height: size * 0.38 }}
          className={`pointer-events-none rounded-full border border-white/25 shadow-lg transition-colors ${
            active ? 'bg-white/80' : 'bg-white/45'
          }`}
        />
      </div>
    </div>
  )
}
