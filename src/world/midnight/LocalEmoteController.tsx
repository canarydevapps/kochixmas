/**
 * The third-person controller, with the local player's emotes plugged in.
 *
 * `ThirdPersonController` has always taken an `emote` prop, and the social
 * layer has always published the local player's emote (`useLocalEmote`) — but
 * nothing connected the two, so pressing cheer drew a plume over a body that
 * stood still, and the pose that reaches other players stayed IDLE. At
 * midnight that meant nobody's avatar actually raised its arms.
 *
 * This is the connection, as a wrapper rather than a hook in Scene: Scene is
 * memoised and expensive to re-render, and only the controller needs to know
 * when an emote starts or stops. An explicit `emote` prop still wins.
 */

import type { ComponentProps } from 'react'

import ThirdPersonController from '../avatar/ThirdPersonController'
import { useLocalEmote } from '../social/localEmote'

export default function LocalEmoteController(props: ComponentProps<typeof ThirdPersonController>) {
  const local = useLocalEmote()
  return <ThirdPersonController {...props} emote={props.emote ?? local} />
}
