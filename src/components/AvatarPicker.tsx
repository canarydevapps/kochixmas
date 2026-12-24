import { useRef } from 'react'
import type { KeyboardEvent } from 'react'
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion'
import {
  AVATAR_PRESETS,
  avatarPresetOrDefault,
  type AvatarPreset,
} from '../player/avatarPresets'
import AvatarPreview, { PersonPortrait } from './AvatarPreview'

/**
 * Pick who you are.
 *
 * Every choice is a real person — the figure you will walk around as and the
 * one everyone else in the room will see. So the picker shows people, not
 * controls: a face for each of them, and the chosen one standing full height
 * beside the list.
 *
 * THERE IS NO SKIN, SHIRT, BUILD OR HAIR CONTROL, on purpose. Those belonged to
 * the code-built body, and a slider that no longer changes what you look like
 * is worse than no slider. What can be chosen is exactly what is shown.
 *
 * WHY a radiogroup and not a row of toggle buttons: this is a single choice
 * from a fixed set, so screen readers should announce "3 of 13" and arrow keys
 * should move between them. That means one tab stop for the whole group and a
 * roving tabindex inside it — the standard radiogroup pattern, done by hand
 * because a native <input type="radio"> cannot be a picture.
 *
 * COST: one WebGL canvas (the standing figure), whatever the number of people.
 * The faces are still images drawn once; see AvatarPreview.tsx.
 */

type AvatarPickerProps = {
  value: string
  onChange: (avatarId: string) => void
  className?: string
}

/** How the faces are grouped. Order within a group is `AVATAR_PRESETS` order,
 *  and so is the arrow-key order across the whole picker. */
const GROUPS: readonly { label: string; has: (preset: AvatarPreset) => boolean }[] = [
  { label: 'Men', has: (preset) => !preset.child && preset.sex === 'm' },
  { label: 'Women', has: (preset) => !preset.child && preset.sex === 'f' },
  { label: 'Children', has: (preset) => preset.child },
]

function Face({
  preset,
  selected,
  onSelect,
  onKeyDown,
  buttonRef,
}: {
  preset: AvatarPreset
  selected: boolean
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
      aria-label={preset.label}
      // Roving tabindex: only the chosen face is in the tab order, so Tab
      // leaves the group rather than walking through every option.
      tabIndex={selected ? 0 : -1}
      title={preset.description}
      onClick={onSelect}
      onKeyDown={onKeyDown}
      className={`relative rounded-full transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-200 ${
        selected
          ? 'shadow-[0_0_16px_-4px_rgba(252,211,77,0.9)] ring-2 ring-amber-300'
          : 'opacity-75 ring-1 ring-white/15 hover:opacity-100 hover:ring-white/50'
      }`}
    >
      <PersonPortrait
        preset={preset}
        // 36px with a mouse; 44px under a thumb.
        className="h-9 w-9 border-0 pointer-coarse:h-11 pointer-coarse:w-11"
      />
      {/*
        Selection has to survive without colour: a tick on the face, the ring,
        and the person standing in the preview above — not the ring alone.
      */}
      {selected && (
        <span
          aria-hidden="true"
          className="absolute -right-0.5 -bottom-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-amber-300 text-[0.55rem] leading-none font-bold text-slate-900"
        >
          ✓
        </span>
      )}
    </button>
  )
}

export default function AvatarPicker({ value, onChange, className }: AvatarPickerProps) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  // A figure swinging from side to side is exactly the kind of continuous
  // motion that makes motion sickness worse; parked, it is just as recognisable.
  const reducedMotion = usePrefersReducedMotion()
  // Never undefined: a stale id resolves to somebody, as it does everywhere.
  const chosen = avatarPresetOrDefault(value)

  const move = (from: number, step: number) => {
    // Wrap, as a radiogroup is expected to.
    const next = (from + step + AVATAR_PRESETS.length) % AVATAR_PRESETS.length
    const preset = AVATAR_PRESETS[next]
    if (preset === undefined) return
    onChange(preset.id)
    // Selection and focus move together in this pattern, so the roving
    // tabindex does not strand focus on a face that is no longer the tab stop.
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
    <div className={`flex gap-3 ${className ?? ''}`}>
      {/* Who you will be, standing. The one canvas in this panel. */}
      <div className="flex shrink-0 flex-col items-center">
        <AvatarPreview
          preset={chosen}
          spin={!reducedMotion}
          className="h-40 w-[5.5rem] overflow-hidden rounded-xl border border-white/10 bg-gradient-to-b from-white/10 to-white/[0.03]"
        />
        <span aria-hidden="true" className="mt-1 text-[0.62rem] font-medium tracking-wide text-white">
          {chosen.label}
        </span>
      </div>

      <div
        role="radiogroup"
        aria-label="Choose who you are"
        className="flex min-w-0 flex-1 flex-col gap-1.5"
      >
        {GROUPS.map((group) => (
          <div key={group.label}>
            <p
              aria-hidden="true"
              className="mb-1 text-[0.55rem] tracking-[0.18em] text-white/45 uppercase"
            >
              {group.label}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {AVATAR_PRESETS.map((preset, index) =>
                group.has(preset) ? (
                  <Face
                    key={preset.id}
                    preset={preset}
                    selected={preset.id === chosen.id}
                    onSelect={() => onChange(preset.id)}
                    onKeyDown={handleKeyDown(index)}
                    buttonRef={(element) => {
                      buttons.current[index] = element
                    }}
                  />
                ) : null,
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
