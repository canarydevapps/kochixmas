import { useFrame, useThree } from '@react-three/fiber'
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactNode, Ref } from 'react'
import { Raycaster, Vector3 } from 'three'
import type { InstancedMesh, Intersection, Mesh, Object3D, PerspectiveCamera } from 'three'
import AvatarRig, { AVATAR_BASE_HEIGHT, avatarScaleFor } from './AvatarRig'
import {
  PLAYER_SPEED,
  PLAYER_TOP_SPEED,
  PLAYER_WADE_SPEED,
  SPEED_RAMP,
  alongGrade,
  holdGain,
  speedForHold,
  stepGrade,
  stepSpeed,
  terrainPace,
} from './speed'
import {
  createBodyVertical,
  resetBodyVertical,
  stepBodyVertical,
} from './physics'
import { setLocalMotion, setLocalVertical } from '../../player/localPose'
import { loadPeople, type People } from '../people/assets'
import { RealPlayer, resolvePlayerAvatar } from '../people/realPlayer'
import type { BodyVertical } from './physics'
import type { AvatarAppearance, AvatarRigHandle } from './AvatarRig'
import {
  createAnimator,
  movementStateFor,
  updateAnimator,
} from './animations'
import type { AvatarAnimState, AvatarEmote } from './animations'
import { applyFootIK, createFootIKState, resetFootIK } from './body/footIK'
import type { FootIKContext, SurfaceProbe } from './body/footIK'
import { pollGamepad, useAvatarInput } from '../../avatar/useAvatarInput'
import {
  FOLLOW_CAMERA,
  landFollowCamera,
  createFollowCamera,
  orbitFollowCamera,
  updateFollowCamera,
  guardLook,
} from './camera/followCamera'
import type { FollowCameraConfig, FollowCameraInput } from './camera/followCamera'
import { CHASE_ZOOM_GAIN, carryFollowCamera, createRideView, rideCameraConfig } from './camera/rideView'
import { lensBodyClearance, nextBodyHidden } from './camera/bodyCut'
import { cameraOverridesFor, pullBackChase, readCameraProfile, subscribeCameraViewport } from './camera/phoneCamera'
import { clampZoom, pinchZoom } from './camera/pinchZoom'
import { buildVeliCameraObstacles } from './camera/festivalObstacles'
import {
  EMPTY_OBSTACLES,
  createObstacleIndex,
  mergeObstacles,
  offsetObstacles,
} from './camera/obstacles'
import type { CameraPrism, ObstacleSet } from './camera/obstacles'
import { buildWorldCameraObstacles } from './camera/worldObstacles'
import {
  bridgeHeightAt,
  buildFestivalSolids,
  createGroundSample,
  createPlayerMove,
  jettyHeightAt,
  waterMetroHeightAt,
  PLAYER_RADIUS,
  type PlayerNav,
} from '../navigation'
import { TREE as PARK_TREE } from '../veli/park/site'
import { TREE as SITE_TREE } from '../marine/composition'
import { BEACH_WATER_Y } from '../beach/plan'
import { beachLensFloor, beachSpeedCap, createBeachFrame, stepBeachBody, wadeYieldsToEmote } from '../beach/swim'
import { flashBodyPose, flashBodySeat, flashLens } from '../flashtower/nav'
import { parkBodyPose, parkBodySeated, parkShowLens } from '../veli/park/play/nav'
import { carnivalBodyPose, carnivalBodySeated, carnivalShowLens, carnivalShowView } from '../carnival/nav'
import { columbusBodyPose, columbusBodySeated, columbusLens, columbusShowLens } from '../columbus/nav'
import { columbusCameraObstacles } from '../columbus/camera'
import { pushFerryObstacles } from '../marine/watermetro/ferryObstacle'
import { serverNow } from '../../net/serverClock'
import { feedCarnivalInput } from '../carnival/runtime'
import { beachRide, requestLeave as leaveBeachRide } from '../beach/swim'
import { activeRideNav } from '../marine/trips/runtime'
import { overSpan, spanLensY, type SpanLens } from '../marine/trips/spanLens'
import { centreTarget, holdDeckPoint, reportResetDone, requestReset, takeResetRequest } from './resetCentre'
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
 * 7.5 m/s sprint, 0.25 s covers 1.9 m, well inside the 14 m window.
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
  /**
   * Live vertical state — grounded, velocity, and the one-frame landing
   * impact. Do not mutate; it is the simulation's own record. This is the
   * channel for anything that should respond to a REAL landing rather than to
   * a scheduled curve: `impactSpeed` is metres per second at contact and is
   * non-zero only on the frame `landed` is true. The full contract, including
   * why a landing is not a footstep and why gain should scale by energy, is in
   * the header of `./physics/gravity`.
   */
  vertical: BodyVertical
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
// Re-exporting does not bind these locally. The PLAYER's speeds are
// `PLAYER_SPEED` in ./speed — faster than the gait's reference SPRINT_SPEED.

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
  bridgeHeightAt(x, z) ?? jettyHeightAt(x, z) ?? waterMetroHeightAt(x, z) ?? 0

