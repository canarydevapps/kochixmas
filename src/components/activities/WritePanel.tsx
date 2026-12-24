/**
 * The small "write a line" panel both activities use.
 *
 * Takes the keyboard while it is open: the input has focus, so movement, the
 * emote keys and voice all ignore keystrokes (they skip events from text
 * fields), and keydown is also stopped here so nothing bound on window sees
 * them. Escape closes; Enter submits. The shared E prompt is held while the
 * panel is open (`holdInteractions`), so E types an "e".
 */

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'

import { holdInteractions } from '../../world/interact/registry'
import { MAX_TEXT, cleanText } from '../../world/activities/protocol'

const PANEL =
  'pointer-events-auto w-[min(22rem,calc(100vw-2rem))] rounded-2xl border border-amber-200/30 bg-slate-950/80 p-3.5 text-white shadow-[0_8px_32px_-12px_rgba(0,0,0,0.9)] backdrop-blur-xl motion-safe:animate-rise'
const FIELD =
  'min-h-10 w-full min-w-0 rounded-lg border border-white/20 bg-white/8 px-3 text-sm text-white placeholder-white/40 transition focus:border-amber-300/70 focus:bg-white/12 focus:outline-none pointer-coarse:min-h-11 pointer-coarse:text-base'
const PRIMARY =
  'flex min-h-9 items-center justify-center rounded-lg bg-amber-300 px-4 text-xs font-semibold text-stone-900 transition hover:bg-amber-200 active:bg-amber-400 disabled:cursor-not-allowed disabled:bg-white/30 disabled:text-stone-900/50 pointer-coarse:min-h-11 pointer-coarse:text-sm'
const GHOST =
  'flex min-h-9 items-center rounded-lg border border-white/20 px-3 text-xs text-white/75 transition hover:bg-white/10 hover:text-white pointer-coarse:min-h-11'

export type WritePanelProps = {
  title: string
  hint: string
  placeholder: string
  action: string
  /** Shown under the field, e.g. who will see it. */
  footnote: string
  onSubmit: (text: string) => void
  onClose: () => void
}

export default function WritePanel({
  title,
  hint,
  placeholder,
  action,
  footnote,
  onSubmit,
  onClose,
}: WritePanelProps) {
  const [text, setText] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const id = useId()

  useEffect(() => {
    const release = holdInteractions()
    input.current?.focus()
    return release
  }, [])

  const length = Array.from(text).length
  const usable = cleanText(text).length > 0

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!usable) return
    onSubmit(text)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    // Nothing bound on window (walking, emotes, talk, photo) sees a keystroke
    // typed here.
    event.stopPropagation()
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    }
  }

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-24 z-30 flex justify-center px-4 sm:bottom-28">
      <form
        className={PANEL}
        onSubmit={submit}
        onKeyDown={onKeyDown}
        role="dialog"
        aria-labelledby={`${id}-title`}
      >
        <p id={`${id}-title`} className="text-sm font-semibold text-amber-200">
          {title}
        </p>
        <p className="mt-0.5 text-[0.72rem] leading-snug text-white/70">{hint}</p>
        <input
          ref={input}
          className={`${FIELD} mt-2.5`}
          value={text}
          maxLength={MAX_TEXT * 2}
          placeholder={placeholder}
          aria-label={title}
          autoComplete="off"
          enterKeyHint="done"
          onChange={(event) => setText(Array.from(event.target.value).slice(0, MAX_TEXT).join(''))}
        />
        <div className="mt-1 flex items-center justify-between text-[0.62rem] text-white/50">
          <span>{footnote}</span>
          <span className="tabular-nums">
            {length}/{MAX_TEXT}
          </span>
        </div>
        <div className="mt-2.5 flex justify-end gap-2">
          <button type="button" className={GHOST} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={PRIMARY} disabled={!usable}>
            {action}
          </button>
        </div>
      </form>
    </div>
  )
}
