import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import type { ReactNode, Ref } from 'react'
import { Raycaster, Vector3 } from 'three'
import type { InstancedMesh, Intersection, Mesh, Object3D, PerspectiveCamera } from 'three'
import AvatarRig, { AVATAR_BASE_HEIGHT, avatarScaleFor } from './AvatarRig'
import { SPEED_RAMP, SPRINT_SPEED, speedForHold, stepSpeed } from './speed'
import type { AvatarAppearance, AvatarRigHandle } from './AvatarRig'
import {
  JOG_SPEED,
  WALK_SPEED,
  createAnimator,
  movementStateFor,
  updateAnimator,
} from './animations'
import type { AvatarAnimState, AvatarEmote } from './animations'
import { applyFootIK, createFootIKState } from './body/footIK'
import type { FootIKContext, SurfaceProbe } from './body/footIK'
import { pollGamepad, useAvatarInput } from '../../avatar/useAvatarInput'
import {
  FOLLOW_CAMERA,
  createFollowCamera,
  orbitFollowCamera,
  updateFollowCamera,
} from './camera/followCamera'
import type { FollowCameraConfig, FollowCameraInput } from './camera/followCamera'
import { buildVeliCameraObstacles } from './camera/festivalObstacles'
import {
  EMPTY_OBSTACLES,
  createObstacleIndex,
  mergeObstacles,
  offsetObstacles,
} from './camera/obstacles'
import type { ObstacleSet } from './camera/obstacles'
import { buildWorldCameraObstacles } from './camera/worldObstacles'
import {
  bridgeHeightAt,
  buildFestivalSolids,
  createGroundSample,
  createPlayerMove,
  jettyHeightAt,
  PLAYER_RADIUS,
  type PlayerNav,
} from '../navigation'
import { TREE as PARK_TREE } from '../veli/park/site'
import { TREE as SITE_TREE } from '../marine/composition'
import {
  clamp,
  createSpring,
  shortestAngle,
  snapSpring,
  stepAngleSpring,
} from './camera/spring'

/**
 * Third-person character controller, framed to match the GTA V reference the
 * client supplied: camera behind and a little above the shoulder, tilted down
 * ~11 degrees so you can read the ground ahead, character sitting slightly off
 * frame centre.
 *
 * The camera itself lives in `./camera/followCamera` — a pure numeric rig with
 * no three.js and no React, so it can be driven for a hundred thousand frames
 * in a bare Node process and have its framerate independence, its lack of
 * overshoot and its collision actually MEASURED rather than eyeballed. This
 * file is the part that cannot be: input binding, the character simulation, and
 * copying the rig's output onto the real camera.
 *
 * Movement is a true character controller: the avatar turns toward the
 * camera-relative input direction and then walks along its OWN facing. Walking
 * sideways relative to the feet is the biggest source of visible foot skating,
 * so we simply never do it.
 */

/**
 * The camera rig, plus the input sensitivities that are properties of the mouse
 * and the pad rather than of the camera. Pass a partial via `cameraConfig`.
 */
export type ThirdPersonCameraConfig = FollowCameraConfig & {
  /** Radians of orbit per pixel dragged. */
  dragSensitivity: number
  /** Radians per second at full right-stick deflection. */
  stickSensitivity: number
  /** Metres of dolly per wheel notch. */
  zoomStep: number
}

/** Defaults, matched to the GTA V framing reference. */
export const GTA_CAMERA: ThirdPersonCameraConfig = {
  ...FOLLOW_CAMERA,
  dragSensitivity: 0.0042,
  stickSensitivity: 2.4,
  zoomStep: 0.5,
}

/** Body feel. Separate from the camera because they are tuned against
 *  different things — these against the walk cycle, those against the eye. */
