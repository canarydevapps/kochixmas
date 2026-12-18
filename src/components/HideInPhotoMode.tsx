import type { ReactNode } from 'react'
import { useSocialReadout } from '../world/social'

/**
 * Removes its children while photo mode is open.
 *
 * Photo mode promises a clean frame, but only the social UI read
 * `photoActive`: the clock, the name and sound stack and the voice panel all
 * stayed inside the crop. Wrapping them here keeps the poll's re-renders
 * local to these few nodes instead of the whole App.
 *
 * Deliberately NOT wrapped: the OpenStreetMap credit (the ODbL requires it
 * wherever the map is shown) and the touch thumbstick (you may need to step
 * while framing a shot).
 */
export default function HideInPhotoMode({ children }: { children: ReactNode }) {
  const { photoActive } = useSocialReadout()
  return photoActive ? null : <>{children}</>
}
