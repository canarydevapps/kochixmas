/**
 * Group photo spots.
 *
 *   <PhotoSpots night={night} />          inside the Canvas, no transform: the
 *                                         frame stands and floor markers.
 *   <GroupPhotoOverlay inWorld />         outside it (src/components/photospots):
 *                                         the prompts, the countdown, the preview.
 *
 * The camera and the shutter are photo mode's own (social/PhotoModeRig), told
 * what to do through `groupShot`. The countdown travels as the 'ph' message
 * (see wire.ts and server/photospots.mjs); the picture never leaves the device.
 */

export { default as PhotoSpots, type PhotoSpotsProps } from './PhotoSpots'
export {
  PHOTO_SPOTS,
  PHOTO_SPOT_COUNT,
  photoSpotSolids,
  spotIndexAt,
  type PhotoSpot,
  type PhotoSpotId,
  type PhotoSpotSolid,
} from './sites'
export { groupPhoto, type GroupPhotoView } from './session'
