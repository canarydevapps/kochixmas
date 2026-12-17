import { useFrame } from '@react-three/fiber'
import { useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import type { ReactNode, Ref } from 'react'
import type { Group } from 'three'
import PlayerBody, { bodyScaleFor } from './body/PlayerBody'
import type { PlayerBodyHandle } from './body/PlayerBody'
import type { JointMap } from './body/skeleton'
import { outfitFromAppearance } from './body/appearance'
import type { AvatarAppearance } from './body/appearance'
import { DEFAULT_APPEARANCE } from './body/appearance'
import { createAnimator, createPose, idlePose, updateAnimator } from './animations'
import type { AvatarAnimState, AvatarPose } from './animations'

/**
 * The avatar, as the rest of the app knows it.
 *
 * The body itself is `body/PlayerBody`, built from `body/parts`; the look comes
 * in as the flat `AvatarAppearance` record the entry panel, the stored profile
 * and the picker already speak. This component is the join between the two,
 * plus a self-animating path for rigs nobody else is driving (the picker's
 * previews, and any NPC that wants a full-detail body).
 *
 * The third-person controller does NOT use that path: it drives the body
 * through the handle, so the pose and the position come from one frame.
 */

export type {
  AvatarAccessory,
  AvatarAppearance,
  AvatarBuild,
} from './body/appearance'
export {
  AVATAR_BASE_HEIGHT,
  DEFAULT_APPEARANCE,
  SHIRT_COLORS,
  TROUSER_COLORS,
  appearanceFromName,
  outfitFromAppearance,
} from './body/appearance'
export { HAIR_COLORS, SKIN_TONES } from './body/wardrobe'
export type { JointMap, JointName } from './body/skeleton'
export { measureBody } from './body/parts'

/** Uniform scale the body is drawn at. The controller needs this too: stride
 *  lengths are in rig-local metres, so world speed must be divided by it. */
export function avatarScaleFor(appearance: Pick<AvatarAppearance, 'height'>): number {
  return bodyScaleFor(appearance.height)
}

export type AvatarRigHandle = {
  /** Root group; its position is the avatar's feet. */
  group: Group | null
  /** Push a pose. The controller calls this at the end of its own frame
   *  callback, so the body is posed in the same frame it moved. */
  applyPose: (pose: AvatarPose) => void
  /** Uniform scale in force, from `appearance.height`. */
  scale: number
  /** Draw calls and triangles this body costs. */
  meshCount: number
  triangleCount: number
  /**
   * The live joint groups, for anything that needs to ride the body: a first
   * person camera on `head`, a held prop on `rightHand`. Read their world
   * matrices after the pose has been applied for the frame; do not reparent.
   */
  joints: JointMap | null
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
  /** Desync identical rigs. Seconds. */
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
  const outfit = useMemo(() => outfitFromAppearance(look), [look])
  const body = useRef<PlayerBodyHandle>(null)
  const scale = avatarScaleFor(look)

  useImperativeHandle(
    ref,
    () => ({
      group: body.current?.group ?? null,
      applyPose: (pose: AvatarPose) => body.current?.applyPose(pose),
      scale,
      meshCount: body.current?.meshCount ?? 0,
      triangleCount: body.current?.triangleCount ?? 0,
      joints: body.current?.joints ?? null,
    }),
    [scale],
  )

  // Mount-only: the animator carries its own state across prop changes, so a
  // change of outfit must not restart the walk cycle.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const animator = useMemo(() => createAnimator(animation?.state ?? 'idle'), [])
  const selfPose = useMemo(() => createPose(), [])

  // Put the body in a sane pose immediately, so frame 1 is never the bind pose.
  useEffect(() => {
    body.current?.applyPose(idlePose(phaseOffset, selfPose))
  }, [outfit, phaseOffset, selfPose])

  useFrame((state, rawDelta) => {
    if (!animation) return
    const dt = Math.min(rawDelta, 0.05)
    // World m/s -> rig-local m/s, so a 1.5 m and a 1.9 m avatar walking at the
    // same ground speed both plant their feet correctly.
    const localSpeed = (animation.speed ?? 0) / scale
    body.current?.applyPose(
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
    <PlayerBody ref={body} outfit={outfit} castShadow={castShadow}>
      {children}
    </PlayerBody>
  )
}
