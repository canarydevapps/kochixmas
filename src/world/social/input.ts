/**
 * Keyboard and gamepad bindings for the social layer.
 *
 * Self-contained: it attaches its own listener rather than extending
 * `src/avatar/useAvatarInput.ts`, because that file is the movement controller's
 * and is being edited tonight. The two cannot collide — movement reads WASD and
 * the arrows, this reads the number row and three letters — and keeping them
 * apart means neither has to know the other exists.
 *
 * WHY THE NUMBER ROW. An emote has to be reachable without looking, which rules
 * out a radial menu on a keyboard, and has to be the same key every time, which
 * rules out a cycling button. 1-5 in the catalogue's own order, so the on-screen
 * bar is also the key legend and nobody has to learn a mapping.
 *
 * Every binding is ignored while a text field has focus. Entering a name that
 * contains a "3" must not make the avatar dance, and that bug is the single most
 * common one in this pattern.
 */

import { EMOTES, type EmoteId } from './emotes'
import { socialBus } from './bus'

export type SocialKeyBinding = {
  /** KeyboardEvent.code, which is layout-independent — "Digit1" is the key in
   *  that physical position on AZERTY too, where `key` would be "&". */
  code: string
  action: { kind: 'emote'; emote: EmoteId } | { kind: 'photo' } | { kind: 'capture' }
  /** Shown in the help card. */
  label: string
}

export const SOCIAL_BINDINGS: readonly SocialKeyBinding[] = [
  ...EMOTES.map(
    (emote, index): SocialKeyBinding => ({
      code: `Digit${index + 1}`,
      action: { kind: 'emote', emote },
      label: emote,
    }),
  ),
  { code: 'KeyP', action: { kind: 'photo' }, label: 'photo mode' },
  { code: 'Enter', action: { kind: 'capture' }, label: 'take the photo' },
]

/** True when the event came from somewhere a keystroke means text. */
function isTyping(target: EventTarget | null): boolean {
  if (target === null || !(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

/**
 * Attaches the bindings. Returns a detach function.
 *
 * `capture` is only live while photo mode is open, so Enter keeps meaning
 * whatever it means to the rest of the page the rest of the time.
 */
export function attachSocialInput(target: Window | Document = window): () => void {
  const onKeyDown = (event: Event) => {
    const key = event as KeyboardEvent
    if (key.repeat) return
    if (key.metaKey || key.ctrlKey || key.altKey) return
    if (isTyping(key.target)) return

    for (const binding of SOCIAL_BINDINGS) {
      if (binding.code !== key.code) continue
      switch (binding.action.kind) {
        case 'emote':
          // Emoting is pointless while framing a shot and the avatar is posed
          // for the camera; the photo bar has its own emote buttons for that.
          if (socialBus.photo.active) return
          socialBus.requestEmote(binding.action.emote)
          key.preventDefault()
          return
        case 'photo':
          socialBus.togglePhoto()
          key.preventDefault()
          return
        case 'capture':
          if (!socialBus.photo.active) return
          socialBus.requestCapture()
          key.preventDefault()
          return
      }
    }

    if (key.code === 'Escape' && socialBus.photo.active) {
      socialBus.closePhoto()
      key.preventDefault()
    }
  }

  target.addEventListener('keydown', onKeyDown)
  return () => target.removeEventListener('keydown', onKeyDown)
}
