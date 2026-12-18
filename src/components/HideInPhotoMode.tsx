import type { ReactNode } from 'react'
import { usePhotoActive } from '../hooks/usePhotoActive'

/**
 * Removes its children while photo mode is open.
 *
 * Photo mode promises a clean frame, but only the social UI read
 * `photoActive`: the clock, the name and sound stack and the voice panel all
 * stayed inside the crop. It reads only the photo-mode bit (usePhotoActive),
 * so the wrapped chrome does not re-render on every social readout change.
 *
 * Deliberately NOT wrapped: the OpenStreetMap credit (the ODbL requires it
 * wherever the map is shown) and the touch thumbstick (you may need to step
 * while framing a shot).
 */
export default function HideInPhotoMode({ children }: { children: ReactNode }) {
  const photoActive = usePhotoActive()
  return photoActive ? null : <>{children}</>
}
