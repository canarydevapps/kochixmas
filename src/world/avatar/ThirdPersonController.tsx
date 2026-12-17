import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import type { ReactNode, Ref } from 'react'
import { Raycaster, Vector3 } from 'three'
import type { Mesh, Object3D, PerspectiveCamera } from 'three'
import AvatarRig, { AVATAR_BASE_HEIGHT, avatarScaleFor } from './AvatarRig'
import type { AvatarAppearance, AvatarRigHandle } from './AvatarRig'
import {
  JOG_SPEED,
  WALK_SPEED,
  createAnimator,
  movementStateFor,
  updateAnimator,
} from './animations'
import type { AvatarAnimState, AvatarEmote } from './animations'
import { pollGamepad, useAvatarInput } from '../../avatar/useAvatarInput'

/**
 * Third-person character controller, framed to match the GTA V reference the
 * client supplied: camera behind and a little above the shoulder, tilted down
 * ~11 degrees so you can read the ground ahead, character sitting slightly off
 * frame centre.
 *
 * The camera is never parented to the avatar — it is placed each frame from a
 * damped yaw / pitch / distance, so it trails the body the way a camera
 * operator would. (Parenting it to the head would be first person with extra
 * steps, and would inherit every animation bob.)
 *
 * Movement is a true character controller: the avatar turns toward the
 * camera-relative input direction and then walks along its OWN facing. Walking
 * sideways relative to the feet is the biggest source of visible foot skating,
 * so we simply never do it.
 */

const TAU = Math.PI * 2

/** Everything worth tuning by eye. Pass a partial via `cameraConfig`. */
export type ThirdPersonCameraConfig = {
  /** Metres behind the avatar. */
  distance: number
  minDistance: number
  maxDistance: number
  /**
   * Resting elevation of the camera above the aim point, radians. The camera's
   * own downward tilt ends up roughly the same angle.
   * With the defaults the lens sits at aimHeight + distance*sin(pitch)
   * = 1.20 + 3.9*0.199 = ~1.98 m, looking down ~11.4 degrees.
   */
  pitch: number
  pitchMin: number
  pitchMax: number
  /** Height above the avatar's feet the camera aims at, metres. Lower than the
   *  chest on purpose: it pushes the head up to about a third from the top of
   *  frame, as in the reference shot. */
  aimHeight: number
  /** Metres the framing is nudged sideways. POSITIVE puts the character to the
   *  RIGHT of frame centre (the camera trucks left), keeping the view straight
   *  ahead clear. */
  shoulderOffset: number
  /** Vertical field of view, degrees. */
  fov: number
  /** Easing rates, in "e-folds per second". Higher = tighter, less lag. */
  positionDamping: number
  targetDamping: number
  orbitDamping: number
  /** Seconds after a manual look before the camera drifts back behind. */
  autoFollowDelay: number
  autoFollowRate: number
  /** Camera collision. */
  collisionSkin: number
  collisionMinDistance: number
  /** Radians of orbit per pixel dragged. */
  dragSensitivity: number
  /** Radians per second at full right-stick deflection. */
  stickSensitivity: number
  /** Metres of dolly per wheel notch. */
  zoomStep: number
}

/** Defaults, matched to the GTA V framing reference. */
export const GTA_CAMERA: ThirdPersonCameraConfig = {
  distance: 3.9,
  minDistance: 2.2,
  maxDistance: 9,
  pitch: 0.2,
  pitchMin: -0.2,
  pitchMax: 1.0,
  aimHeight: 1.2,
  shoulderOffset: 0.45,
  fov: 55,
  positionDamping: 7,
  targetDamping: 10,
  orbitDamping: 12,
  autoFollowDelay: 1.4,
  autoFollowRate: 1.6,
  collisionSkin: 0.3,
  collisionMinDistance: 1.1,
  dragSensitivity: 0.0042,
  stickSensitivity: 2.4,
  zoomStep: 0.5,
}

/** Body feel. Separate from the camera because they are tuned against
 *  different things — these against the walk cycle, those against the eye. */
export const AVATAR_MOTION = {
  /** How fast the body swings round to face the input direction. */
  turnDamping: 11,
  /** Speed ramps, so the gait never has to jump a cadence. */
  accelDamping: 9,
  decelDamping: 14,
  /** Below this the avatar is treated as standing still. */
  movingThreshold: 0.12,
}

/** Anything with a bigger bounding sphere than this is a scenery shell (water,
 *  ground, sky dome) rather than an occluder; colliding with it jams the
 *  camera against the floor. */
