import { Canvas, useFrame } from '@react-three/fiber'
import { useRef, useState } from 'react'
import type { Group } from 'three'
import { supportsWebGL } from '../lib/webgl'
import { appearanceOf, type AvatarPreset } from '../player/avatarPresets'
import AvatarRig from '../world/avatar/AvatarRig'

/**
 * One preset, shown as the actual 3D body the visitor will walk around in —
 * not an illustration of it. WHY: a painted thumbnail that disagrees with the
 * rig is worse than no thumbnail, and the rig is cheap enough to just render.
 *
 * COST: this mounts a second (and third) WebGL context beside the world canvas,
 * so everything here is dialled down — dpr pinned low, shadows off, three
 * lights, and the frame loop stops entirely when nothing is turning.
 */

type AvatarPreviewProps = {
  preset: AvatarPreset
  /** Slowly turn the figure so the visitor can judge it from every side. */
  spin?: boolean
  /** Tailwind sizing for the wrapper. */
  className?: string
}

/** Radians per second. Slow enough to read, fast enough to show the back. */
const SPIN_RATE = 0.5

function Turntable({ preset, spin }: { preset: AvatarPreset; spin: boolean }) {
  const group = useRef<Group>(null)

  useFrame((_state, delta) => {
    if (!spin || group.current === null) return
    group.current.rotation.y += delta * SPIN_RATE
  })

  // The rig's origin is between its feet, but R3F aims the default camera at
  // the world origin — so drop the body by just over half its height and the
  // camera frames it from the ankles up, whatever the preset's height.
  return (
    <group position={[0, -preset.heightM * 0.52, 0]}>
      {/* No scale here: the rig scales itself from appearance.height/build. */}
      <group ref={group}>
        <AvatarRig
          appearance={appearanceOf(preset)}
          // 'idle' gives a breathing, weight-shifting stand rather than a
          // mannequin, which is most of what sells it as a person.
          animation={{ state: 'idle' }}
          castShadow={false}
        />
      </group>
    </group>
  )
}

/**
 * Flat stand-in: a stack of the preset's own colours. Used where a GPU is not
 * available, and as the small thumbnail on the returning-visitor card, where a
 * whole WebGL context for a 28px disc would be absurd.
 */
export function AvatarSwatch({
  preset,
  className = 'h-9 w-9',
}: {
  preset: AvatarPreset
  className?: string
}) {
  return (
    <span
      aria-hidden="true"
      className={`relative block shrink-0 overflow-hidden rounded-full border border-white/20 ${className}`}
      style={{ background: preset.lower }}
    >
      {/* shirt */}
      <span
        className="absolute inset-x-0 bottom-0 block h-[58%]"
        style={{ background: preset.shirt }}
      />
      {/* head */}
      <span
        className="absolute top-[14%] left-1/2 block h-[38%] w-[38%] -translate-x-1/2 rounded-full"
        style={{ background: preset.skin }}
      />
      {/* hair */}
      <span
        className="absolute top-[10%] left-1/2 block h-[20%] w-[42%] -translate-x-1/2 rounded-t-full"
        style={{ background: preset.hair }}
      />
    </span>
  )
}

export default function AvatarPreview({
  preset,
  spin = true,
  className = 'h-40 w-24',
}: AvatarPreviewProps) {
  // Checked once: a device does not grow a GPU mid-session.
  const [canRender3D] = useState(supportsWebGL)

  if (!canRender3D) {
    return (
      <div className={`flex items-center justify-center ${className}`}>
        <AvatarSwatch preset={preset} className="h-12 w-12" />
      </div>
    )
  }

  return (
    <div className={className}>
      <Canvas
        // Pinned to 1: this is a 96px-wide figure, and the world canvas should
        // get the pixel budget.
        dpr={1}
        // 'demand' with nothing calling invalidate() renders exactly one frame,
        // which is what a parked preview needs.
        frameloop={spin ? 'always' : 'demand'}
        gl={{ antialias: true, powerPreference: 'low-power' }}
        // The rig faces -Z, so the camera has to sit on -Z to see its face.
        // Distance and fov are paired to frame ~2 m of height: tan(17°) * 3.3.
        camera={{ position: [0, 0.05, -3.3], fov: 34, near: 0.1, far: 14 }}
      >
        <ambientLight intensity={0.75} />
        {/* Key light, over the camera's shoulder — this is the one that reads. */}
        <directionalLight position={[1.9, 3.1, -3.0]} intensity={2.1} />
        {/* Warm rim from behind, so the silhouette separates from the panel. */}
        <directionalLight position={[-1.8, 1.2, 1.6]} intensity={0.85} color="#ffb870" />
        <Turntable preset={preset} spin={spin} />
      </Canvas>
    </div>
  )
}
