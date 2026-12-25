/**
 * The small "write a line" panel both activities use.
 *
 * Takes the keyboard while it is open: the input has focus, so movement, the
 * emote keys and voice all ignore keystrokes (they skip events from text
 * fields), and keydown is also stopped here so nothing bound on window sees
 * them. Escape closes; Enter submits. The shared E prompt is held while the
 * panel is open (`holdInteractions`), so E types an "e".
 *
 * Optional `examples` show as chips under the box ("or pick one"). Typing is
 * the main way and always wins: a chip fills the box only while it is empty or
 * still holds an untouched chip, never over the player's own words, and the
 * filled text can be edited before it is sent.
 */

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'

import { holdInteractions } from '../../world/interact/registry'
import { MAX_TEXT, cleanText } from '../../world/activities/protocol'

const PANEL =
  'pointer-events-auto w-[min(22rem,calc(100vw-2rem))] rounded-2xl border border-amber-200/30 bg-slate-950/80 p-3.5 text-white shadow-[0_8px_32px_-12px_rgba(0,0,0,0.9)] backdrop-blur-xl motion-safe:animate-rise'
const FIELD =
  'min-h-10 w-full min-w-0 rounded-lg border border-white/20 bg-white/8 px-3 text-sm text-white placeholder-white/40 transition focus:border-amber-300/70 focus:bg-white/12 focus:outline-none pointer-coarse:min-h-11 pointer-coarse:text-base'
const PRIMARY =
  'flex min-h-9 items-center justify-center rounded-lg bg-amber-300 px-4 text-xs font-semibold text-stone-900 transition hover:bg-amber-200 active:bg-amber-400 disabled:cursor-not-allowed disabled:bg-white/30 disabled:text-stone-900/50 pointer-coarse:min-h-11 pointer-coarse:text-sm'
const CHIP =
  'rounded-full border border-amber-200/30 bg-amber-200/8 px-2.5 py-1 text-left text-[0.72rem] leading-tight text-amber-50 transition hover:border-amber-200/70 hover:bg-amber-200/18 active:bg-amber-200/25 disabled:cursor-not-allowed disabled:opacity-35 pointer-coarse:py-1.5 pointer-coarse:text-[0.8rem]'
const GHOST =
  'flex min-h-9 items-center rounded-lg border border-white/20 px-3 text-xs text-white/75 transition hover:bg-white/10 hover:text-white pointer-coarse:min-h-11'

export type WritePanelProps = {
  title: string
  hint: string
  placeholder: string
  action: string
  /** Shown under the field, e.g. who will see it. */
  footnote: string
  /** Label over the text box, e.g. "Type your own". */
  inputLabel?: string
  /** Ready-made lines offered as chips under the box. */
  examples?: readonly string[]
  /** Something small at the right of the title row, e.g. a "Read all" link. */
  aside?: ReactNode
  onSubmit: (text: string) => void
  onClose: () => void
}

export default function WritePanel({
  title,
  hint,
  placeholder,
  action,
  footnote,
  inputLabel,
  examples,
  aside,
  onSubmit,
  onClose,
}: WritePanelProps) {
  const [text, setText] = useState('')
  /** The chip the box holds, untouched; null once the player types. */
  const [picked, setPicked] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const id = useId()

  useEffect(() => {
    const release = holdInteractions()
    input.current?.focus()
    return release
  }, [])

  const length = Array.from(text).length
  const usable = cleanText(text).length > 0
  // Typed words always win: chips only fill an empty box or swap one chip
  // for another.
  const ownWords = text.trim().length > 0 && picked === null

  const pick = (example: string) => {
    if (ownWords) return
    const value = Array.from(example).slice(0, MAX_TEXT).join('')
    setText(value)
    setPicked(value)
    const field = input.current
    if (field) {
      field.focus()
      // Caret at the end, ready to edit.
      requestAnimationFrame(() => field.setSelectionRange(value.length, value.length))
    }
  }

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
        <div className="flex items-start justify-between gap-2">
          <p id={`${id}-title`} className="text-sm font-semibold text-amber-200">
            {title}
          </p>
          {aside}
        </div>
        <p className="mt-0.5 text-[0.72rem] leading-snug text-white/70">{hint}</p>
        {inputLabel && (
          <label
            htmlFor={`${id}-input`}
            className="mt-2.5 block text-[0.68rem] font-semibold tracking-wide text-white/85 uppercase"
          >
            {inputLabel}
          </label>
        )}
        <input
          ref={input}
          id={`${id}-input`}
          className={`${FIELD} ${inputLabel ? 'mt-1' : 'mt-2.5'}`}
          value={text}
          maxLength={MAX_TEXT * 2}
          placeholder={placeholder}
          aria-label={title}
          autoComplete="off"
          enterKeyHint="done"
          onChange={(event) => {
            const value = Array.from(event.target.value).slice(0, MAX_TEXT).join('')
            setText(value)
            if (value !== picked) setPicked(null)
          }}
        />
        <div className="mt-1 flex items-center justify-between text-[0.62rem] text-white/50">
          <span>{footnote}</span>
          <span className="tabular-nums">
            {length}/{MAX_TEXT}
          </span>
        </div>
        {examples && examples.length > 0 && (
          <div className="mt-2">
            <p className="text-[0.62rem] text-white/55">
              {ownWords ? 'Your own words come first. Clear the box to pick one instead.' : 'or pick one:'}
            </p>
            <div className="mt-1 flex max-h-[7.25rem] flex-wrap gap-1.5 overflow-y-auto pr-0.5">
              {examples.map((example) => (
                <button
                  key={example}
                  type="button"
                  className={`${CHIP} ${picked === example ? 'border-amber-300 bg-amber-200/25' : ''}`}
                  disabled={ownWords}
                  aria-pressed={picked === example}
                  onClick={() => pick(example)}
                >
                  {example}
                </button>
              ))}
            </div>
          </div>
        )}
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