const MAX_COLLIDER_RADIUS = 60
const COLLIDER_REFRESH = 1.0

export type SurfaceSpeedFn = (x: number, z: number) => number
export type GroundHeightFn = (x: number, z: number) => number

export type WalkBounds = {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

/** Mutable ref container — matches anything React's useRef produces. */
export type Vec3Ref = { current: Vector3 | null }

export type AvatarMoveReport = {
  /** Live vector, reused on every report. Copy it if you intend to keep it. */
  position: Vector3
  /** Radians. Avatar forward is (-sin h, 0, -cos h). */
  heading: number
  /** Ground speed in m/s — the same number that drives the walk cycle. */
  speed: number
  state: AvatarAnimState
  running: boolean
}

export type ThirdPersonHandle = {
  /** Live feet position. Do not mutate. */
  position: Vector3
  getHeading: () => number
  getSpeed: () => number
  /** Kick the camera. `intensity` is metres of displacement (0.05 distant
   *  firework, 0.2 overhead burst, 0.03 steady at the bass bins). */
  shake: (intensity: number, duration?: number) => void
  teleport: (x: number, y: number, z: number, heading?: number) => void
}

export type ThirdPersonControllerProps = {
  appearance?: Partial<AvatarAppearance>
  /** Feet position at spawn. Default is the Parade Ground origin. */
  spawn?: [number, number, number]
  /** Facing at spawn, radians. 0 looks north (-Z). */
  spawnHeading?: number
  walkSpeed?: number
  jogSpeed?: number
  /**
   * Speed MULTIPLIER for the surface under (x, z): 1 on paving, ~0.65 on sand.
   * A multiplier rather than an absolute speed keeps walk and jog in proportion.
   */
  surfaceSpeedAt?: SurfaceSpeedFn
  /** Terrain height at (x, z). Default: flat at the spawn's y. */
  groundHeightAt?: GroundHeightFn
  /** Keeps the player inside the playable area. */
  bounds?: WalkBounds
  /** Plays while standing still; ignored as soon as the player moves. */
  emote?: AvatarEmote | null
  /** Freeze input (menu open, player has not entered yet). Default true. */
  enabled?: boolean
  /** Overrides on top of GTA_CAMERA. */
  cameraConfig?: Partial<ThirdPersonCameraConfig>
  /** Pull the camera in when scenery blocks it. Default true. */
  cameraCollision?: boolean
  /** Restrict the collision raycast to these objects (cheaper, more
   *  predictable). Default: every reasonably sized mesh in the scene. */
  collideWith?: Object3D[]
  /** Written every frame with the avatar's feet position, for multiplayer. */
  positionRef?: Vec3Ref
  onMove?: (report: AvatarMoveReport) => void
  /** Seconds between onMove calls. 0 = every frame. Default 0.1 (10 Hz). */
  reportInterval?: number
  showAvatar?: boolean
  /** Rendered inside the avatar group — name tags, held props, lights. */
  children?: ReactNode
  ref?: Ref<ThirdPersonHandle>
}

const clamp = (value: number, min: number, max: number) =>
  value < min ? min : value > max ? max : value

/** Signed shortest way round from `from` to `to`. */
function shortestAngle(from: number, to: number): number {
  let delta = (to - from) % TAU
  if (delta > Math.PI) delta -= TAU
  if (delta < -Math.PI) delta += TAU
  return delta
}

/** Frame-rate independent easing factor — vital when mobile drops to 30 fps. */
const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt)

/* ------------------------------------------------------------------ *
 * Camera shake, as module state so fireworks and speakers can trigger
 * it without anybody threading a ref through the scene graph.
 * ------------------------------------------------------------------ */

let shakeAmplitude = 0
let shakeRemaining = 0
let shakeDuration = 0

/**
 * Kick the third-person camera. `intensity` is peak displacement in metres.
 * Calls overlap rather than queue: the strongest wins, the longest sets the
 * tail, so a barrage of fireworks reads as one sustained rumble.
 */
export function shakeCamera(intensity: number, duration = 0.45): void {
  if (intensity <= 0 || duration <= 0) return
  shakeAmplitude = Math.max(shakeAmplitude, intensity)
  shakeDuration = Math.max(shakeDuration, duration)
  shakeRemaining = Math.max(shakeRemaining, duration)
}

/**
 * Walk the scene for meshes worth raycasting against. Pruned: the avatar's own
 * subtree, invisible nodes, anything flagged `userData.noCameraCollision`, and
 * scenery shells too large to be an occluder.
 */
