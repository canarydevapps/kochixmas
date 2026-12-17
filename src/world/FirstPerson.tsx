import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import { PROMENADE_DEPTH, PROMENADE_HEIGHT, PROMENADE_LENGTH } from './layout'

const EYE_HEIGHT = 1.68

/** Veli Ground centre, where the rain tree stands. Survey metres, x east, z south. */
const VELI_GROUND: [number, number] = [294.9, 1576.8]

/**
 * Just outside the canopy's 34.6 m half-spread, so you arrive looking up at the
 * whole lit crown rather than standing inside it.
 */
const SPAWN: [number, number] = [VELI_GROUND[0], VELI_GROUND[1] + 44]
const WALK_SPEED = 5.5
const RUN_SPEED = 10
const LOOK_SENSITIVITY = 0.0026
const PITCH_LIMIT = 1.15

/** Keeps you on the walkway: out of the water, off the far end of the shore. */
const BOUNDS = {
  minX: -PROMENADE_LENGTH / 2 + 3,
  maxX: PROMENADE_LENGTH / 2 - 3,
  minZ: 1.5,
  maxZ: PROMENADE_DEPTH + 38,
}

type FirstPersonProps = {
  /** Held down from the on-screen button, for touch devices with no keyboard. */
  walking: boolean
}

/**
 * Eye-level camera rig. Drag to look (mouse or touch), WASD/arrows to walk.
 * Deliberately not PointerLockControls — pointer lock is desktop-only and
 * hijacks the cursor, and plenty of people will open this on a phone.
 */
export default function FirstPerson({ walking }: FirstPersonProps) {
  const { camera, gl } = useThree()
  const yaw = useRef(0)
  const pitch = useRef(-0.03)
  const keys = useRef<Record<string, boolean>>({})
  const dragging = useRef(false)
  const lastPointer = useRef({ x: 0, y: 0 })

  // Drop in at the railing, facing the water.
  useEffect(() => {
    camera.rotation.order = 'YXZ'
    // Spawn south of the rain tree, looking north at it. These are real survey
    // metres: the world moved onto the Fort Kochi survey, so the old (0, 6)
    // spawn now stands 1.6 km away in an empty field and shows a black screen.
    camera.position.set(SPAWN[0], PROMENADE_HEIGHT + EYE_HEIGHT, SPAWN[1])
    camera.lookAt(VELI_GROUND[0], 12, VELI_GROUND[1])
    yaw.current = 0
    pitch.current = -0.03
  }, [camera])

  useEffect(() => {
    const canvas = gl.domElement

    const onPointerDown = (event: PointerEvent) => {
      dragging.current = true
      lastPointer.current = { x: event.clientX, y: event.clientY }
      canvas.setPointerCapture(event.pointerId)
    }

    const onPointerMove = (event: PointerEvent) => {
      if (!dragging.current) return
      const dx = event.clientX - lastPointer.current.x
      const dy = event.clientY - lastPointer.current.y
      lastPointer.current = { x: event.clientX, y: event.clientY }

      yaw.current -= dx * LOOK_SENSITIVITY
      pitch.current = Math.min(
        Math.max(pitch.current - dy * LOOK_SENSITIVITY, -PITCH_LIMIT),
        PITCH_LIMIT,
      )
    }

    const endDrag = (event: PointerEvent) => {
      dragging.current = false
      if (canvas.hasPointerCapture(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId)
      }
    }

    const isTyping = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')

    const onKeyDown = (event: KeyboardEvent) => {
      if (isTyping(event.target)) return
      keys.current[event.code] = true
    }
    const onKeyUp = (event: KeyboardEvent) => {
      keys.current[event.code] = false
    }

    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerup', endDrag)
    canvas.addEventListener('pointercancel', endDrag)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)

    return () => {
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', endDrag)
      canvas.removeEventListener('pointercancel', endDrag)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      keys.current = {}
    }
  }, [gl])

  useFrame((state, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05)
    const pressed = keys.current

    const forward =
      (pressed.KeyW || pressed.ArrowUp ? 1 : 0) -
      (pressed.KeyS || pressed.ArrowDown ? 1 : 0) +
      (walking ? 1 : 0)
    const strafe =
      (pressed.KeyD || pressed.ArrowRight ? 1 : 0) -
      (pressed.KeyA || pressed.ArrowLeft ? 1 : 0)

    const speed =
      pressed.ShiftLeft || pressed.ShiftRight ? RUN_SPEED : WALK_SPEED

    if (forward !== 0 || strafe !== 0) {
      const sin = Math.sin(yaw.current)
      const cos = Math.cos(yaw.current)
      // Camera looks down its local -Z, so forward is (-sin, 0, -cos).
      const step = speed * delta
      const nextX = camera.position.x + (-sin * forward + cos * strafe) * step
      const nextZ = camera.position.z + (-cos * forward - sin * strafe) * step

      camera.position.x = Math.min(Math.max(nextX, BOUNDS.minX), BOUNDS.maxX)
      camera.position.z = Math.min(Math.max(nextZ, BOUNDS.minZ), BOUNDS.maxZ)
    }

    // A little head bob while moving, so walking feels like walking.
    const bob =
      forward !== 0 || strafe !== 0
        ? Math.sin(state.clock.elapsedTime * 9) * 0.045
        : 0
    camera.position.y = PROMENADE_HEIGHT + EYE_HEIGHT + bob

    camera.rotation.set(pitch.current, yaw.current, 0)
  })

  return null
}