export const AVATAR_MOTION = {
  /**
   * Seconds for the body to come round to a new heading, standing still and at
   * a sprint. A spring, not a snap: the old controller teleported the heading
   * whenever speed was under 0.15 m/s, which meant every departure from a
   * standstill began with a one-frame pop of the whole avatar.
   */
  turnSmoothing: 0.085,
  sprintTurnSmoothing: 0.2,
  /** Hard cap on turn rate, radians/second. About one turn per second. */
  maxTurnRate: 7.5,
  /* Acceleration and braking are NOT here. They are `BODY_ACCEL` in ./speed,
   * as real m/s^2 with a rate limit, so that the stopping distance is a number
   * a test can assert instead of a damping constant nobody can read. */
  /** Below this the avatar is treated as standing still. */
  movingThreshold: 0.12,
}

/** Anything with a bigger bounding sphere than this is a scenery shell (water,
 *  ground, sky dome) rather than an occluder; colliding with it jams the
 *  camera against the floor. */
const MAX_COLLIDER_RADIUS = 60
const COLLIDER_REFRESH = 1.0

/**
 * How far around the player the analytic obstacle set is kept live, and how
 * often that window is rebuilt. The boom is only a few metres long, so there is
 * no point distance-testing the DJ rig while you are in the park — but rebuild
 * it often enough that nothing can be walked up to between refreshes. At the
 * 5.4 m/s sprint, 0.25 s covers 1.35 m, well inside the 14 m window.
 */
const OBSTACLE_WINDOW = 14
const OBSTACLE_REFRESH = 0.25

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
  /**
   * The solid world. When supplied it REPLACES groundHeightAt, bounds and the
   * ad-hoc clamping below: it owns substepping, sliding, water, the bridge
   * deck and the no-penetration guarantee, in about 1 microsecond a frame.
   */
  nav?: PlayerNav
  /** Plays while standing still; ignored as soon as the player moves. */
  emote?: AvatarEmote | null
  /** Freeze input (menu open, player has not entered yet). Default true. */
  enabled?: boolean
  /** Overrides on top of GTA_CAMERA. */
  cameraConfig?: Partial<ThirdPersonCameraConfig>
  /**
   * Analytic camera collision — the tree trunk, the fort, the canopy roofs, the
   * DJ rig. Default true. Pass `false` to disable, or an `ObstacleSet` to
   * replace the festival table with your own (useful if the Veli cluster is
   * carried onto the site by a different transform than the one derived here).
   */
  cameraObstacles?: boolean | ObstacleSet
  /**
   * Also raycast real scene meshes, to catch scenery the analytic table does
   * not know about (stalls, the stage, the Pappanji). Default true.
   */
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
    /*
     * Instanced meshes are skipped. Their geometry's bounding sphere is ONE
     * instance, so 13,000 tree bulbs, grass and the crowd all passed the size
     * test above, and the ray then tested every instance every frame: 8.5 ms
     * of a 47 ms frame on an Intel UHD laptop, against 0.05 ms without them.
     * Bulbs, blades and people should not shove the lens anyway; the solid
     * festival structures are handled by the analytic obstacle index.
     * An instanced mesh that really is solid can opt in with
     * `userData.cameraCollision = true`.
     */
    const instanced = (node as InstancedMesh).isInstancedMesh === true
    if (instanced && node.userData['cameraCollision'] !== true) {
      for (const child of node.children) stack.push(child)
      continue
    }
    if (mesh.isMesh && mesh.geometry) {
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere()
      const radius = mesh.geometry.boundingSphere?.radius ?? 0
      if (radius > 0 && radius <= MAX_COLLIDER_RADIUS) out.push(mesh)
    }

    for (const child of node.children) stack.push(child)
  }
}

/*
 * SPRINT_SPEED, SPEED_RAMP and speedForHold now live in `./speed`, a pure
 * module, because this file cannot be imported in Node -- it pulls in
 * react-three-fiber -- and that made the movement curve untestable. There
 * were also THREE separate `SPRINT_SPEED = 5.4` literals in the tree (here,
 * body/gait.ts and audio/footsteps.ts); gait.ts owns it now and the others
 * import it. Re-exported so existing importers are unaffected.
 */
export { SPEED_RAMP, SPRINT_SPEED, speedForHold } from './speed'
// Re-exporting does not bind these locally; this file uses all three itself.