function collectColliders(root: Object3D, exclude: Object3D | null, out: Object3D[]): void {
  out.length = 0
  const stack: Object3D[] = [root]

  while (stack.length > 0) {
    const node = stack.pop()
    if (!node || node === exclude || !node.visible) continue
    if (node.userData['noCameraCollision'] === true) continue

    const mesh = node as Mesh
    if (mesh.isMesh && mesh.geometry) {
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere()
      const radius = mesh.geometry.boundingSphere?.radius ?? 0
      if (radius > 0 && radius <= MAX_COLLIDER_RADIUS) out.push(mesh)
    }

    for (const child of node.children) stack.push(child)
  }
}

/**
 * Top speed, reached only after sustained running. A real sprint is 5-6 m/s;
 * above that the gait solver is extrapolating stride beyond anything it was
 * fitted to, and the legs start to windmill.
 */
export const SPRINT_SPEED = 5.4

/**
 * How long you have to keep moving before each stage arrives, in seconds.
 * Holding a direction should feel like a body getting going: a step or two at
 * a walk, then lengthening into a jog, then running, then flat out. A constant
 * speed from the first frame is the thing that makes a world feel like a
 * diagram rather than a place.
 */
export const SPEED_RAMP = {
  /** Walk only, no build-up at all. Long enough that nudging a key is a walk. */
  walkUntil: 0.9,
  /** Reaches jog speed here. */
  jogAt: 2.6,
  /** Reaches sprint here. */
  sprintAt: 5.4,
  /** Shift multiplies how fast the build-up accrues; it does not skip stages. */
  runMultiplier: 2.8,
  /** Momentum bleeds off this many times faster than it builds. */
  decayRate: 2.2,
  /** Stand still longer than this and you start from a walk again. */
  resetAfter: 0.7,
} as const

/**
 * Ground speed for a given amount of sustained movement. Smoothstep between
 * stages rather than linear, so there is no detectable corner as you cross from
 * walking into jogging — you feel it lengthen, you do not see it switch.
 */
export function speedForHold(
  heldSeconds: number,
  walk: number,
  jog: number,
  sprint: number,
): number {
  if (heldSeconds <= SPEED_RAMP.walkUntil) return walk
  if (heldSeconds >= SPEED_RAMP.sprintAt) return sprint

  if (heldSeconds < SPEED_RAMP.jogAt) {
    const t =
      (heldSeconds - SPEED_RAMP.walkUntil) / (SPEED_RAMP.jogAt - SPEED_RAMP.walkUntil)
    return walk + (jog - walk) * t * t * (3 - 2 * t)
  }

  const t = (heldSeconds - SPEED_RAMP.jogAt) / (SPEED_RAMP.sprintAt - SPEED_RAMP.jogAt)
  return jog + (sprint - jog) * t * t * (3 - 2 * t)
}

