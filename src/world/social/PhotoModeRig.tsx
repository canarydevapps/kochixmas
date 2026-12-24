/**
 * Photo mode's camera and shutter. Mounted inside the Canvas.
 *
 * TWO HARD PROBLEMS, and both are about WHEN rather than what.
 *
 * 1. PLACING THE CAMERA. `ThirdPersonController` drives the same camera from a
 *    priority-0 `useFrame`, and react-three-fiber runs equal priorities in mount
 *    order — so whichever of us is mounted later wins, which is not a contract
 *    anyone should depend on. Claiming a higher priority is worse: a positive
 *    priority tells r3f to stop rendering by itself, and if the night grade
 *    (which claims priority 1 and performs the render) is ever unmounted, a
 *    positive priority here would leave a black screen.
 *
 *    So the camera is placed in `scene.onBeforeRender`, which three.js calls
 *    from inside `WebGLRenderer.render` after every `useFrame` has run and
 *    before anything is drawn. It is the correct hook for "the last word on
 *    where the camera is", it is independent of every other agent's frame
 *    priorities, and it cannot blank the screen. The previous handler is
 *    chained rather than replaced, so this cannot silently break another
 *    module's hook, and it is restored on unmount.
 *
 *    three.js updates the camera's world matrix BEFORE calling onBeforeRender
 *    and derives the frustum AFTER, so the matrices are refreshed here by hand.
 *
 * 2. READING THE FRAME. The canvas is not created with `preserveDrawingBuffer`,
 *    so its colour buffer is only valid inside the same task as the draw — a
 *    capture from a click handler, a promise or an effect returns a blank
 *    image, every time, on every browser.
 *
 *    The shutter therefore uses r3f's `addAfterEffect`, which runs after the
 *    ENTIRE frame loop inside the same animation frame. The obvious
 *    alternative, `useFrame` with a priority above the night grade's, was
 *    wrong for a subtle reason: ANY positive priority tells r3f to stop
 *    rendering by itself, so on a mount where the night grade is absent the
 *    shutter's own subscription would blank the canvas it was trying to
 *    photograph. `addAfterEffect` is not a frame subscriber at all, so it
 *    cannot change who renders — it just gets the last word.
 *
 * The camera itself is an ORBIT around your own avatar, not a free fly. A fly
 * camera in a multiplayer world is a tool for looking at people who did not
 * agree to be looked at; an orbit tethered to your own body is a tripod.
 */

import { addAfterEffect, useThree } from '@react-three/fiber'
import { useEffect, useRef, useState } from 'react'
import type { Camera, PerspectiveCamera, Scene, WebGLRenderer } from 'three'

import { groupShot } from '../photospots/groupShot'
import { createShotPose, solveGroupShot } from '../photospots/shot'
import { PHOTO_SPOTS } from '../photospots/sites'
import { socialBus } from './bus'
import {
  aspectRatioFor,
  captureCanvas,
  clampPhotoCamera,
  defaultPhotoCamera,
  downloadCanvas,
  photoCaption,
  photoFilename,
  solvePhotoCamera,
  type PhotoCameraState,
} from './photo'

export type PhotoModeRigProps = {
  /** The subject: the local avatar's feet. */
  getSelf: () => { x: number; z: number; heading: number }
  groundHeight?: (x: number, z: number) => number
  /** Appears in the corner of the picture. */
  brand?: string
  venue?: string
  /** Drag sensitivity, radians per CSS pixel. */
  dragSpeed?: number
}

