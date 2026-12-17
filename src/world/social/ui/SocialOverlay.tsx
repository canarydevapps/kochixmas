/**
 * Every DOM control the social layer needs, in one mountable element.
 *
 * The point of bundling them is the integration cost: App.tsx owns the overlay
 * and is being edited by someone else tonight, so the ask has to be ONE line
 * placed anywhere inside the root element, not four imports and four wrappers
 * threaded between existing panels. Each piece positions itself absolutely, so
 * nothing here depends on where it is mounted in the tree.
 *
 * It also attaches the keyboard bindings, so the keys and the buttons arrive
 * and leave together and neither can exist without the other.
 *
 * Z-ORDER, against the layers App.tsx already documents (canvas, Hud z-10,
 * panels z-20, map credit z-30, mic dialog z-50):
 *   emote bar, midnight prompt, photo button   z-20, alongside the other panels
 *   photo mode overlay                         z-40, over everything but the
 *                                              mic dialog — a consent dialog
 *                                              outranks a viewfinder.
 */

import { useEffect } from 'react'

import { attachSocialInput } from '../input'
import EmoteBar from './EmoteBar'
import MidnightPrompt from './MidnightPrompt'
import PhotoModeOverlay from './PhotoModeOverlay'
import { useSocialReadout } from './useSocialReadout'

export type SocialOverlayProps = {
  /** True once the player is walking the world. Everything here is hidden in
   *  the lobby: there is nobody to wave at and no avatar to photograph. */
  inWorld: boolean
  /** Turn the keyboard bindings off (a custom input scheme, or a test). */
  keyboard?: boolean
}

export default function SocialOverlay({ inWorld, keyboard = true }: SocialOverlayProps) {
  const readout = useSocialReadout()

  useEffect(() => {
    if (!inWorld || !keyboard) return
    return attachSocialInput()
  }, [inWorld, keyboard])

  return (
    <>
      <EmoteBar visible={inWorld} />
      <MidnightPrompt visible={inWorld} />
      <PhotoModeOverlay available={inWorld} />
      {/*
        A live region with nothing visible in it. The roar, the count and the
        lantern release are all conveyed by light and motion, which is no use to
        a player who cannot see them — and this is a shared moment, which is
        exactly the kind of thing it is worst to be left out of. One sentence,
        only at the moments that matter.
      */}
      <p className="sr-only" aria-live="polite">
        {announcement(readout.phase, readout.joined, readout.lanterns)}
      </p>
    </>
  )
}

function announcement(phase: string, joined: number, lanterns: number): string {
  if (phase === 'strike') return 'Midnight. Lanterns released.'
  if (phase === 'release' && lanterns > 0) {
    return `${lanterns} lanterns rising.`
  }
  if (phase === 'gathering' && joined > 0) {
    return `${joined} counting in to midnight.`
  }
  return ''
}
