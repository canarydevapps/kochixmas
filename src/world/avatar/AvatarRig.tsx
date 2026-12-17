import { useFrame } from '@react-three/fiber'
import { useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import type { ReactNode, Ref } from 'react'
import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  MeshStandardMaterial,
  SphereGeometry,
} from 'three'
import type { BufferGeometry, Material } from 'three'
import {
  HIP_HEIGHT,
  SHIN_LENGTH,
  THIGH_LENGTH,
  createAnimator,
  createPose,
  idlePose,
  updateAnimator,
} from './animations'
import type { AvatarAnimState, AvatarPose } from './animations'

/**
 * A stylised low-poly human, built entirely from three.js primitives — no GLTF,
 * no Mixamo, no Ready Player Me. Nothing to download, nothing to licence, and
 * it works with the network unplugged.
 *
 * ~250-320 triangles depending on accessories. Geometries and materials are
 * created once per rig and shared between left and right limbs.
 *
 * LAYOUT: the group's origin is BETWEEN THE FEET at ground level, so you can
 * drop it straight onto terrain height. Default height 1.70 m. Faces -Z, the
 * three.js convention, so `group.rotation.y = heading` behaves like a camera
 * yaw.
 *
 * POSING: every joint is its own <group>, so rotations compose down the chain.
 * Downward-hanging segments (arms, legs, feet) take `rotation.x = +pitch`;
 * upward-pointing ones (hips, torso, head) take `rotation.x = -pitch`. Either
 * way a positive pose pitch moves the far end toward the facing direction — see
 * animations.ts for the full convention.
 */

/** Chest/limb bulk. Scales widths only; the skeleton's lengths never change,
 *  because the gait solution depends on them. */
export type AvatarBuild = 'slim' | 'average' | 'broad'

/** Only accessories the rig can actually draw. */
export type AvatarAccessory = 'santaCap' | 'partyGlasses'

/**
 * Everything that makes one avatar look like a particular person. One plain
 * object — the entry/avatar-picker UI stores exactly this in localStorage and
 * hands it back here, and multiplayer sends it over the wire.
 */
export type AvatarAppearance = {
  /** CSS colour strings throughout. */
  skin: string
  hair: string
  shirt: string
  trousers: string
  shoes: string
  build: AvatarBuild
  /** Total height in metres. Sensible range 1.45 - 1.95. */
  height: number
  accessories: AvatarAccessory[]
  /** Shorthands, honoured as well as `accessories` — presets read better with
   *  them, and the picker UI can use whichever it likes. */
  santaCap?: boolean
  partyGlasses?: boolean
}

/** The height the skeleton is modelled at; `appearance.height` scales from it. */
export const AVATAR_BASE_HEIGHT = 1.7

export const DEFAULT_APPEARANCE: AvatarAppearance = {
  skin: '#a9704a',
  hair: '#20160f',
  shirt: '#4fb0e0',
  trousers: '#2f3b52',
  shoes: '#1b2130',
  build: 'average',
  height: AVATAR_BASE_HEIGHT,
  accessories: [],
}

/** Uniform scale the rig is drawn at. The controller needs this too: stride
 *  lengths are in rig-local metres, so world speed must be divided by it. */
export function avatarScaleFor(appearance: Pick<AvatarAppearance, 'height'>): number {
  return Math.max(0.5, appearance.height) / AVATAR_BASE_HEIGHT
}

/** Same families as Crowd.tsx, so the player is not a different species. */
export const SKIN_TONES = ['#8d5a3b', '#a9704a', '#6f4429', '#c08b5e', '#5c3a22'] as const
export const HAIR_COLORS = ['#20160f', '#120d0a', '#3a2418', '#4b3b2a'] as const
export const SHIRT_COLORS = [
  '#e04f6a',
  '#f0a63c',
  '#4fb0e0',
  '#8a6fe0',
  '#4fd08a',
  '#e8e2d4',
  '#e07ab0',
  '#d8c44a',
] as const
export const TROUSER_COLORS = ['#2f3b52', '#3c3c44', '#4a3a2c', '#1f2a3a', '#55505e'] as const

const BUILDS: readonly AvatarBuild[] = ['slim', 'average', 'broad']