export default function PhotoModeRig({
  getSelf,
  groundHeight,
  brand = 'canarymas',
  venue = 'Fort Kochi',
  dragSpeed = 0.0052,
}: PhotoModeRigProps) {
  const scene = useThree((state) => state.scene)
  const gl = useThree((state) => state.gl)

  /** Mirrors the bus so the shutter subscription can be mounted and unmounted
   *  with photo mode. The only React state in the module, and it changes twice
   *  per session: open and close. */
  const [open, setOpen] = useState(socialBus.photo.active)
  useEffect(() => {
    return socialBus.subscribe((event) => {
      if (event.kind === 'photo-open') setOpen(true)
      else if (event.kind === 'photo-close') setOpen(false)
    })
  }, [])

  const state = useRef<PhotoCameraState>(defaultPhotoCamera(0))
  const solved = useRef({ posX: 0, posY: 0, posZ: 0, aimX: 0, aimY: 0, aimZ: 0 })
  /** Saved so the third-person camera is handed back exactly as it was found. */
  const saved = useRef<{ fov: number } | null>(null)
  /** The group photo's camera, solved into this every frame it is in use. */
  const shot = useRef(createShotPose())

  // ---- The camera, placed as the last word before anything is drawn.
  useEffect(() => {
    const previous = scene.onBeforeRender
    /*
     * three.js calls this as
     *   scene.onBeforeRender(renderer, scene, camera, renderTarget)
     * — four arguments into Object3D's six-parameter signature, with the render
     * target landing in the `geometry` slot. Hence the loose rest parameter:
     * the three arguments this hook actually uses are typed, and the rest are
     * passed through to whatever handler was already installed, untouched.
     */
    const handler = (
      renderer: WebGLRenderer,
      renderedScene: Scene,
      camera: Camera,
      ...rest: unknown[]
    ) => {
      // Chain, never replace. Another module's hook keeps working.
      try {
        ;(previous as unknown as (...args: unknown[]) => void).call(
          scene,
          renderer,
          renderedScene,
          camera,
          ...rest,
        )
      } catch {
        /* a chained hook threw; ours must still run */
      }

      const controls = socialBus.photo
      if (!controls.active) {
        if (saved.current !== null && isPerspective(camera)) {
          camera.fov = saved.current.fov
          camera.updateProjectionMatrix()
          saved.current = null
        }
        return
      }
      if (!isPerspective(camera)) return

      /*
       * A group photo (world/photospots) borrows photo mode for its hidden HUD
       * and this shutter, but not the orbit: the camera stands where the spot
       * says, in front of the frame stand, looking back at the group. Any drag
       * or wheel input in the meantime is swallowed rather than saved up for
       * the orbit to replay afterwards.
       */
      const groupSpot = groupShot.spot >= 0 ? PHOTO_SPOTS[groupShot.spot] : undefined
      if (groupSpot !== undefined) {
        if (saved.current === null) saved.current = { fov: camera.fov }
        socialBus.consumeNudges()
        const pose = solveGroupShot(
          groupSpot,
          camera.aspect,
          groundHeight?.(groupSpot.x, groupSpot.z) ?? 0,
          shot.current,
        )
        camera.position.set(pose.posX, pose.posY, pose.posZ)
        camera.up.set(0, 1, 0)
        camera.lookAt(pose.aimX, pose.aimY, pose.aimZ)
        if (camera.fov !== pose.fov) {
          camera.fov = pose.fov
          camera.updateProjectionMatrix()
        }
        camera.updateMatrixWorld(true)
        return
      }

      const self = getSelf()
      if (controls.resetRequested) {
        state.current = defaultPhotoCamera(self.heading)
        controls.resetRequested = false
      }
      if (saved.current === null) saved.current = { fov: camera.fov }

      // Apply whatever the interface asked for since the last frame.
      const next = state.current
      next.yaw += controls.nudgeYaw
      next.pitch += controls.nudgePitch
      next.distance += controls.nudgeDistance
      next.targetHeight += controls.nudgeHeight
      next.fov += controls.nudgeFov
      next.roll += controls.nudgeRoll
      socialBus.consumeNudges()
      state.current = clampPhotoCamera(next)

      const ground = groundHeight?.(self.x, self.z) ?? 0
      solvePhotoCamera(state.current, self.x, ground, self.z, solved.current)
      const s = solved.current

      camera.position.set(s.posX, s.posY, s.posZ)
      camera.up.set(Math.sin(state.current.roll), Math.cos(state.current.roll), 0)
      camera.lookAt(s.aimX, s.aimY, s.aimZ)
      if (camera.fov !== state.current.fov) {
        camera.fov = state.current.fov
        camera.updateProjectionMatrix()
      }
      // three.js already refreshed the world matrix for this frame BEFORE
      // calling us, and derives the view frustum AFTER, so both have to be
      // brought up to date here or the frame is drawn from the old pose with
      // the new one's culling.
      camera.updateMatrixWorld(true)
    }

    scene.onBeforeRender = handler as unknown as Scene['onBeforeRender']
    return () => {
      scene.onBeforeRender = previous
      // Give the field of view back on the way out, whatever happened.
      saved.current = null
    }
  }, [scene, getSelf, groundHeight])

  // ---- Pointer control on the canvas itself, while photo mode is open.
  useEffect(() => {
    if (!open) return
    const element = gl.domElement
    let dragging = false
    let pointerId = -1
    let lastX = 0
    let lastY = 0

    const onPointerDown = (event: PointerEvent) => {
      if (!event.isPrimary) return
      dragging = true
      pointerId = event.pointerId
      lastX = event.clientX
      lastY = event.clientY
      element.setPointerCapture(event.pointerId)
    }
    const onPointerMove = (event: PointerEvent) => {
      if (!dragging || event.pointerId !== pointerId) return
      const dx = event.clientX - lastX
      const dy = event.clientY - lastY
      lastX = event.clientX
      lastY = event.clientY
      // Dragging right turns the camera LEFT around the subject, which is what
      // "grab the world and pull it" feels like and is the convention every
      // orbit control in existence uses.
      socialBus.nudgeCamera({ nudgeYaw: dx * dragSpeed, nudgePitch: -dy * dragSpeed })
    }
    const endDrag = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return
      dragging = false
      pointerId = -1
      if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId)
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      // Proportional to the current distance, so one notch is the same
      // perceived step at 1 m and at 30 m.
      socialBus.nudgeCamera({ nudgeDistance: Math.sign(event.deltaY) * Math.max(0.12, state.current.distance * 0.12) })
    }

    element.addEventListener('pointerdown', onPointerDown)
    element.addEventListener('pointermove', onPointerMove)
    element.addEventListener('pointerup', endDrag)
    element.addEventListener('pointercancel', endDrag)
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      element.removeEventListener('pointerdown', onPointerDown)
      element.removeEventListener('pointermove', onPointerMove)
      element.removeEventListener('pointerup', endDrag)
      element.removeEventListener('pointercancel', endDrag)
      element.removeEventListener('wheel', onWheel)
    }
  }, [open, gl, dragSpeed])

  return open ? <Shutter brand={brand} venue={venue} /> : null
}

