/**
 * The two hooks useRoom needs for group photos, and nothing else:
 *
 *   if (isGroupPhotoFrame(data)) { receiveGroupPhotoFrame(data); return }
 *   useEffect(() => bindGroupPhotoSocket(() => socketRef.current), [])
 */

import { groupPhoto } from './session'
import { PHOTO_SPOT_COUNT } from './sites'
import { encodeGroupPhoto, isGroupPhotoFrame, parseGroupPhotoFrame } from './wire'

export { isGroupPhotoFrame }

export function receiveGroupPhotoFrame(data: string): void {
  const message = parseGroupPhotoFrame(data, PHOTO_SPOT_COUNT)
  if (message !== null) groupPhoto.receiveRemote(message.spot, message.startedAt)
}

/** Lets the session send on whatever socket is live. Returns the unbind. */
export function bindGroupPhotoSocket(socket: () => WebSocket | null): () => void {
  return groupPhoto.bindSender((spot) => {
    const live = socket()
    if (live === null || live.readyState !== WebSocket.OPEN) return false
    try {
      live.send(encodeGroupPhoto(spot))
      return true
    } catch {
      return false
    }
  })
}