/**
 * Deterministic appearance from a name — needed for remote players, where every
 * client must draw the same person. Deliberately self-contained (its own tiny
 * FNV hash rather than layout.ts's PRNG) so this module has no scene deps.
 */
export function appearanceFromName(name: string): AvatarAppearance {
  let h = 0x811c9dc5
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  const pick = <T,>(list: readonly T[], shift: number): T =>
    list[(h >>> shift) % list.length] as T

  const accessories: AvatarAccessory[] = []
  if (((h >>> 17) & 3) === 0) accessories.push('santaCap')
  if (((h >>> 21) & 7) === 0) accessories.push('partyGlasses')

  return {
    skin: pick(SKIN_TONES, 0),
    hair: pick(HAIR_COLORS, 3),
    shirt: pick(SHIRT_COLORS, 7),
    trousers: pick(TROUSER_COLORS, 11),
    shoes: '#1b2130',
    build: pick(BUILDS, 14),
    // +-7 cm of natural variation.
    height: AVATAR_BASE_HEIGHT - 0.07 + (((h >>> 24) & 15) / 15) * 0.14,
    accessories,
  }
}

/* ---------------- proportions, in rig-local metres ---------------- */

const FOOT_HEIGHT = HIP_HEIGHT - THIGH_LENGTH - SHIN_LENGTH // ankle height, 0.07
const TORSO_LENGTH = 0.5
const SHOULDER_Y = 0.47 // local to the hips group
const HIP_X = 0.095
const UPPER_ARM = 0.28
const FOREARM = 0.26
const HEAD_RADIUS = 0.115

/** Width multipliers per build — lengths are untouched on purpose. */
const BUILD_WIDTH: Record<AvatarBuild, number> = {
  slim: 0.86,
  average: 1,
  broad: 1.16,
}

type RigGeometries = {
  hips: BoxGeometry
  torso: BoxGeometry
  neck: BoxGeometry
  head: SphereGeometry
  upperArm: BoxGeometry
  forearm: BoxGeometry
  thigh: BoxGeometry
  shin: BoxGeometry
  foot: BoxGeometry
  cap: ConeGeometry
  capBrim: CylinderGeometry
  bobble: BoxGeometry
  glassBar: BoxGeometry
  glassLens: BoxGeometry
  hairCap: BoxGeometry
}

type RigMaterials = {
  skin: MeshStandardMaterial
  shirt: MeshStandardMaterial
  trousers: MeshStandardMaterial
  shoes: MeshStandardMaterial
  hair: MeshStandardMaterial
  capRed: MeshStandardMaterial
  capWhite: MeshStandardMaterial
  glass: MeshStandardMaterial
}

export type AvatarRigHandle = {
  /** Root group; its position is the avatar's feet. */
  group: Group | null
  /** Push a pose. The controller calls this at the end of its own frame
   *  callback, so the body is posed in the same frame it moved. */
  applyPose: (pose: AvatarPose) => void
  /** Uniform scale in force, from `appearance.height`. */
  scale: number
}

export type AvatarRigProps = {
  appearance?: Partial<AvatarAppearance>
  /**
   * Let the rig animate itself. Omit it when something else (the third-person
   * controller) drives the rig through its handle.
   *
   * `speed` is GROUND speed in world m/s; the rig converts to rig-local metres
   * so tall and short avatars both keep their feet planted.
   */
  animation?: { state: AvatarAnimState; speed?: number }
  /** Desync identical rigs in a crowd. Seconds. */
  phaseOffset?: number
  castShadow?: boolean
  /** Rendered at the avatar's feet, inside the root group — name tags, props. */
  children?: ReactNode
  ref?: Ref<AvatarRigHandle>
}

