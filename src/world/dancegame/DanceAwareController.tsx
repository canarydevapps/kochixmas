/**
 * The player controller, paused while the dance game panel is open.
 *
 * Wraps `midnight/LocalEmoteController` (which already plugs the local emote
 * into `ThirdPersonController`, so the dance emote the game triggers moves the
 * body) and adds `enabled={false}` while the game is open: the controller's own
 * documented way to freeze walking. A wrapper rather than a hook in `Scene`,
 * because a whole-scene re-render costs ~140 ms on an integrated GPU; here only
 * the controller re-renders, and only when the panel opens or closes.
 */

import type { ComponentProps } from 'react'

import LocalEmoteController from '../midnight/LocalEmoteController'
import { useDanceGameOpen } from './controller'

type Props = ComponentProps<typeof LocalEmoteController>

export default function DanceAwareController(props: Props) {
  const gameOpen = useDanceGameOpen()
  return <LocalEmoteController {...props} enabled={(props.enabled ?? true) && !gameOpen} />
}