export const VELI_SITE_OFFSET: readonly [number, number] = [
  SITE_TREE[0] - PARK_TREE.x,
  SITE_TREE[1] - PARK_TREE.z,
]

export default function ThirdPersonController({
  appearance,
  spawn = [0, 0, 0],
  spawnHeading = 0,
  walkSpeed = PLAYER_SPEED.walk,
  jogSpeed = PLAYER_SPEED.jog,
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

  // Phones get a longer, higher boom (`camera/phoneCamera`); re-read on resize
  // and rotation. Desktop's profile overrides nothing.
  const cameraProfile = useSyncExternalStore(subscribeCameraViewport, readCameraProfile, () => 'desktop' as const)
  const cfg = useMemo<ThirdPersonCameraConfig>(
    () => ({ ...GTA_CAMERA, ...cameraOverridesFor(cameraProfile), ...cameraConfig }),
    [cameraConfig, cameraProfile],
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
  /** For the reset buttons' spawn-height read. */
  const groundScratch = useMemo(() => createGroundSample(), [])
  /** Written by `beach/swim.stepBeachBody` every frame. */
  const beachFrame = useMemo(() => createBeachFrame(), [])
  /** Written by `nav.carry` when the body rides a moving floor (a boat). */
  const carried = useMemo(() => ({ x: 0, z: 0 }), [])
  /**
   * The body's vertical state: height, velocity, grounded, and the one-frame
   * impact a landing publishes. See `./physics/gravity`. Before this existed
   * `position.y` was assigned the ground height every frame, which meant
   * walking off anything was a teleport rather than a fall.
   */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const vertical = useMemo(() => createBodyVertical(spawn[1]), [])
  /** Whether the vertical state has met the real surface yet. See the frame. */
  const verticalSeeded = useRef(false)
  /**
   * THE ONE SMOOTHED GRADE FOR THE FRAME, as a signed tangent: positive
   * uphill, along the direction of travel. `speed.ts` owns the smoothing
   * (`stepGrade`) and is explicit that there must be exactly one of these —
   * the speed tax and the trunk lean have to be on the same hill, and two
   * low-passes with two time constants would put them on different ones.
   * Anything else that wants the grade reads this, and does not filter it
   * again.
   */
  const grade = useRef(0)
  /** Ground height under the feet last frame, for the rise half of the grade. */
  const lastGroundY = useRef(spawn[1])
  /** Horizontal metres actually travelled last frame — the run half. */
  const lastStep = useRef(0)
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
              // The Columbus ride: its swing, A-frame legs, axle, deck (columbus/camera.ts).
              columbusCameraObstacles(),
            )
          : cameraObstacles
    return createObstacleIndex(source)
  }, [cameraObstacles])
  const obstacleAge = useRef(Infinity)
  /** What the walking lens is cast against: the window above, plus the ferry where she is now. */
  const walkObstacles = useMemo<ObstacleSet>(
    () => ({ boxes: obstacleIndex.active.boxes, cylinders: obstacleIndex.active.cylinders, prisms: [] }),
    [obstacleIndex],
  )
  /** Whether the body is currently cut because the lens is inside it. */
  const bodyHidden = useRef(false)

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

  // The same for a boat's chase lens, which takes no floor from the bridge it passes under.
  const chaseGround = useMemo(() => (x: number, z: number) => (overSpan(x, z) ? Number.NEGATIVE_INFINITY : lensGround(x, z)), [lensGround])
  const spanLens = useRef<SpanLens>({ over: false })

  const cameraInput = useMemo<FollowCameraInput>(
    () => ({
      x: spawn[0],
      y: spawn[1],
      z: spawn[2],
      groundY: spawn[1],
      heading: spawnHeading,
      speed: 0,
      topSpeed: PLAYER_TOP_SPEED,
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

  /** The moving floor's word to the camera this frame (a boat being ridden): `camera/rideView`. */
  const rideView = useMemo(() => createRideView(), [])
  /** The rig settings while a boat's chase view is on, refilled each frame (no allocation). */
  const chaseCfg = useMemo<ThirdPersonCameraConfig>(() => ({ ...cfg }), [cfg])
  const wasChasing = useRef(false)

  const report = useMemo<AvatarMoveReport>(
    () => ({ position, heading: spawnHeading, speed: 0, state: 'idle', running: false }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [position],
  )

  /**
   * Put the body somewhere else, standing: the imperative `teleport` and the
   * HUD's reset buttons (`./resetCentre`) both come through here.
   */
  const teleportBody = useCallback((x: number, y: number, z: number, facing?: number): void => {
    position.set(x, y, z)
    if (facing !== undefined) {
      snapSpring(heading, facing)
      rigCamera.orbitYaw = facing
    }
    speed.current = 0
    held.current = 0
    // Arrive standing, not mid-fall: a teleport is not a drop, and the
    // velocity the body had at the far end is not its velocity here.
    resetBodyVertical(vertical, y)
    lastGroundY.current = y
    lastStep.current = 0
    resetFootIK(footIK)
    rigCamera.needsSnap = true
  }, [position, heading, rigCamera, vertical, footIK])

  useImperativeHandle(
    ref,
    () => ({
      position,
      vertical,
      getHeading: () => heading.value,
      getSpeed: () => speed.current,
      shake: shakeCamera,
      teleport: teleportBody,
    }),
    [position, heading, vertical, teleportBody],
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

    /*
     * PINCH. Fingers on the canvas (the thumbstick is its own DOM element, so
     * its touches never arrive here). One finger orbits; the moment a second
     * lands the gesture is a pinch and the look stops, and it stays a pinch
     * until every finger is up, so the finger left behind cannot jerk the view
     * round. The canvas is `touch-action: none` (index.css), so the browser
     * never takes it for a page zoom.
     */
    const touches = new Map<number, { x: number; y: number }>()
    let pinching = false
    let pinchStartSpan = 0
    let pinchStartZoom = 0
    const touchSpan = () => {
      const [a, b] = touches.values()
      return Math.hypot(a.x - b.x, a.y - b.y)
    }

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === 'touch') {
        if (touches.size >= 2) return
        touches.set(event.pointerId, { x: event.clientX, y: event.clientY })
        canvas.setPointerCapture(event.pointerId)
        if (touches.size === 2) {
          pinching = true
          activePointer = null
          pinchStartSpan = touchSpan()
          pinchStartZoom = zoom.current
          return
        }
        if (pinching) return
      }
      // Only the first finger on the canvas orbits.
      if (activePointer !== null) return
      activePointer = event.pointerId
      lastX = event.clientX
      lastY = event.clientY
      canvas.setPointerCapture(event.pointerId)
    }

    const onPointerMove = (event: PointerEvent) => {
      const touch = touches.get(event.pointerId)
      if (touch) {
        touch.x = event.clientX
        touch.y = event.clientY
        if (pinching && touches.size === 2) {
          zoom.current = pinchZoom(pinchStartZoom, pinchStartSpan, touchSpan(), cfgRef.current)
          return
        }
      }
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
      if (touches.delete(event.pointerId) && touches.size === 0) pinching = false
      if (canvas.hasPointerCapture(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId)
      }
      if (event.pointerId !== activePointer) return
      activePointer = null
    }

    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const settings = cfgRef.current
      zoom.current = clampZoom(zoom.current + Math.sign(event.deltaY) * settings.zoomStep, settings)
    }

    // iOS Safari's own pinch-to-zoom gesture events, which `touch-action` alone
    // does not always stop on older versions.
    const stopGesture = (event: Event) => event.preventDefault()

    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerup', endDrag)
    canvas.addEventListener('pointercancel', endDrag)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    canvas.addEventListener('gesturestart', stopGesture)
    canvas.addEventListener('gesturechange', stopGesture)

    return () => {
      canvas.removeEventListener('gesturestart', stopGesture)
      canvas.removeEventListener('gesturechange', stopGesture)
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

  /**
   * The visitor's body as a real person (see ../people/realPlayer.ts). It
   * arrives after the world is up; until then, and if it fails to load, the
   * built body below is what is drawn.
   */
  const [people, setPeople] = useState<People | null>(null)
  useEffect(() => {
    if (!showAvatar) return
    let alive = true
    loadPeople().then(
      (loaded) => {
        if (alive) setPeople(loaded)
      },
      () => {
        // The built body stays; the crowd reports the failure once.
      },
    )
    return () => {
      alive = false
    }
  }, [showAvatar])
  // WHO: the person the visitor chose in the entry panel. An appearance that
  // names none (or names one that did not load) falls back to a stable pick
  // from the look itself, so the body is at least the same one every visit.
  const lookKey = JSON.stringify(appearance ?? {})
  const person = appearance?.person
  const realPlayer = useMemo(
    () =>
      people ? new RealPlayer(people, resolvePlayerAvatar(people, person, lookKey)) : null,
    [people, person, lookKey],
  )
  useEffect(() => () => realPlayer?.dispose(), [realPlayer])

  useFrame((state, rawDelta) => {
    // Clamp: a GC hitch or a backgrounded tab must not teleport the avatar.
    // 0.1 s, not 0.05: at 0.05 any frame rate under 20 fps silently slowed the
    // player in proportion (15 fps = 75 % speed, 10 fps = 50 %) — in this heavy
    // world that read as "moving is very slow". Movement is safe at 0.1 s:
    // `nav.move` substeps by DISTANCE (<= 0.22 m), and the springs, the speed
    // limiter and gravity are all exact or dt-scaled.
    const dt = Math.min(rawDelta, 0.1)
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

    /* ---------------- the reset buttons (`./resetCentre`) ---------------- */

    const reset = takeResetRequest()
    // Frozen (a game panel open) or strapped into the Flash Tower: the buttons
    // are disabled then, and a stray key is simply dropped.
    if (reset && enabled && flashBodySeat() < 0) {
      if (beachRide.mode !== 'none') {
        // In a swim ring or on a lounger: get out first (the beach does that
        // this frame), and reset on the next one.
        leaveBeachRide()
        requestReset(reset)
      } else if (reset === 'start') {
        const y = nav ? nav.groundAt(spawn[0], spawn[2], groundScratch).y : spawn[1]
        teleportBody(spawn[0], y, spawn[2], spawnHeading)
        reportResetDone({ kind: 'start', area: 'start', name: 'Start point' })
      } else if (nav) {
        const rides = activeRideNav()
        const target = centreTarget(
          nav,
          position.x,
          position.z,
          rides ? { state: rides.ride, clock: rides.now() } : null,
        )
        // Aboard: move the ride's deck point too, so the boat keeps carrying the body.
        if (target.deck && rides) holdDeckPoint(rides.ride, target.deck.lx, target.deck.lz, target.x, target.z)
        teleportBody(target.x, target.y, target.z, target.heading)
        reportResetDone({ kind: 'centre', area: target.area, name: target.name })
      }
    }

    /* ---------------- the ground underfoot ---------------- */

    // The boat the body is on as the frame starts, to catch it stepping on or
    // off one this frame (below, at the gravity step).
    const rideBoatBefore = activeRideNav()?.ride.boat ?? null
    // A moving floor (a boat being ridden, `marine/trips/ride.ts`) carries the
    // body first, standing or walking, so everything below sees where it is now.
    // In a bumper car WASD / the joystick drive the car (`carnival/runtime.ts`), not the feet.
    feedCarnivalInput(enabled ? input.forward : 0, enabled ? input.strafe : 0)
    if (nav?.carry && nav.carry(position.x, position.z, carried)) {
      position.x = carried.x
      position.z = carried.z
    }
    // ...and the lens and the facing with it: the camera rides the boat instead
    // of trailing a metre astern, and the view does not swing round as the
    // boat comes about. A boat may also ask for a chase view (`rideView.chase`).
    const riding = nav?.rideView ? nav.rideView(rideView) : false
    if (riding) {
      if (rideView.aboard) {
        carryFollowCamera(rigCamera, rideView)
        heading.value += rideView.turn
      }
      if ((rideView.boarded || rideView.left) && Number.isFinite(rideView.faceHeading)) {
        snapSpring(heading, rideView.faceHeading)
      }
      if (rideView.boarded && rideView.chase) {
        // Swing round behind the boat, looking at her bow and where she is going.
        rigCamera.orbitYaw = rigCamera.yaw.value + shortestAngle(rigCamera.yaw.value, rideView.homeYaw)
      } else if (rideView.left && Number.isFinite(rideView.faceHeading)) {
        // Ashore: behind the body, which faces up the pier.
        rigCamera.orbitYaw = rigCamera.yaw.value + shortestAngle(rigCamera.yaw.value, rideView.faceHeading)
      }
    }
    const chase = riding && rideView.aboard ? rideView.chase : null
    // On a park ride the lens holds the slot's show angle: a drag turns it 25 degrees at most, then it springs back.
    if (chase !== null && parkBodySeated()) parkShowLens(rigCamera, rideView.homeYaw, chase.pitch, time, dt)
    // On the carousel or the train the lens holds the ride's show angle the same way (`carnival/nav.ts`).
    if (chase !== null && carnivalShowView()) carnivalShowLens(rigCamera, rideView.homeYaw, chase.pitch, time, dt)
    // On the Columbus the lens holds its side-on view the same way (`columbus/nav.ts`).
    if (chase !== null && columbusBodySeated()) columbusShowLens(rigCamera, rideView.homeYaw, chase.pitch, time, dt)

    /*
     * Sampled BEFORE the body moves, so it describes the ground the feet are
     * ON rather than ground they have not reached. Two things read it: the
     * surface, which taxes the speed the input is about to ask for, and the
     * grade, which needs this height against last frame's over the distance
     * actually walked between them.
     */
    if (nav) nav.groundAt(position.x, position.z, groundSample)
    const standingY = nav
      ? groundSample.y
      : groundHeightAt
        ? groundHeightAt(position.x, position.z)
        : spawn[1]

    /*
     * The grade is UPDATED ONLY WHEN THERE IS A MEASUREMENT TO UPDATE IT WITH.
     * `alongGrade` returns 0 for a zero run and its own comment says why — the
     * grade under a stationary body is unmeasurable from two heights — and
     * "unmeasurable" fed into a low-pass as though it meant "level" is the
     * classic sensor-dropout bug: stop halfway down the gangway and the lean
     * straightens over half a second, set off again and it comes back. So a
     * frame with no run HOLDS the last grade instead of decaying toward zero.
     * Likewise a frame in the air: the surface under a falling body can change
     * by metres over a few centimetres of run, which is not a hill.
     */
    if (vertical.grounded && lastStep.current > 1e-6) {
      grade.current = stepGrade(
        grade.current,
        alongGrade(standingY - lastGroundY.current, lastStep.current),
        dt,
      )
    }
    lastGroundY.current = standingY

    /* ---------------- movement ---------------- */

    // In a Flash Tower seat W/S drive the seat (`flashtower/store.ts`), not the feet.
    // ...and on a park swing, seesaw or slide the ride moves the figure (`veli/park/play`).
    const seated = flashBodySeat() >= 0 || parkBodySeated() || carnivalBodySeated() || columbusBodySeated()
    const forwardInput = enabled && !seated ? input.forward : 0
    const strafeInput = enabled && !seated ? input.strafe : 0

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
      const fast = clamp(speed.current / PLAYER_TOP_SPEED, 0, 1)
      const turnSmoothing =
        AVATAR_MOTION.turnSmoothing +
        (AVATAR_MOTION.sprintTurnSmoothing - AVATAR_MOTION.turnSmoothing) * fast
      stepAngleSpring(heading, targetHeading, turnSmoothing, dt, AVATAR_MOTION.maxTurnRate)

      // Momentum builds while you keep going. Shift accrues it faster, which
      // means running is something you wind up into rather than a switch.
      idleFor.current = 0
      /*
       * The wind-up accrues more slowly on hard ground, by the SAME factor
       * that taxes the output — see `holdGain`. Scale only the output and you
       * still arrive at the sprint stage after the same 5.4 s on an 11-degree
       * ramp as on the flat and then get quietly halved, which reads as the
       * game holding you back while the body runs a full sprint cycle at
       * 2.7 m/s. Progress toward a run is distance, not time.
       */
      const surface = surfaceSpeedAt ? surfaceSpeedAt(position.x, position.z) : 1
      held.current +=
        dt * (input.running ? SPEED_RAMP.runMultiplier : 1) * holdGain(grade.current, surface)
      // Holding a direction cruises; the run key (Shift / pad A / stick at its
      // edge) raises the ceiling to a sprint. Let go of it and the limiter
      // brakes you back to the cruise.
      const top = input.running ? PLAYER_SPEED.sprint : PLAYER_SPEED.cruise
      const base = speedForHold(held.current, walkSpeed, jogSpeed, top)
      // Ease off while swinging round a hard turn, so the body does not slide
      // crabwise through the corner.
      const alignment = Math.sqrt(
        Math.max(0, Math.cos(shortestAngle(heading.value, targetHeading))),
      )
      // A hard turn costs momentum, as it does on your feet. Without this you
      // can sprint round a right angle, which reads as a vehicle, not a person.
      // Per 1/60 s, raised to dt*60, so the cost of a turn is the same at
      // 30 fps as at 144 (it used to be charged once per FRAME).
      held.current *= Math.pow(0.4 + 0.6 * alignment, dt * 60)

      /*
       * The whole terrain tax, ONCE: Tobler's curve for the grade times the
       * surface's own factor. `terrainPace` clamps a negative or non-finite
       * surface factor itself, so the `Math.max(0, surface)` that used to be
       * here would now be a second guard on a number that is already guarded.
       */
      targetSpeed = base * inputMagnitude * terrainPace(grade.current, surface) * alignment
      /*
       * WATER STAYS SLOW. Feet on a floor below still water (the beach's
       * shallows) are wading, and wading is capped at an absolute pace however
       * fast the dry-land speeds get — blended in over the first 0.3 m of
       * depth so stepping in is a drag, not a wall. A cap, so it composes with
       * any swim mode's own slowdown rather than fighting it.
       */
      if (nav) {
        const depth = BEACH_WATER_Y - groundSample.y
        if (depth > 0) {
          const wet = clamp(depth / 0.3, 0, 1)
          const cap = targetSpeed + (PLAYER_WADE_SPEED * inputMagnitude - targetSpeed) * wet
          targetSpeed = Math.min(targetSpeed, cap)
        }
      }
      // The beach's own ceilings (`beach/swim.ts`): swimming, paddling a swim
      // ring, wading waist-deep, lying on a lounger (0). Infinity elsewhere.
      targetSpeed = Math.min(targetSpeed, beachSpeedCap(position.x, position.z) * inputMagnitude)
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
    //
    // XZ is the navigation layer's; `surfaceY` is the height IT reports under
    // the feet after the step. The body's own y is then integrated from that
    // by `./physics/gravity` — the surface is where the ground is, not where
    // the body is, and the two are only the same number while it is standing
    // on it. Assigning one to the other was the whole bug.
    const beachFromX = position.x
    const beachFromZ = position.z
    let surfaceY = standingY
    if (nav) {
      if (speed.current > 0) {
        /*
         * THE SURFACE IS TAXED ONCE, AND IT IS TAXED UPSTREAM.
         *
         * This line used to read `speed.current * dt * groundSample.speedScale`
         * while `Scene.tsx` was ALSO handing the controller a 0.65 sand factor
         * through `surfaceSpeedAt`. Both were applied, so the player crossed
         * sand at 0.65 x 0.82 = 0.533 of base while the camera framing, the
         * footstep cadence and `onMove`'s reported speed all believed 0.65 —
         * the body moved at one speed and everything that watches it was told
         * another. Three copies of one table (here via `playerNav`'s
         * `SURFACE_SPEED`, `speed.ts`'s `TERRAIN_COEFFICIENT`, and
         * `walkable.ts`'s for the crowd) and two of them were charging.
         *
         * The tax now lives entirely in `targetSpeed` above, which is the only
         * place it can live and still be visible: `speed.current` is what the
         * camera, the gait, the footsteps and the network all read, so a factor
         * applied AFTER it is a factor none of them can see. `speedScale` is
         * still published by `playerNav` and is still right; the player simply
         * is not charged twice for it.
         */
        const step = speed.current * dt
        nav.move(
          position.x,
          position.z,
          -Math.sin(heading.value) * step,
          -Math.cos(heading.value) * step,
          PLAYER_RADIUS,
          playerMove,
        )
        // The run for next frame's grade is the distance ACTUALLY covered,
        // after sliding and after any rolled-back substep — not the distance
        // asked for. A body pressed into a wall on a ramp has travelled no
        // ground and has no measurable grade.
        lastStep.current = Math.hypot(playerMove.x - position.x, playerMove.z - position.z)
        position.x = playerMove.x
        position.z = playerMove.z
        // `move` guarantees its result is on standable ground — the standable
        // gate is the last thing it applies and it rolls the substep back
        // otherwise — so `playerMove.y` is a real surface, never the phantom
        // y = 0 that `groundAt` reports over open water.
        surfaceY = playerMove.y
        if (playerMove.recovered) {
          // The body was pushed out of geometry it had no business inside.
          // Snap the camera rather than letting it interpolate through a wall,
          // and give it the vertical state of where it now IS: a recovery that
          // moves the body 6 m is not a 6 m fall that somebody took.
          snapRig.current = true
          resetBodyVertical(vertical, surfaceY)
        }
      } else {
        lastStep.current = 0
      }
    } else {
      if (speed.current > 0) {
        const step = speed.current * dt
        const fromX = position.x
        const fromZ = position.z
        position.x += -Math.sin(heading.value) * step
        position.z += -Math.cos(heading.value) * step

        if (bounds) {
          position.x = clamp(position.x, bounds.minX, bounds.maxX)
          position.z = clamp(position.z, bounds.minZ, bounds.maxZ)
        }
        lastStep.current = Math.hypot(position.x - fromX, position.z - fromZ)
      } else {
        lastStep.current = 0
      }
      surfaceY = groundHeightAt ? groundHeightAt(position.x, position.z) : spawn[1]
    }

    // The body starts STANDING, on the surface the navigation layer reports,
    // not at whatever y the `spawn` prop happened to carry. The two agree
    // today (Scene snaps the spawn onto standable ground and passes y = 0) but
    // a spawn 0.20 m above its own surface would otherwise open the session
    // with a fall, which is a thing nobody would think to look for.
    if (!verticalSeeded.current) {
      verticalSeeded.current = true
      resetBodyVertical(vertical, surfaceY)
    }
    // Stepped on or off a boat this frame (boarding by E, walking through her
    // open gate, getting off): the body is PUT on its new floor -- the yacht's
    // sun deck is 3.6 m over the water, the pier under 1 m -- not dropped
    // through a fall onto it, nor lifted by a 3 m "step up": either read as
    // the avatar popping between the deck and the ground.
    if ((activeRideNav()?.ride.boat ?? null) !== rideBoatBefore) resetBodyVertical(vertical, surfaceY)
    stepBodyVertical(vertical, surfaceY, true, dt)
    // Strapped into a Flash Tower seat: the body is AT the seat, climbing or falling with it.
    if (seated) resetBodyVertical(vertical, surfaceY)
    if (vertical.voided) {
      // Fell out of the world. Unreachable by design — the nav never moves a
      // body off standable ground — but a body at -50 m is a lost session, so
      // it is put back on the surface under it rather than left to fall.
      resetBodyVertical(vertical, surfaceY)
      snapRig.current = true
    }
    position.y = vertical.y

    /*
     * THE BEACH: swimming, lying back in a swim ring, lying on a sun lounger
     * (`beach/swim.ts`). It may move the body (into a ring, adrift, onto a
     * lounger), turn it, override the pose code the room hears, and hand the
     * real figure a whole-body pose. Nothing at all away from the beach.
     */
    const beach = stepBeachBody(
      position.x, position.z, beachFromX, beachFromZ, heading.value, speed.current,
      appearance?.height ?? AVATAR_BASE_HEIGHT, dt, time, beachFrame,
    )
    if (beach.teleport) {
      position.x = beach.x
      position.z = beach.z
    }
    if (beach.heading !== heading.value) snapSpring(heading, beach.heading)
    if (beach.frame) {
      rigCamera.orbitYaw = rigCamera.yaw.value + shortestAngle(rigCamera.yaw.value, beach.heading)
    }

    /* ---------------- pose ---------------- */

    const moving = speed.current > AVATAR_MOTION.movingThreshold
    const nextState: AvatarAnimState =
      beach.wire ?? (moving || !emote ? movementStateFor(speed.current, input.running) : emote)
    // Standing in the shallows waving or dancing: the emote shows, not the wading idle.
    if (beach.posed && emote && nextState === emote && wadeYieldsToEmote(beach.pose, position.x, position.z)) beach.posed = false
    // Swimming or lying down, the built body (audio, props) stands idle: no
    // footsteps in the water, no jog cycle in a swim ring. Wading (feet on the
    // sea bed) it still walks: the splashing steps come from it.
    const stillBody = beach.posed && beach.pose.onBed !== true
    const animState: AvatarAnimState = stillBody || seated ? 'idle' : nextState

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
    /*
     * Hand the gait the two things it cannot see for itself. BOTH of these
     * were published by their owners and then written by nobody, which is the
     * failure mode this project keeps hitting -- `audio.firework()` and the
     * emote relay are on the same list. A hook that exists and is never
     * called is indistinguishable from a feature that works, right up until
     * someone looks.
     *
     * `landingImpact` is a one-frame value and `updateGaitRig` zeroes it as it
     * consumes it, so it MUST be set immediately before the call, not beside
     * the other `vertical.*` reads further down. Left at 0 the leg simply does
     * not compress, which is exactly what a 2.4 m fall looked like until now.
     *
     * `grade` is already smoothed by `stepGrade` above. Do not filter it
     * again: speed.ts publishes exactly one grade per frame so that the trunk
     * lean and the ground speed are never on different hills.
     */
    animator.gait.landingImpact = vertical.landed ? vertical.impactSpeed : 0
    animator.gait.grade = grade.current

    const pose = updateAnimator(
      animator, animState, stillBody ? 0 : speed.current / rigScale, dt, time, undefined, heading.value,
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
    /*
     * THE PHYSICS -> FOOT IK HANDOFF. `footIK.ts` asks for this by name and
     * says where it comes from: "From `avatar/physics`, through the
     * controller." It is the one thing that layer cannot derive, because
     * `originY` is a free-fall trajectory during a fall and a surface height
     * the rest of the time and there is nothing in the number to tell them
     * apart. Without it the feet reach for the water all the way down.
     */
    ground.airborne = !vertical.grounded
    /*
     * And the same two facts to everyone outside the Canvas, through the
     * published pose — which for spatial audio is the only channel there is.
     * `onMove` below reports at 10 Hz and a landing lasts one frame, so the
     * arrival cannot travel that way; see `setLocalVertical`.
     */
    setLocalVertical(!vertical.grounded, vertical.landed ? vertical.impactSpeed : 0)
    applyFootIK(pose, animator.gait, ground, footIK, dt)

    const rigHandle = rig.current
    if (rigHandle) {
      rigHandle.applyPose(pose)
      if (rigHandle.group) {
        rigHandle.group.position.copy(position)
        rigHandle.group.rotation.y = heading.value
      }
      // The built body is still posed (audio, camera and props read its
      // joints) but is not drawn while the real one is.
      const hips = rigHandle.joints?.hips
      if (hips) hips.visible = realPlayer === null
    }
    // What the body is doing, for the room socket: it is what lets a wave
    // reach other players as a wave. See `localPose.motion`.
    setLocalMotion(nextState)
    if (realPlayer) {
      realPlayer.update(
        position.x,
        position.y,
        position.z,
        heading.value,
        appearance?.height ?? AVATAR_BASE_HEIGHT,
        nextState,
        speed.current,
        dt,
        beach.posed ? beach.pose : seated ? (flashBodyPose(appearance?.height ?? AVATAR_BASE_HEIGHT) ?? parkBodyPose(appearance?.height ?? AVATAR_BASE_HEIGHT) ?? carnivalBodyPose(appearance?.height ?? AVATAR_BASE_HEIGHT) ?? columbusBodyPose(appearance?.height ?? AVATAR_BASE_HEIGHT)) : null,
      )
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
    /*
     * `y` is the BODY and `groundY` is the FLOOR UNDER IT, which is what
     * `FollowCameraInput` asks for. They were the same expression until there
     * was gravity, and during a fall they are 1.55 m apart: feeding the body's
     * height as the floor would clamp the lens to a floor that is not there
     * and lift it with the fall. The physics layer publishes the surface it
     * sampled, so take it from there.
     */
    // In the beach's water the lens stays over the swell, not over the sea bed.
    cameraInput.groundY = Math.max(vertical.groundY, beachLensFloor(position.x, position.z))
    cameraInput.heading = heading.value
    cameraInput.speed = speed.current
    cameraInput.topSpeed = PLAYER_TOP_SPEED
    cameraInput.zoom = zoom.current
    cameraInput.time = time
    cameraInput.groundAt = lensGround

    /*
     * THE ARRIVAL, handed to the camera as a one-shot impulse.
     *
     * `landed` is true on EXACTLY ONE FRAME — that is the contract that makes
     * this safe, because `landFollowCamera` is not idempotent: it adds velocity
     * to a settle spring, so calling it twice for one landing is a dip twice as
     * deep. Do not also trigger off `grounded` going true (which is the same
     * event, reported as a level rather than an edge) or off a change in
     * height (which is a fall, a ramp and a step all at once).
     *
     * `impactSpeed` is metres per second downward at contact and is non-zero
     * only on this frame. It is the real arrival speed, so the dip is 36 mm for
     * a 0.25 m step and 112 mm off the bridge's 2.40 m freeboard, with nothing
     * scripted in between.
     */
    if (vertical.landed) landFollowCamera(rigCamera, settings, vertical.impactSpeed)

    /*
     * RIDING WITH A CHASE VIEW: the lens orbits the boat's pivot instead of the
     * body, on the boat's boom and pitch, and the boat's own hull, cabin and
     * roof are never occluders (nor is the scenery: from 8 to 30 m up and back
     * over open water, pulling the lens in would only put it inside the cabin).
     */
    let lensSettings: ThirdPersonCameraConfig = settings
    let lensObstacles = walkObstacles
    if (!chase) {
      // The ferry moves, so she is placed every frame, on the clock she is drawn by.
      const prisms = walkObstacles.prisms as CameraPrism[]
      prisms.length = 0
      for (const prism of obstacleIndex.active.prisms) prisms.push(prism)
      if (cameraObstacles === true) pushFerryObstacles(serverNow() / 1000, position.x, position.z, OBSTACLE_WINDOW, prisms)
    }
    if (chase) {
      lensSettings = pullBackChase(rideCameraConfig(settings, chase, chaseCfg), cameraProfile)
      lensObstacles = EMPTY_OBSTACLES
      cameraInput.x = chase.aimX
      cameraInput.y = chase.aimY
      cameraInput.z = chase.aimZ
      cameraInput.groundY = rideView.floorY
      cameraInput.groundAt = chaseGround
      cameraInput.speed = 0
      cameraInput.zoom = zoom.current * CHASE_ZOOM_GAIN
    }
    if ((chase !== null) !== wasChasing.current) {
      wasChasing.current = chase !== null
      // The framing's own resting pitch, eased to by the rig's pitch spring.
      rigCamera.orbitPitch = chase ? chase.pitch : settings.pitch
      // The aim moves from the body to the boat (or back): not a climb to feed forward.
      rigCamera.prevY = cameraInput.y
      rigCamera.prevSpeed = cameraInput.speed
    }

    updateFollowCamera(rigCamera, lensSettings, cameraInput, dt, lensObstacles)

    /*
     * Scene meshes, as a SECOND opinion on top of the analytic table: stalls,
     * the stage and the Pappanji are nobody's survey table, and this catches
     * them. It is a single ray rather than a sphere cast, so it is backed off
     * by the same radius the analytic cast uses.
     */
    if (cameraCollision && !chase) {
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
            /*
             * Never PAST the surface the ray found. This was floored at the
             * 1 m `collisionMinDistance`, which for a hit closer than 1.28 m
             * put the lens on the far side of the very mesh that stopped it.
             * Close in, it stops 10 cm short; the body cut below handles a
             * lens that ends up in the player's own head.
             */
            const allowed = Math.max(
              0,
              Math.min(settings.collisionMinDistance, first.distance - 0.1),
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
              guardLook(rigCamera)
            }
          }
        }
      }
    }

    /*
     * THE LENS IN THE PLAYER'S OWN HEAD. Backed into a wall the lens can only
     * come in, and the last of "in" is the body: seen from inside, that is a
     * black screen. Stop drawing the body while the lens is in it (with
     * hysteresis, so it cannot flicker), exactly as a shooter does.
     */
    {
      const clearance = chase
        ? Number.POSITIVE_INFINITY
        : lensBodyClearance(
            rigCamera.x,
            rigCamera.y,
            rigCamera.z,
            position.x,
            position.y,
            position.z,
            appearance?.height ?? AVATAR_BASE_HEIGHT,
          )
      const hidden = nextBodyHidden(bodyHidden.current, clearance)
      bodyHidden.current = hidden
      // Enforced every frame (two boolean compares), so a body swapped in
      // while hidden cannot arrive visible inside the lens.
      if (realPlayer && realPlayer.group.visible === hidden) realPlayer.group.visible = !hidden
      if (rigHandle?.group && rigHandle.group.visible === hidden) rigHandle.group.visible = !hidden
    }

    // In a Flash Tower seat: never into the lattice or a neighbour's seat (`flashtower/nav.ts`).
    if (seated) {
      const lens = flashLens(rigCamera.x, rigCamera.y, rigCamera.z)
      if (lens !== null) {
        rigCamera.x = lens.x
        rigCamera.z = lens.z
      }
      // On the Columbus: out on the grass side, clear of the A-frame and over the railings (`columbus/nav.ts`).
      const swingLens = columbusLens(rigCamera.x, rigCamera.y, rigCamera.z)
      if (swingLens !== null) {
        rigCamera.x = swingLens.x
        rigCamera.y = swingLens.y
        rigCamera.z = swingLens.z
      }
    }
    // On a boat: under the Rainbow Bridge's deck, not up through it (`marine/trips/spanLens.ts`).
    const lensY = chase ? spanLensY(spanLens.current, rigCamera.x, rigCamera.y, rigCamera.z) : rigCamera.y
    camera.position.set(rigCamera.x, lensY, rigCamera.z)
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
    <>
      <AvatarRig ref={rig} appearance={appearance} castShadow={false}>
        {children}
      </AvatarRig>
      {realPlayer && <primitive object={realPlayer.group} />}
    </>
  )
}