/**
 * The Veli cluster (tree, park, DJ rig) is authored in the Fort Kochi survey
 * frame and carried onto the composed Marine Drive site by ONE group offset in
 * the scene. The camera walks in composed-site metres, so the obstacle table
 * has to be carried by the same offset — derived from the two modules' own
 * idea of where the rain tree stands rather than copied, so it cannot drift.
 */
/**
 * The surface a piece of scenery is PLANTED on, for the camera's obstacle
 * table. The bridge's parapets stand on its deck and the jetty's railings on
 * its pier, and both decks are free to move vertically whenever the composition
 * changes — the bridge has already been at 2.4 m and is flush today — so the
 * band each railing occupies is asked of the same two functions the player's
 * feet are, rather than written down.
 */
const groundSurfaceAt = (x: number, z: number): number =>
  bridgeHeightAt(x, z) ?? jettyHeightAt(x, z) ?? 0

export const VELI_SITE_OFFSET: readonly [number, number] = [
  SITE_TREE[0] - PARK_TREE.x,
  SITE_TREE[1] - PARK_TREE.z,
]

export default function ThirdPersonController({
  appearance,
  spawn = [0, 0, 0],
  spawnHeading = 0,
  walkSpeed = WALK_SPEED,
  jogSpeed = JOG_SPEED,
  surfaceSpeedAt,
  groundHeightAt,
  bounds,
  nav,
  emote = null,
  enabled = true,
  cameraConfig,
  cameraObstacles = true,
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
  /** Body facing, as a critically damped spring rather than a lerp or a snap. */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const heading = useMemo(() => createSpring(spawnHeading), [])
  // Reused every frame: nav.move and nav.groundAt write into these and
  // allocate nothing themselves.
  const playerMove = useMemo(() => createPlayerMove(), [])
  const groundSample = useMemo(() => createGroundSample(), [])
  const snapRig = useRef(false)
  const speed = useRef(0)
  /** Seconds of sustained movement. Drives the walk -> jog -> run build-up. */
  const held = useRef(0)
  /** Seconds since input stopped, so a momentary pause does not reset momentum. */
  const idleFor = useRef(0)
  /** The player's own dolly, metres on top of the config distance. */
  const zoom = useRef(0)
  const reportTimer = useRef(0)
  /**
   * The frame clock, mirrored for the DOM listeners. They used to stamp
   * `performance.now() / 1000`, which is PAGE uptime, against a frame time that
   * is seconds-since-mount: the two are minutes apart, so one mouse drag put
   * `lastManualLook` far in the future and auto-follow never ran again.
   */
  const frameTime = useRef(0)

  const animator = useMemo(() => createAnimator('idle'), [])
  /**
   * Foot grounding. Scoped to the player and to the player only: the crowd
   * shares this skeleton and 880 agents' worth of surface probes and leg
   * re-solves is the frame budget, for feet nobody is looking at.
   */
  const footIK = useMemo(() => createFootIKState(), [])
  // A ref and not a memo: it is rewritten every frame, which is what a ref is
  // for and what the immutability lint asks for.
  const footIKContext = useRef<FootIKContext>({
    originX: 0,
    originY: 0,
    originZ: 0,
    yaw: 0,
    scale: 1,
    probe: () => null,
  })
  // Its own GroundSample, not the one the move reads: the probe runs ten times
  // a frame and would otherwise leave `groundSample.speedScale` describing
  // whatever is under the left heel.
  const probeSample = useMemo(() => createGroundSample(), [])
  const probeGround = useMemo<SurfaceProbe>(
    () => (x: number, z: number) => {
      // Without a nav there is still the simple height callback the previews
      // and the tests use; without either there is no surface to meet.
      if (!nav) return groundHeightAt ? groundHeightAt(x, z) : null
      // `standable` is the navigation layer's own verdict and the only one:
      // `groundAt` sets it true on the bridge deck, its aprons and every part
      // of the jetty including the gangway and the pontoon, and false over
      // water and off the terrain. No height is derived here — see footIK.ts.
      const sample = nav.groundAt(x, z, probeSample)
      return sample.standable ? sample.y : null
    },
    [nav, groundHeightAt, probeSample],
  )
  const colliders = useRef<Object3D[]>([])
  const colliderAge = useRef(Infinity)
  const raycaster = useMemo(() => new Raycaster(), [])
  /** Reused hit buffer: `intersectObjects` allocates a fresh array otherwise,
   *  which is one throwaway array and one sort per frame for the whole session. */
  const hits = useMemo<Intersection[]>(() => [], [])

  /* ---------------- the camera rig ---------------- */

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rigCamera = useMemo(() => createFollowCamera(cfg, spawnHeading), [])

  /**
   * The full obstacle table, built once, and a windowed view of it that is
   * rebuilt a few times a second around the player. The window is what the
   * sphere cast actually walks, so the cost of the cast does not grow with the
   * size of the world.
   */
  const obstacleIndex = useMemo(() => {
    const source: ObstacleSet =
      cameraObstacles === false
        ? EMPTY_OBSTACLES
        : cameraObstacles === true
          ? mergeObstacles(
              offsetObstacles(
                buildVeliCameraObstacles(),
                VELI_SITE_OFFSET[0],
                VELI_SITE_OFFSET[1],
              ),
              /*
               * Everything OUTSIDE the park, read from the solids the player
               * already collides with rather than typed out a second time: the
               * bridge parapets and its four viewing bays, the jetty's railings
               * and ticket kiosk, the stalls, the promenade's lamps and benches.
               * None of it was in the camera's table before — measured as the
               * lens passing 196 mm into the kiosk on an ordinary walk out to
               * the pier. `buildFestivalSolids` costs ~19 ms once, at mount,
               * against a nav build that is already an order of magnitude more.
               */
              buildWorldCameraObstacles(buildFestivalSolids(), {
                // Railings sit on the deck, not on the water.
                baseAt: groundSurfaceAt,
              }),
            )
          : cameraObstacles
    return createObstacleIndex(source)
  }, [cameraObstacles])
  const obstacleAge = useRef(Infinity)

  /**
   * Ground height anywhere, for keeping the LENS off the floor.
   *
   * The rig used to clamp the lens against the ground under the CHARACTER,
   * which is the same number on the flat and 0.70 m wrong at the far end of a
   * 3.6 m boom on the jetty's 1:5.16 gangway — 0.20 m more than the whole
   * ground clearance, which is 0.20 m of deck straight through the lens.
   *
   * Its own `GroundSample`, deliberately: sharing the movement solver's would
   * have the camera overwrite `speedScale` halfway through the frame that reads
   * it, and the avatar would walk at the speed of whatever the lens is over.
   */
  const lensGround = useMemo(() => {
    const sample = createGroundSample()
    return (x: number, z: number): number => {
      if (nav) {
        nav.groundAt(x, z, sample)
        return sample.y
      }
      return groundHeightAt ? groundHeightAt(x, z) : spawn[1]
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav, groundHeightAt])

  const cameraInput = useMemo<FollowCameraInput>(
    () => ({
      x: spawn[0],
      y: spawn[1],
      z: spawn[2],
      groundY: spawn[1],
      heading: spawnHeading,
      speed: 0,
      topSpeed: SPRINT_SPEED,
      zoom: 0,
      time: 0,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  // Two reused vectors: three's camera and raycaster APIs want Vector3, and
  // allocating one per frame is 3,600 objects a minute for the GC to walk.
  const scratchLook = useMemo(() => new Vector3(), [])
  const scratchDir = useMemo(() => new Vector3(), [])

  const report = useMemo<AvatarMoveReport>(
    () => ({ position, heading: spawnHeading, speed: 0, state: 'idle', running: false }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [position],
  )

  useImperativeHandle(
    ref,
    () => ({
      position,
      getHeading: () => heading.value,
      getSpeed: () => speed.current,
      shake: shakeCamera,
      teleport: (x: number, y: number, z: number, facing?: number) => {
        position.set(x, y, z)
        if (facing !== undefined) {
          snapSpring(heading, facing)
          rigCamera.orbitYaw = facing
        }
        speed.current = 0
        held.current = 0
        rigCamera.needsSnap = true
      },
    }),
    [position, heading, rigCamera],
  )

  /* ---------------- field of view ---------------- */

  // The rig drives `fov` every frame (it widens with speed, which is where most
  // of the sense of velocity comes from), so this effect only has to remember
  // what the FOV was and hand it back on unmount.
  useEffect(() => {
    const perspective = camera as PerspectiveCamera
    if (!perspective.isPerspectiveCamera) return
    const previous = perspective.fov
    return () => {
      perspective.fov = previous
      perspective.updateProjectionMatrix()
    }
  }, [camera])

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

      orbitFollowCamera(
        rigCamera,
        settings,
        -dx * settings.dragSensitivity,
        dy * settings.dragSensitivity,
        frameTime.current,
      )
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
      zoom.current = clamp(
        zoom.current + Math.sign(event.deltaY) * settings.zoomStep,
        settings.minDistance - settings.distance,
        settings.maxDistance - settings.distance,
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
  }, [gl, rigCamera])

  // A new resting distance should be adopted, not glided to from the old one.
  useEffect(() => {
    zoom.current = 0
  }, [cfg.distance, cfg.minDistance, cfg.maxDistance])

  useFrame((state, rawDelta) => {
    // Clamp: a GC hitch or a backgrounded tab must not teleport the avatar.
    const dt = Math.min(rawDelta, 0.05)
    const time = state.clock.elapsedTime
    frameTime.current = time
    // useFrame re-reads its callback each render, so `cfg` here is always live.
    const settings = cfg

    pollGamepad()

    /* ---------------- orbit ---------------- */

    if (input.lookX !== 0 || input.lookY !== 0) {
      orbitFollowCamera(
        rigCamera,
        settings,
        -input.lookX * settings.stickSensitivity * dt,
        input.lookY * settings.stickSensitivity * dt,
        time,
      )
    }

    /* ---------------- movement ---------------- */

    const forwardInput = enabled ? input.forward : 0
    const strafeInput = enabled ? input.strafe : 0

    // Input is camera-relative: the camera looks along (-sin yaw, 0, -cos yaw).
    const camYaw = rigCamera.yaw.value
    const sinYaw = Math.sin(camYaw)
    const cosYaw = Math.cos(camYaw)
    let dirX = -sinYaw * forwardInput + cosYaw * strafeInput
    let dirZ = -cosYaw * forwardInput - sinYaw * strafeInput

    const inputLength = Math.hypot(dirX, dirZ)
    const inputMagnitude = Math.min(1, inputLength)
    let targetSpeed = 0

    if (inputLength > 0.001) {
      dirX /= inputLength
      dirZ /= inputLength

      const targetHeading = Math.atan2(-dirX, -dirZ)

      // The body comes round on its own spring. Quicker standing still — a
      // pivot on the spot is almost instant in real life — and slower at a
      // sprint, where you lean into a turn instead of pivoting.
      const fast = clamp(speed.current / SPRINT_SPEED, 0, 1)
      const turnSmoothing =
        AVATAR_MOTION.turnSmoothing +
        (AVATAR_MOTION.sprintTurnSmoothing - AVATAR_MOTION.turnSmoothing) * fast
      stepAngleSpring(heading, targetHeading, turnSmoothing, dt, AVATAR_MOTION.maxTurnRate)

      // Momentum builds while you keep going. Shift accrues it faster, which
      // means running is something you wind up into rather than a switch.
      idleFor.current = 0
      held.current += dt * (input.running ? SPEED_RAMP.runMultiplier : 1)
      const base = speedForHold(held.current, walkSpeed, jogSpeed, SPRINT_SPEED)
      const surface = surfaceSpeedAt ? surfaceSpeedAt(position.x, position.z) : 1
      // Ease off while swinging round a hard turn, so the body does not slide
      // crabwise through the corner.
      const alignment = Math.sqrt(
        Math.max(0, Math.cos(shortestAngle(heading.value, targetHeading))),
      )
      // A hard turn costs momentum, as it does on your feet. Without this you
      // can sprint round a right angle, which reads as a vehicle, not a person.
      held.current *= 0.4 + 0.6 * alignment

      targetSpeed = base * inputMagnitude * Math.max(0, surface) * alignment
    } else {
      // Bleed the turn spring's velocity when the stick is released, or the
      // body keeps rotating after you have let go.
      stepAngleSpring(heading, heading.value, AVATAR_MOTION.turnSmoothing, dt)
      idleFor.current += dt
      if (idleFor.current > SPEED_RAMP.resetAfter) {
        held.current = 0
      } else {
        // A brief pause -- stepping round something -- should not cost you the
        // run-up you have earned.
        held.current = Math.max(0, held.current - dt * SPEED_RAMP.decayRate)
      }
    }

    // Rate-limited, not just damped: see BODY_ACCEL in ./speed. The plain
    // exponential this replaces pulled a 5.4 m/s sprint up inside one stride.
    speed.current = stepSpeed(speed.current, targetSpeed, dt)
    if (speed.current < 0.02) speed.current = 0

    // Travel along the BODY's forward vector — never sideways.
    if (nav) {
      // Surface speed comes from the ground you are standing ON, before the
      // step: sand and grass slow you, paving and the bridge deck do not.
      nav.groundAt(position.x, position.z, groundSample)
      if (speed.current > 0) {
        const step = speed.current * dt * groundSample.speedScale
        nav.move(
          position.x,
          position.z,
          -Math.sin(heading.value) * step,
          -Math.cos(heading.value) * step,
          PLAYER_RADIUS,
          playerMove,
        )
        position.set(playerMove.x, playerMove.y, playerMove.z)
        if (playerMove.recovered) {
          // The body was pushed out of geometry it had no business inside.
          // Snap the camera rather than letting it interpolate through a wall.
          snapRig.current = true
        }
      } else {
        position.y = groundSample.y
      }
    } else {
      if (speed.current > 0) {
        const step = speed.current * dt
        position.x += -Math.sin(heading.value) * step
        position.z += -Math.cos(heading.value) * step

        if (bounds) {
          position.x = clamp(position.x, bounds.minX, bounds.maxX)
          position.z = clamp(position.z, bounds.minZ, bounds.maxZ)
        }
      }
      position.y = groundHeightAt ? groundHeightAt(position.x, position.z) : spawn[1]
    }

    /* ---------------- pose ---------------- */

    const moving = speed.current > AVATAR_MOTION.movingThreshold
    const nextState: AvatarAnimState =
      moving || !emote ? movementStateFor(speed.current, input.running) : emote

    // The same `speed.current` that moved the body above sets the stride
    // cadence — converted to rig-local metres for short or tall avatars.
    // The 7th argument is the body's heading, and it is not optional in
    // practice. Without it a planted foot slides 0.371 m/s through a
    // sustained 0.9 rad/s turn, because the solver pins feet in BODY space
    // and cannot hold them still in the world while the pelvis rotates over
    // them. With it, 0.012 m/s -- and the body leans into corners.
    // The last two arguments are the body's world origin, and they are what
    // make `animator.gait.plants` carry world positions: the footstep audio
    // needs to know WHERE a foot landed, not only that one did.
    const pose = updateAnimator(
      animator, nextState, speed.current / rigScale, dt, time, undefined, heading.value,
      position.x, position.z,
    )

    // Then put the feet on the surface that is actually under them. Layered
    // over the gait rather than inside it: the gait walks on a plane at the
    // root's own y, which is right about the promenade and 13 cm out at each
    // end of a foot on the jetty's 1 : 5.16 gangway.
    const ground = footIKContext.current
    ground.originX = position.x
    ground.originY = position.y
    ground.originZ = position.z
    ground.yaw = heading.value
    ground.scale = rigScale
    ground.probe = probeGround
    applyFootIK(pose, animator.gait, ground, footIK, dt)

    const rigHandle = rig.current
    if (rigHandle) {
      rigHandle.applyPose(pose)
      if (rigHandle.group) {
        rigHandle.group.position.copy(position)
        rigHandle.group.rotation.y = heading.value
      }
    }

    /* ---------------- camera ---------------- */

    // Keep the analytic obstacle window around the player.
    obstacleAge.current += dt
    if (obstacleAge.current >= OBSTACLE_REFRESH || rigCamera.needsSnap) {
      obstacleAge.current = 0
      obstacleIndex.refresh(position.x, position.z, OBSTACLE_WINDOW)
    }

    cameraInput.x = position.x
    cameraInput.y = position.y
    cameraInput.z = position.z
    cameraInput.groundY = position.y
    cameraInput.heading = heading.value
    cameraInput.speed = speed.current
    cameraInput.topSpeed = SPRINT_SPEED
    cameraInput.zoom = zoom.current
    cameraInput.time = time
    cameraInput.groundAt = lensGround

    updateFollowCamera(rigCamera, settings, cameraInput, dt, obstacleIndex.active)

    /*
     * Scene meshes, as a SECOND opinion on top of the analytic table: stalls,
     * the stage and the Pappanji are nobody's survey table, and this catches
     * them. It is a single ray rather than a sphere cast, so it is backed off
     * by the same radius the analytic cast uses.
     */
    if (cameraCollision) {
      colliderAge.current += dt
      if (collideWith) {
        colliders.current = collideWith
      } else if (colliderAge.current >= COLLIDER_REFRESH) {
        colliderAge.current = 0
        collectColliders(scene, rigHandle?.group ?? null, colliders.current)
      }

      if (colliders.current.length > 0) {
        const originX = rigCamera.lookX
        const originY = rigCamera.lookY
        const originZ = rigCamera.lookZ
        let dx = rigCamera.x - originX
        let dy = rigCamera.y - originY
        let dz = rigCamera.z - originZ
        const span = Math.hypot(dx, dy, dz)
        if (span > 0.05) {
          dx /= span
          dy /= span
          dz /= span
          scratchLook.set(originX, originY, originZ)
          scratchDir.set(dx, dy, dz)
          raycaster.set(scratchLook, scratchDir)
          raycaster.near = 0
          raycaster.far = span
          hits.length = 0
          raycaster.intersectObjects(colliders.current, false, hits)
          const first = hits[0]
          if (first) {
            const allowed = Math.max(
              settings.collisionMinDistance,
              first.distance - settings.collisionRadius,
            )
            if (allowed < span) {
              // Pull the lens straight down the same line. No spring here: the
              // analytic boom already eases, and a wall found by the ray must
              // not be allowed to swallow the lens for a single frame.
              rigCamera.x = originX + dx * allowed
              rigCamera.y = originY + dy * allowed
              rigCamera.z = originZ + dz * allowed
              rigCamera.posX.value = rigCamera.x
              rigCamera.posY.value = rigCamera.y
              rigCamera.posZ.value = rigCamera.z
              if (rigCamera.boom > allowed) rigCamera.boom = allowed
            }
          }
        }
      }
    }

    camera.position.set(rigCamera.x, rigCamera.y, rigCamera.z)
    scratchLook.set(rigCamera.lookX, rigCamera.lookY, rigCamera.lookZ)
    camera.lookAt(scratchLook)

    const perspective = camera as PerspectiveCamera
    if (perspective.isPerspectiveCamera && Math.abs(perspective.fov - rigCamera.fov) > 0.01) {
      perspective.fov = rigCamera.fov
      perspective.updateProjectionMatrix()
    }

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
        report.heading = heading.value
        report.speed = speed.current
        report.state = nextState
        report.running = input.running
        onMove(report)
      }
    }
  })

  // Keep the rig honest about a config swap: a new FOV or boom length should be
  // adopted on the next frame rather than sprung to from the old one.
  useEffect(() => {
    rigCamera.needsSnap = true
  }, [cfg, rigCamera])

  if (!showAvatar) return null

  return (
    <AvatarRig ref={rig} appearance={appearance}>
      {children}
    </AvatarRig>
  )
}