export default function AvatarRig({
  appearance,
  animation,
  phaseOffset = 0,
  castShadow = true,
  children,
  ref,
}: AvatarRigProps) {
  const look: AvatarAppearance = useMemo(
    () => ({ ...DEFAULT_APPEARANCE, ...appearance }),
    [appearance],
  )

  const scale = avatarScaleFor(look)
  const width = BUILD_WIDTH[look.build] ?? 1
  const shoulderX = 0.215 * width

  const wearing = (item: AvatarAccessory): boolean => {
    if (look.accessories.includes(item)) return true
    if (item === 'santaCap') return look.santaCap === true
    return look.partyGlasses === true
  }
  const showCap = wearing('santaCap')
  const showGlasses = wearing('partyGlasses')

  // One set of geometries per rig, shared by both arms and both legs. Created
  // imperatively rather than as <boxGeometry> JSX precisely so they CAN be
  // shared — JSX would build a fresh buffer for every mesh.
  const geo = useMemo<RigGeometries>(
    () => ({
      hips: new BoxGeometry(0.34 * width, 0.18, 0.21 * width),
      torso: new BoxGeometry(0.36 * width, TORSO_LENGTH, 0.22 * width),
      neck: new BoxGeometry(0.1, 0.08, 0.1),
      head: new SphereGeometry(HEAD_RADIUS, 8, 6),
      upperArm: new BoxGeometry(0.098 * width, UPPER_ARM, 0.098 * width),
      forearm: new BoxGeometry(0.085 * width, FOREARM, 0.085 * width),
      thigh: new BoxGeometry(0.14 * width, THIGH_LENGTH, 0.145 * width),
      shin: new BoxGeometry(0.115 * width, SHIN_LENGTH, 0.12 * width),
      foot: new BoxGeometry(0.105, FOOT_HEIGHT, 0.25),
      cap: new ConeGeometry(0.128, 0.24, 8, 1),
      capBrim: new CylinderGeometry(0.134, 0.134, 0.055, 8, 1, true),
      bobble: new BoxGeometry(0.055, 0.055, 0.055),
      glassBar: new BoxGeometry(0.25, 0.042, 0.02),
      glassLens: new BoxGeometry(0.075, 0.055, 0.014),
      hairCap: new BoxGeometry(0.205, 0.07, 0.2),
    }),
    [width],
  )

  const mat = useMemo<RigMaterials>(
    () => ({
      skin: new MeshStandardMaterial({ color: look.skin, roughness: 0.8 }),
      shirt: new MeshStandardMaterial({ color: look.shirt, roughness: 0.75 }),
      trousers: new MeshStandardMaterial({ color: look.trousers, roughness: 0.85 }),
      shoes: new MeshStandardMaterial({ color: look.shoes, roughness: 0.6 }),
      hair: new MeshStandardMaterial({ color: look.hair, roughness: 0.9 }),
      capRed: new MeshStandardMaterial({ color: '#c5253c', roughness: 0.8 }),
      capWhite: new MeshStandardMaterial({ color: '#f2efe6', roughness: 0.9 }),
      glass: new MeshStandardMaterial({
        color: '#1b1f2a',
        roughness: 0.35,
        emissive: '#58d3ff',
        emissiveIntensity: 0.9,
      }),
    }),
    [look.skin, look.shirt, look.trousers, look.shoes, look.hair],
  )

  // three.js does not free GPU buffers for us.
  useEffect(() => {
    const geometries: BufferGeometry[] = Object.values(geo)
    return () => geometries.forEach((g) => g.dispose())
  }, [geo])

  useEffect(() => {
    const materials: Material[] = Object.values(mat)
    return () => materials.forEach((m) => m.dispose())
  }, [mat])

  const root = useRef<Group>(null)
  const hips = useRef<Group>(null)
  const torso = useRef<Group>(null)
  const head = useRef<Group>(null)
  const leftArm = useRef<Group>(null)
  const leftForearm = useRef<Group>(null)
  const rightArm = useRef<Group>(null)
  const rightForearm = useRef<Group>(null)
  const leftThigh = useRef<Group>(null)
  const leftShin = useRef<Group>(null)
  const leftFoot = useRef<Group>(null)
  const rightThigh = useRef<Group>(null)
  const rightShin = useRef<Group>(null)
  const rightFoot = useRef<Group>(null)

  const applyPose = useMemo(() => {
    return (pose: AvatarPose) => {
      if (hips.current) {
        hips.current.position.y = HIP_HEIGHT + pose.hipsOffsetY
        hips.current.rotation.set(-pose.hipsPitch, pose.hipsYaw, -pose.hipsRoll)
      }
      if (torso.current) {
        torso.current.rotation.set(-pose.torsoPitch, pose.torsoYaw, -pose.torsoRoll)
      }
      if (head.current) {
        head.current.rotation.set(-pose.headPitch, pose.headYaw, -pose.headRoll)
      }
      // Limbs hang downward, so +pitch is already "forward"; roll is mirrored
      // because "outward" is -X on the left and +X on the right.
      if (leftArm.current) {
        leftArm.current.rotation.set(pose.leftArmPitch, pose.leftArmYaw, -pose.leftArmRoll)
      }
      if (leftForearm.current) {
        leftForearm.current.rotation.set(pose.leftForearmPitch, 0, -pose.leftForearmRoll)
      }
      if (rightArm.current) {
        rightArm.current.rotation.set(pose.rightArmPitch, pose.rightArmYaw, pose.rightArmRoll)
      }
      if (rightForearm.current) {
        rightForearm.current.rotation.set(pose.rightForearmPitch, 0, pose.rightForearmRoll)
      }
      if (leftThigh.current) {
        leftThigh.current.rotation.set(pose.leftThighPitch, 0, -pose.leftThighRoll)
      }
      if (leftShin.current) leftShin.current.rotation.x = pose.leftShinPitch
      if (leftFoot.current) leftFoot.current.rotation.x = pose.leftFootPitch
      if (rightThigh.current) {
        rightThigh.current.rotation.set(pose.rightThighPitch, 0, pose.rightThighRoll)
      }
      if (rightShin.current) rightShin.current.rotation.x = pose.rightShinPitch
      if (rightFoot.current) rightFoot.current.rotation.x = pose.rightFootPitch
    }
  }, [])

  useImperativeHandle(
    ref,
    () => ({ group: root.current, applyPose, scale }),
    [applyPose, scale],
  )

  // Self-animation path, for rigs nobody else is driving (remote players, NPCs).
  // Mount-only: the animator carries its own state across prop changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const animator = useMemo(() => createAnimator(animation?.state ?? 'idle'), [])
  const selfPose = useMemo(() => createPose(), [])

  // Put the rig in a sane pose immediately, so frame 1 is never the bind pose.
  useEffect(() => {
    applyPose(idlePose(phaseOffset, selfPose))
  }, [applyPose, phaseOffset, selfPose])

  useFrame((state, rawDelta) => {
    if (!animation) return
    const dt = Math.min(rawDelta, 0.05)
    // World m/s -> rig-local m/s, so a 1.5 m and a 1.9 m avatar walking at the
    // same ground speed both plant their feet correctly.
    const localSpeed = (animation.speed ?? 0) / scale
    applyPose(
      updateAnimator(
        animator,
        animation.state,
        localSpeed,
        dt,
        state.clock.elapsedTime + phaseOffset,
      ),
    )
  })

  return (
    <group ref={root} scale={scale}>
      <group ref={hips} position={[0, HIP_HEIGHT, 0]}>
        <mesh
          geometry={geo.hips}
          material={mat.trousers}
          position={[0, 0.03, 0]}
          castShadow={castShadow}
        />

        {/* ----- upper body ----- */}
        <group ref={torso}>
          <mesh
            geometry={geo.torso}
            material={mat.shirt}
            position={[0, TORSO_LENGTH / 2 + 0.03, 0]}
            castShadow={castShadow}
          />

          <group ref={head} position={[0, TORSO_LENGTH + 0.04, 0]}>
            <mesh geometry={geo.neck} material={mat.skin} position={[0, 0.02, 0]} />
            <mesh
              geometry={geo.head}
              material={mat.skin}
              position={[0, 0.06 + HEAD_RADIUS, 0]}
              castShadow={castShadow}
            />

            {showCap ? (
              <group position={[0, 0.06 + HEAD_RADIUS, 0]}>
                <mesh geometry={geo.capBrim} material={mat.capWhite} position={[0, 0.072, 0]} />
                {/* Tilted so the bobble flops to one side — reads as cloth. */}
                <group rotation={[0.26, 0, -0.16]}>
                  <mesh geometry={geo.cap} material={mat.capRed} position={[0, 0.21, 0]} />
                  <mesh geometry={geo.bobble} material={mat.capWhite} position={[0, 0.34, 0]} />
                </group>
              </group>
            ) : (
              <mesh
                geometry={geo.hairCap}
                material={mat.hair}
                position={[0, 0.08 + HEAD_RADIUS * 1.4, 0]}
              />
            )}

            {showGlasses ? (
              <group position={[0, 0.07 + HEAD_RADIUS, -HEAD_RADIUS * 0.86]}>
                <mesh geometry={geo.glassBar} material={mat.glass} />
                <mesh geometry={geo.glassLens} material={mat.glass} position={[-0.062, 0, -0.008]} />
                <mesh geometry={geo.glassLens} material={mat.glass} position={[0.062, 0, -0.008]} />
              </group>
            ) : null}
          </group>

          {/* ----- arms. Shoulders sit on the torso so they follow its twist. ----- */}
          <group ref={leftArm} position={[-shoulderX, SHOULDER_Y, 0]}>
            <mesh
              geometry={geo.upperArm}
              material={mat.shirt}
              position={[0, -UPPER_ARM / 2, 0]}
              castShadow={castShadow}
            />
            <group ref={leftForearm} position={[0, -UPPER_ARM, 0]}>
              <mesh geometry={geo.forearm} material={mat.skin} position={[0, -FOREARM / 2, 0]} />
            </group>
          </group>

          <group ref={rightArm} position={[shoulderX, SHOULDER_Y, 0]}>
            <mesh
              geometry={geo.upperArm}
              material={mat.shirt}
              position={[0, -UPPER_ARM / 2, 0]}
              castShadow={castShadow}
            />
            <group ref={rightForearm} position={[0, -UPPER_ARM, 0]}>
              <mesh geometry={geo.forearm} material={mat.skin} position={[0, -FOREARM / 2, 0]} />
            </group>
          </group>
        </group>

        {/* ----- legs. Children of the hips, so the body bob carries them. ----- */}
        <group ref={leftThigh} position={[-HIP_X, 0, 0]}>
          <mesh
            geometry={geo.thigh}
            material={mat.trousers}
            position={[0, -THIGH_LENGTH / 2, 0]}
            castShadow={castShadow}
          />
          <group ref={leftShin} position={[0, -THIGH_LENGTH, 0]}>
            <mesh
              geometry={geo.shin}
              material={mat.trousers}
              position={[0, -SHIN_LENGTH / 2, 0]}
              castShadow={castShadow}
            />
            <group ref={leftFoot} position={[0, -SHIN_LENGTH, 0]}>
              <mesh
                geometry={geo.foot}
                material={mat.shoes}
                position={[0, -FOOT_HEIGHT / 2, -0.055]}
              />
            </group>
          </group>
        </group>

        <group ref={rightThigh} position={[HIP_X, 0, 0]}>
          <mesh
            geometry={geo.thigh}
            material={mat.trousers}
            position={[0, -THIGH_LENGTH / 2, 0]}
            castShadow={castShadow}
          />
          <group ref={rightShin} position={[0, -THIGH_LENGTH, 0]}>
            <mesh
              geometry={geo.shin}
              material={mat.trousers}
              position={[0, -SHIN_LENGTH / 2, 0]}
              castShadow={castShadow}
            />
            <group ref={rightFoot} position={[0, -SHIN_LENGTH, 0]}>
              <mesh
                geometry={geo.foot}
                material={mat.shoes}
                position={[0, -FOOT_HEIGHT / 2, -0.055]}
              />
            </group>
          </group>
        </group>
      </group>

      {children}
    </group>
  )
}

/**
 * Two hand-picked presets for the "choose your avatar" screen. Kept here so the
 * picker and the world always agree about what each option looks like.
 */
export const AVATAR_PRESETS: { id: string; label: string; appearance: AvatarAppearance }[] = [
  {
    id: 'ravi',
    label: 'Ravi',
    appearance: {
      skin: '#8d5a3b',
      hair: '#17100b',
      shirt: '#e8e2d4',
      trousers: '#2b3346',
      shoes: '#1b2130',
      build: 'average',
      height: 1.74,
      accessories: ['partyGlasses'],
    },
  },
  {
    id: 'meera',
    label: 'Meera',
    appearance: {
      skin: '#c08b5e',
      hair: '#241812',
      shirt: '#e04f6a',
      trousers: '#3c3c44',
      shoes: '#2a2230',
      build: 'slim',
      height: 1.63,
      accessories: ['santaCap'],
    },
  },
]