/**
 * The shutter. Registered only while photo mode is open, so it costs nothing
 * the rest of the evening.
 *
 * `addAfterEffect` runs after every frame subscriber AND after r3f's own
 * render, still inside that animation frame — which is the only moment a canvas
 * without `preserveDrawingBuffer` holds readable pixels. See the note at the
 * top of this file for why this is not a `useFrame` with a high priority.
 */
function Shutter({ brand, venue }: { brand: string; venue: string }) {
  const gl = useThree((graph) => graph.gl)

  useEffect(() => {
    return addAfterEffect(() => {
      const controls = socialBus.photo

      // A group photo: fire once, when the camera has held the group for a
      // moment, and hand the picture over instead of downloading it — the
      // preview offers Save and Share. Enter in the meantime is ignored.
      if (groupShot.spot >= 0) {
        controls.captureRequested = false
        if (groupShot.fired || performance.now() < groupShot.captureAt) return
        groupShot.fired = true
        const picture = captureCanvas(gl.domElement, {
          ratio: 0,
          caption: groupShot.caption,
          brand: groupShot.brand,
          maxEdge: groupShot.maxEdge,
        })
        socialBus.emit({ kind: 'photo-captured', ok: picture !== null })
        groupShot.onCaptured?.(picture)
        return
      }

      if (!controls.captureRequested) return
      controls.captureRequested = false

      const now = new Date()
      const picture = captureCanvas(gl.domElement, {
        ratio: aspectRatioFor(controls.aspect),
        caption: photoCaption(now, venue),
        brand,
      })
      if (picture === null) {
        socialBus.emit({ kind: 'photo-captured', ok: false })
        return
      }
      downloadCanvas(picture, photoFilename(now, brand))
      socialBus.emit({ kind: 'photo-captured', ok: true })
    })
  }, [gl, brand, venue])

  return null
}

/**
 * The camera three.js hands the hook may be orthographic — nothing in the app
 * mounts one today, but the night grade's bloom chain is free to render with
 * whatever camera it likes. Photo mode's controls are all perspective ones
 * (field of view, dolly), so it steps aside rather than mangling the projection
 * of a camera it does not understand.
 */
function isPerspective(camera: Camera): camera is PerspectiveCamera {
  return (camera as PerspectiveCamera).isPerspectiveCamera === true
}
