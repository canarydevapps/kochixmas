/**
 * The passport book's keyboard: B opens and closes it, Escape closes it, and
 * while it is open NOTHING else on the keyboard reaches the game -- no walking,
 * no emotes, no photo mode, no "press E".
 *
 * WHY B AND NOT P. P is photo mode (`social/input.ts`), and both would fire on
 * one key press. B is for "book", and nothing else binds it.
 *
 * HOW THE GAME IS KEPT OUT. Every other listener (movement in
 * `avatar/useAvatarInput`, emotes and photo in `social/input`, E in
 * `interact/InteractPrompt`) listens on `window` in the bubble phase. This
 * listens on `window` in the CAPTURE phase, which runs before all of them, and
 * stops the event there. `stopImmediatePropagation` rather than
 * `stopPropagation` so it also beats a bubble listener on the same node when
 * an event is dispatched at `window` itself. It does NOT preventDefault, so
 * Tab, Enter and Space still work on the book's own buttons. Key UPs are let
 * through, so a key held when the book opened is released normally.
 */

export const BOOK_KEY_CODE = 'KeyB'

export type BookKeyEvent = {
  code: string
  repeat?: boolean
  metaKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  target?: EventTarget | null
}

export type BookKeyAction = 'toggle' | 'close' | 'swallow' | 'pass'

/** True when the event came from somewhere a keystroke means text. */
export function isTypingTarget(target: EventTarget | null | undefined): boolean {
  if (!target || typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) {
    return false
  }
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

/** What a keydown should do, given whether the book is open. Pure. */
export function bookKeyAction(event: BookKeyEvent, open: boolean): BookKeyAction {
  const modified = Boolean(event.metaKey || event.ctrlKey || event.altKey)
  if (open) {
    if (modified) return 'pass'
    if (event.code === 'Escape') return 'close'
    if (event.code === BOOK_KEY_CODE) return event.repeat ? 'swallow' : 'toggle'
    // Tab moves focus between the book's buttons; let the browser have it.
    if (event.code === 'Tab') return 'pass'
    return 'swallow'
  }
  if (modified || event.repeat) return 'pass'
  if (isTypingTarget(event.target)) return 'pass'
  return event.code === BOOK_KEY_CODE ? 'toggle' : 'pass'
}

export type BookKeyControl = {
  isOpen(): boolean
  toggle(): void
  close(): void
}

/** Attach the capture-phase listener. Returns the detach. */
export function attachBookKeys(target: EventTarget, control: BookKeyControl): () => void {
  const onKeyDown = (raw: Event) => {
    const event = raw as Event & BookKeyEvent
    const action = bookKeyAction(event, control.isOpen())
    switch (action) {
      case 'pass':
        return
      case 'toggle':
        event.stopImmediatePropagation()
        event.preventDefault()
        control.toggle()
        return
      case 'close':
        event.stopImmediatePropagation()
        event.preventDefault()
        control.close()
        return
      case 'swallow':
        event.stopImmediatePropagation()
        return
    }
  }
  target.addEventListener('keydown', onKeyDown, { capture: true })
  return () => target.removeEventListener('keydown', onKeyDown, { capture: true })
}