export default function ThirdPersonController({
  appearance,
  spawn = [0, 0, 0],
  spawnHeading = 0,
  walkSpeed = WALK_SPEED,
  jogSpeed = JOG_SPEED,
  surfaceSpeedAt,
  groundHeightAt,
  bounds,
  emote = null,
  enabled = true,
  cameraConfig,
  cameraCollision = true,
  collideWith,
  positionRef,
  onMove,
  reportInterval = 0.1,
  showAvatar = true,
  children,
  ref,
}: ThirdPersonControllerProps) {
  const { camera, gl, scene } = useThree()
  const input = useAvatarInput()
  const rig = useRef<AvatarRigHandle>(null)

  const cfg = useMemo<ThirdPersonCameraConfig>(
    () => ({ ...GTA_CAMERA, ...cameraConfig }),
    [cameraConfig],
  )
  // The pointer and wheel listeners are bound once, against `gl`. This ref lets
  // them read live tuning values without re-binding on every render.
  const cfgRef = useRef(cfg)
  useEffect(() => {
    cfgRef.current = cfg
  }, [cfg])

  /**
   * Stride lengths in animations.ts are in rig-local metres. A 1.6 m avatar is
   * drawn at 0.94 scale, so its local stride covers less ground — feed the
   * animator world speed / scale and tall and short avatars both stay planted.
   */
  const rigScale = avatarScaleFor({ height: appearance?.height ?? AVATAR_BASE_HEIGHT })

  // Mutable simulation state. Refs, not React state: this changes 60x a second.
  // Mount-only: `spawn` places the avatar once, it is not a leash.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const position = useMemo(() => new Vector3(spawn[0], spawn[1], spawn[2]), [])
  const heading = useRef(spawnHeading)
  const speed = useRef(0)
  /** Seconds of sustained movement. Drives the walk -> jog -> run build-up. */
  const held = useRef(0)
  /** Seconds since input stopped, so a momentary pause does not reset momentum. */
  const idleFor = useRef(0)
  const yaw = useRef(spawnHeading)
  const pitch = useRef(cfg.pitch)
  const orbitYaw = useRef(spawnHeading)
  const orbitPitch = useRef(cfg.pitch)
  const distance = useRef(cfg.distance)
  const smoothDistance = useRef(cfg.distance)
  const lastLookAt = useRef(-Infinity)
  const reportTimer = useRef(0)
  const needsCameraSnap = useRef(true)

  const animator = useMemo(() => createAnimator('idle'), [])
  const colliders = useRef<Object3D[]>([])
  const colliderAge = useRef(Infinity)
  const raycaster = useMemo(() => new Raycaster(), [])

  const scratch = useMemo(
    () => ({
      desired: new Vector3(),
      target: new Vector3(),
      smoothTarget: new Vector3(),
      camPos: new Vector3(),
      offset: new Vector3(),
    }),
    [],
  )

  const report = useMemo<AvatarMoveReport>(
    () => ({ position, heading: spawnHeading, speed: 0, state: 'idle', running: false }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [position],
  )

  useImperativeHandle(
    ref,
    () => ({
      position,
      getHeading: () => heading.current,
      getSpeed: () => speed.current,
      shake: shakeCamera,
      teleport: (x: number, y: number, z: number, facing?: number) => {
        position.set(x, y, z)
        if (facing !== undefined) {
          heading.current = facing
          orbitYaw.current = facing
          yaw.current = facing
        }
        speed.current = 0
        needsCameraSnap.current = true
      },
    }),
    [position],
  )

  /* ---------------- field of view ---------------- */

  useEffect(() => {
    const perspective = camera as PerspectiveCamera
    if (!perspective.isPerspectiveCamera) return
    const previous = perspective.fov
    perspective.fov = cfg.fov
    perspective.updateProjectionMatrix()
    return () => {
      perspective.fov = previous
      perspective.updateProjectionMatrix()
    }
  }, [camera, cfg.fov])

  /* ---------------- camera orbit input ---------------- */

  useEffect(() => {
    const canvas = gl.domElement
    let activePointer: number | null = null
    let lastX = 0
    let lastY = 0

    const onPointerDown = (event: PointerEvent) => {
      // Only the first finger on the canvas orbits; the thumbstick is its own
      // DOM element, so its touches never arrive here.
      if (activePointer !== null) return
      activePointer = event.pointerId
      lastX = event.clientX
      lastY = event.clientY
      canvas.setPointerCapture(event.pointerId)
    }

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerId !== activePointer) return
      const settings = cfgRef.current
      const dx = event.clientX - lastX
      const dy = event.clientY - lastY
      lastX = event.clientX
      lastY = event.clientY

      orbitYaw.current -= dx * settings.dragSensitivity
      orbitPitch.current = clamp(
        orbitPitch.current + dy * settings.dragSensitivity,
        settings.pitchMin,
        settings.pitchMax,
      )
      lastLookAt.current = performance.now() / 1000
    }

    const endDrag = (event: PointerEvent) => {
      if (event.pointerId !== activePointer) return
      activePointer = null
      if (canvas.hasPointerCapture(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId)
      }
    }

    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const settings = cfgRef.current
      distance.current = clamp(
        distance.current + Math.sign(event.deltaY) * settings.zoomStep,
        settings.minDistance,
        settings.maxDistance,
      )
    }

    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerup', endDrag)
    canvas.addEventListener('pointercancel', endDrag)
    canvas.addEventListener('wheel', onWheel, { passive: false })

    return () => {
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', endDrag)
      canvas.removeEventListener('pointercancel', endDrag)
      canvas.removeEventListener('wheel', onWheel)
    }
  }, [gl])

  // A new resting distance should be adopted, not glided to from the old one.
  useEffect(() => {
    distance.current = clamp(cfg.distance, cfg.minDistance, cfg.maxDistance)
  }, [cfg.distance, cfg.minDistance, cfg.maxDistance])

  useFrame((state, rawDelta) => {
    // Clamp: a GC hitch or a backgrounded tab must not teleport the avatar.
    const dt = Math.min(rawDelta, 0.05)
    const time = state.clock.elapsedTime
    // useFrame re-reads its callback each render, so `cfg` here is always live.
    const settings = cfg

    pollGamepad()

    /* ---------------- orbit ---------------- */

    if (input.lookX !== 0 || input.lookY !== 0) {
      orbitYaw.current -= input.lookX * settings.stickSensitivity * dt
      orbitPitch.current = clamp(
        orbitPitch.current + input.lookY * settings.stickSensitivity * dt,
        settings.pitchMin,
        settings.pitchMax,
      )
      lastLookAt.current = time
    }

    /* ---------------- movement ---------------- */

    const forwardInput = enabled ? input.forward : 0
    const strafeInput = enabled ? input.strafe : 0

    // Input is camera-relative: the camera looks along (-sin yaw, 0, -cos yaw).
    const sinYaw = Math.sin(yaw.current)
    const cosYaw = Math.cos(yaw.current)
    let dirX = -sinYaw * forwardInput + cosYaw * strafeInput
    let dirZ = -cosYaw * forwardInput - sinYaw * strafeInput

    const inputLength = Math.hypot(dirX, dirZ)
    const inputMagnitude = Math.min(1, inputLength)
    let targetSpeed = 0

    if (inputLength > 0.001) {
      dirX /= inputLength
      dirZ /= inputLength

      const targetHeading = Math.atan2(-dirX, -dirZ)

      if (speed.current < 0.15) {
        // From a standstill, snap: sitting through a damped pivot reads as lag.
        heading.current = targetHeading
      } else {
        heading.current +=
          shortestAngle(heading.current, targetHeading) * damp(AVATAR_MOTION.turnDamping, dt)
      }

      // Momentum builds while you keep going. Shift accrues it faster, which
      // means running is something you wind up into rather than a switch.
      idleFor.current = 0
      held.current += dt * (input.running ? SPEED_RAMP.runMultiplier : 1)
      const base = speedForHold(held.current, walkSpeed, jogSpeed, SPRINT_SPEED)
      const surface = surfaceSpeedAt ? surfaceSpeedAt(position.x, position.z) : 1
      // Ease off while swinging round a hard turn, so the body does not slide
      // crabwise through the corner.
      const alignment = Math.sqrt(
        Math.max(0, Math.cos(shortestAngle(heading.current, targetHeading))),
      )
      // A hard turn costs momentum, as it does on your feet. Without this you
      // can sprint round a right angle, which reads as a vehicle, not a person.
      held.current *= 0.4 + 0.6 * alignment

      targetSpeed = base * inputMagnitude * Math.max(0, surface) * alignment
    } else {
      idleFor.current += dt
      if (idleFor.current > SPEED_RAMP.resetAfter) {
        held.current = 0
      } else {
        // A brief pause -- stepping round something -- should not cost you the
        // run-up you have earned.
        held.current = Math.max(0, held.current - dt * SPEED_RAMP.decayRate)
      }
    }

    const rate =
      targetSpeed > speed.current ? AVATAR_MOTION.accelDamping : AVATAR_MOTION.decelDamping
    speed.current += (targetSpeed - speed.current) * damp(rate, dt)
    if (speed.current < 0.02) speed.current = 0

    // Travel along the BODY's forward vector — never sideways.
    if (speed.current > 0) {
      const step = speed.current * dt
      position.x += -Math.sin(heading.current) * step
      position.z += -Math.cos(heading.current) * step

      if (bounds) {
        position.x = clamp(position.x, bounds.minX, bounds.maxX)
        position.z = clamp(position.z, bounds.minZ, bounds.maxZ)
      }
    }

    position.y = groundHeightAt ? groundHeightAt(position.x, position.z) : spawn[1]

    /* ---------------- pose ---------------- */

    const moving = speed.current > AVATAR_MOTION.movingThreshold
    const nextState: AvatarAnimState =
      moving || !emote ? movementStateFor(speed.current, input.running) : emote

    // The same `speed.current` that moved the body above sets the stride
    // cadence — converted to rig-local metres for short or tall avatars.
    const pose = updateAnimator(animator, nextState, speed.current / rigScale, dt, time)

    const rigHandle = rig.current
    if (rigHandle) {
      rigHandle.applyPose(pose)
      if (rigHandle.group) {
        rigHandle.group.position.copy(position)
        rigHandle.group.rotation.y = heading.current
      }
    }

    /* ---------------- camera ---------------- */

    // Drift back behind the avatar once the player stops steering the camera.
    if (moving && time - lastLookAt.current > settings.autoFollowDelay) {
      orbitYaw.current +=
        shortestAngle(orbitYaw.current, heading.current) * damp(settings.autoFollowRate, dt)
    }

    const orbitEase = needsCameraSnap.current ? 1 : damp(settings.orbitDamping, dt)
    yaw.current += shortestAngle(yaw.current, orbitYaw.current) * orbitEase
    pitch.current += (orbitPitch.current - pitch.current) * orbitEase

    const { desired, target, smoothTarget, camPos, offset } = scratch

    // Truck the whole framing sideways — camera AND aim point by the same
    // vector — so the character sits off-centre instead of the camera just
    // rotating to re-centre them.
    const camRight = { x: Math.cos(yaw.current), z: -Math.sin(yaw.current) }
    target.set(
      position.x - camRight.x * settings.shoulderOffset,
      position.y + settings.aimHeight,
      position.z - camRight.z * settings.shoulderOffset,
    )
    if (needsCameraSnap.current) smoothTarget.copy(target)
    else smoothTarget.lerp(target, damp(settings.targetDamping, dt))

    // Spherical offset. "Behind" uses the same yaw the body does, which is why
    // auto-follow can ease orbitYaw straight to `heading`.
    const cosPitch = Math.cos(pitch.current)
    offset.set(
      Math.sin(yaw.current) * cosPitch,
      Math.sin(pitch.current),
      Math.cos(yaw.current) * cosPitch,
    )

    let wanted = distance.current

    if (cameraCollision) {
      colliderAge.current += dt
      if (collideWith) {
        colliders.current = collideWith
      } else if (colliderAge.current >= COLLIDER_REFRESH) {
        colliderAge.current = 0
        collectColliders(scene, rigHandle?.group ?? null, colliders.current)
      }

      if (colliders.current.length > 0) {
        raycaster.set(smoothTarget, offset)
        raycaster.near = 0
        raycaster.far = wanted
        const hits = raycaster.intersectObjects(colliders.current, false)
        const first = hits[0]
        if (first) {
          wanted = Math.max(settings.collisionMinDistance, first.distance - settings.collisionSkin)
        }
      }
    }

    // Snap inward (never let a wall swallow the lens), ease back outward.
    if (wanted < smoothDistance.current) smoothDistance.current = wanted
    else smoothDistance.current += (wanted - smoothDistance.current) * damp(4, dt)

    desired.copy(offset).multiplyScalar(smoothDistance.current).add(smoothTarget)
    // Never dip below the ground the avatar is standing on.
    desired.y = Math.max(desired.y, position.y + 0.45)

    if (needsCameraSnap.current) {
      camPos.copy(desired)
      needsCameraSnap.current = false
    } else {
      camPos.copy(camera.position).lerp(desired, damp(settings.positionDamping, dt))
    }

    camera.position.copy(camPos)
    camera.lookAt(smoothTarget)

    /* ---------------- shake ---------------- */

    if (shakeRemaining > 0) {
      shakeRemaining = Math.max(0, shakeRemaining - dt)
      const fall = shakeDuration > 0 ? shakeRemaining / shakeDuration : 0
      // Quadratic fade, so the rumble dies away instead of stopping dead.
      const k = shakeAmplitude * fall * fall
      // Two incommensurate sines per axis: cheap, allocation-free, and it never
      // repeats on a beat the way a single sine would.
      camera.position.x += k * (Math.sin(time * 41.3) * 0.6 + Math.sin(time * 67.1) * 0.4)
      camera.position.y += k * (Math.sin(time * 53.7) * 0.6 + Math.sin(time * 31.9) * 0.4)
      camera.position.z += k * Math.sin(time * 47.5) * 0.5
      camera.rotateZ(k * 0.08 * Math.sin(time * 37.7))
      if (shakeRemaining === 0) shakeAmplitude = 0
    }

    /* ---------------- reporting ---------------- */

    if (positionRef) {
      if (positionRef.current) positionRef.current.copy(position)
      else positionRef.current = position.clone()
    }

    if (onMove) {
      reportTimer.current += dt
      if (reportTimer.current >= reportInterval) {
        reportTimer.current = 0
        report.heading = heading.current
        report.speed = speed.current
        report.state = nextState
        report.running = input.running
        onMove(report)
      }
    }
  })

  if (!showAvatar) return null

  return (
    <AvatarRig ref={rig} appearance={appearance}>
      {children}
    </AvatarRig>
  )
}
