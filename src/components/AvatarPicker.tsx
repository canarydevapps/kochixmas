import { useRef } from 'react'
import type { KeyboardEvent } from 'react'
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion'
import { AVATAR_PRESETS, type AvatarPreset } from '../player/avatarPresets'
import AvatarPreview from './AvatarPreview'

/**
 * Pick one of the two bodies.
 *
 * WHY a radiogroup and not two toggle buttons: this is a single choice from a
 * fixed set, so screen readers should announce "1 of 2" and arrow keys should
 * move between them. That means one tab stop for the whole group and a roving
 * tabindex inside it — the standard radiogroup pattern, done by hand because
 * native <input type="radio"> cannot contain a canvas.
 */

type AvatarPickerProps = {
  value: string
  onChange: (avatarId: string) => void
  className?: string
}

function AvatarCard({
  preset,
  selected,
  spin,
  onSelect,
  onKeyDown,
  buttonRef,
}: {
  preset: AvatarPreset
  selected: boolean
  spin: boolean
  onSelect: () => void
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void
  buttonRef: (element: HTMLButtonElement | null) => void
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      role="radio"
      aria-checked={selected}
      // Roving tabindex: only the chosen card is in the tab order, so Tab
      // leaves the group rather than walking through every option.
      tabIndex={selected ? 0 : -1}
      title={preset.description}
      onClick={onSelect}
      onKeyDown={onKeyDown}
      className={`flex flex-col items-center gap-1 rounded-xl border p-1.5 transition ${
        selected
          ? 'border-amber-300/80 bg-white/15 shadow-[0_0_20px_-6px_rgba(252,211,77,0.7)]'
          : 'border-white/15 bg-white/5 hover:border-white/35 hover:bg-white/10'
      }`}
    >
      {/* The description carries the detail; the visible label stays short. */}
      <span className="sr-only">{preset.description}</span>
      <AvatarPreview
        preset={preset}
        // Only the chosen figure turns: it halves the GPU work of the picker
        // and doubles as a second, motion-based signal of what is selected.
        spin={spin}
        className="h-32 w-24 sm:h-36 sm:w-28"
      />
      {/*
        Selection has to survive without colour: a tick, a brighter label and a
        glowing border, not a glowing border alone.
      */}
      <span
        aria-hidden="true"
        className={`flex items-center gap-1 text-[0.62rem] tracking-wide ${
          selected ? 'font-medium text-white' : 'text-white/60'
        }`}
      >
        {selected && <span className="text-amber-300">✓</span>}
        {preset.label}
      </span>
    </button>
  )
}

export default function AvatarPicker({ value, onChange, className }: AvatarPickerProps) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  // A turntable is exactly the kind of continuous rotation that makes motion
  // sickness worse, and the tick plus the border already say which is chosen.
  const reducedMotion = usePrefersReducedMotion()

  const move = (from: number, step: number) => {
    // Wrap, as a radiogroup is expected to.
    const next = (from + step + AVATAR_PRESETS.length) % AVATAR_PRESETS.length
    const preset = AVATAR_PRESETS[next]
    if (preset === undefined) return
    onChange(preset.id)
    // Selection and focus move together in this pattern, so the roving
    // tabindex does not strand focus on a card that is no longer the tab stop.
    buttons.current[next]?.focus()
  }

  const handleKeyDown = (index: number) => (event: KeyboardEvent<HTMLButtonElement>) => {
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        event.preventDefault()
        move(index, 1)
        break
      case 'ArrowLeft':
      case 'ArrowUp':
        event.preventDefault()
        move(index, -1)
        break
      case 'Home':
        event.preventDefault()
        move(-1, 1)
        break
      case 'End':
        event.preventDefault()
        move(0, -1)
        break
      default:
        break
    }
  }

  return (
    <div
      role="radiogroup"
      aria-label="Choose how you look"
      className={`flex gap-2 ${className ?? ''}`}
    >
      {AVATAR_PRESETS.map((preset, index) => (
        <AvatarCard
          key={preset.id}
          preset={preset}
          selected={preset.id === value}
          spin={preset.id === value && !reducedMotion}
          onSelect={() => onChange(preset.id)}
          onKeyDown={handleKeyDown(index)}
          buttonRef={(element) => {
            buttons.current[index] = element
          }}
        />
      ))}
    </div>
  )
}
