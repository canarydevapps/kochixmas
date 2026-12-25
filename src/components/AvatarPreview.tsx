import { Canvas, useFrame } from '@react-three/fiber'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { Group } from 'three'
import { supportsWebGL } from '../lib/webgl'
import { appearanceOf, type AvatarPreset } from '../player/avatarPresets'
import AvatarRig from '../world/avatar/AvatarRig'
import { rowAt, type Avatar } from '../world/people/assets'
import { PeopleCrowd } from '../world/people/PeopleCrowd'
import { portraitFor } from '../world/people/portraitCache'
import { cloneAtlas, excerptAvatar } from '../world/people/portraits'
import { usePeople, usePortraits, useWorldDrawn } from '../world/people/usePeople'

/**
 * Who the visitor will be, shown as the actual figure they will walk around
 * in — the same scanned person, texture and motion capture the world draws,
 * through the same renderer — not an illustration of them.
 *
 * Two things live here:
 *
 *   AvatarPreview   ONE live canvas: the chosen person, full height, standing
 *                   and breathing, turning a little from side to side.
 *   PersonPortrait  a still head-and-shoulders picture of a person, as an
 *                   <img>. The picker's grid, the welcome-back card and the
 *                   in-world chip are all these.
 *
 * COST. The picker used to mount a WebGL context per choice. Thirteen people
 * that way would be thirteen contexts beside the world's own, and browsers
 * allow a page about sixteen. So there is exactly one canvas here however many
 * people there are to choose from, holding one figure; everything else is a
 * picture drawn once (see ../world/people/portraits.ts).
 */

type AvatarPreviewProps = {
  preset: AvatarPreset
  /** Let the figure turn from side to side. Off for reduced motion. */
  spin?: boolean
  /** Tailwind sizing for the wrapper. */
  className?: string
}

/** How far the figure turns each way, radians, and how fast. A sway rather
 *  than a turntable: the face is what someone recognises themselves by, and a
 *  full turn spends half its time showing the back of a head. */
const SWAY = 0.75
const SWAY_RATE = 0.65
/** The angle a still figure is parked at. */
const REST_YAW = 0.3

/** Module scope so the rig is not handed a new animation object each render. */
const IDLE = { state: 'idle' } as const

/**
 * The real person. A crowd of one, built from a private copy of the figure
 * that carries only its idle clip — this canvas has its own WebGL context, and
 * it should hold one small pose texture, not the world's whole set.
 */
function RealFigure({ avatar, heightM, spin }: { avatar: Avatar; heightM: number; spin: boolean }) {
  const stage = useMemo(() => {
    const excerpt = excerptAvatar(avatar, 'idle', 'all', cloneAtlas(avatar))
    if (excerpt === null) return null
    const crowd = new PeopleCrowd({ avatars: [excerpt.avatar], clipNames: ['idle'] }, 1)
    return { crowd, excerpt }
  }, [avatar])

  useEffect(() => {
    if (stage === null) return
    return () => {
      stage.crowd.dispose()
      stage.excerpt.dispose()
    }
  }, [stage])

  const time = useRef(0)
  useFrame((_state, delta) => {
    if (stage === null) return
    // Clamped: the panel can sit behind a stalled world frame for a while.
    time.current += Math.min(delta, 0.1)
    const yaw = spin ? Math.sin(time.current * SWAY_RATE) * SWAY : REST_YAW
    stage.crowd.begin()
    stage.crowd.add(
      0,
      0,
      0,
      0,
      yaw,
      // Drawn at the height they will stand in the world, so a child is
      // visibly a child here too.
      heightM / avatar.height,
      rowAt(stage.excerpt.clip, time.current),
    )
    stage.crowd.end()
  })

  if (stage === null) return null
  // A primitive: React neither builds nor disposes it, the effect above does.
  return <primitive object={stage.crowd.group} />
}

/**
 * The code-built body: what the visitor is in the world when the real figures
 * could not be loaded, so it is what the preview shows in that case too.
 */
function BuiltFigure({ preset, spin }: { preset: AvatarPreset; spin: boolean }) {
  const group = useRef<Group>(null)
  /*
   * Memoised, and it has to be. `appearanceOf` returns a fresh object, the rig
   * rebuilds its whole body when `appearance` changes identity, and the entry
   * panel re-renders once a second for the countdown -- so without this the
   * figure was torn down and rebuilt (geometry, buffers, a new frame in a
   * second WebGL context) every second for as long as the picker was on
   * screen. Measured as a stall of 100-680 ms once a second.
   */
  const appearance = useMemo(() => appearanceOf(preset), [preset])
  const time = useRef(0)

  useFrame((_state, delta) => {
    if (group.current === null) return
    time.current += Math.min(delta, 0.1)
    // The rig faces -Z and this camera sits on +Z, hence the half turn.
    group.current.rotation.y =
      Math.PI + (spin ? Math.sin(time.current * SWAY_RATE) * SWAY : REST_YAW)
  })

  return (
    <group ref={group} rotation-y={Math.PI + REST_YAW}>
      {/* No scale here: the rig scales itself from appearance.height/build. */}
      <AvatarRig
        appearance={appearance}
        // 'idle' gives a breathing, weight-shifting stand rather than a
        // mannequin, which is most of what sells it as a person.
        animation={IDLE}
        castShadow={false}
      />
    </group>
  )
}

/**
 * Flat stand-in: a stack of the preset's own colours. Shown where a picture of
 * the person is not available — while the figures load, with no GPU, or when
 * they failed to load.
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

/**
 * A still picture of one person: their real head and shoulders. Decorative on
 * its own (`aria-hidden`) — whatever it sits in carries the name.
 */
export function PersonPortrait({
  preset,
  className = 'h-9 w-9',
}: {
  preset: AvatarPreset
  className?: string
}) {
  const portraits = usePortraits()
  const url = portraitFor(portraits, preset.id)
  if (url === undefined) {
    // No picture COMING (no WebGL2, figures failed): the code-built stand-in,
    // which is what this visitor is drawn as in the world in that case.
    if (portraits === 'failed') return <AvatarSwatch preset={preset} className={className} />
    // Still being drawn (first visit only: later visits show the kept picture
    // on the first paint). A neutral shimmer, never a made-up face that reads
    // as somebody else.
    return (
      <span
        aria-hidden="true"
        className={`relative block shrink-0 overflow-hidden rounded-full border border-white/20 bg-white/10 motion-safe:animate-pulse ${className}`}
      />
    )
  }

  return (
    <span
      aria-hidden="true"
      className={`relative block shrink-0 overflow-hidden rounded-full border border-white/20 bg-slate-700/70 ${className}`}
    >
      <img
        src={url}
        alt=""
        draggable={false}
        className="absolute inset-0 h-full w-full object-cover"
      />
    </span>
  )
}

/*
 * Memoised: the parent re-renders on the HUD's once-a-second tick, and every
 * prop here is stable across it. Re-rendering a `<Canvas>` re-reconciles its
 * whole scene and, in 'demand' mode, draws a frame -- neither of which a
 * parked figure needs.
 */
export default memo(AvatarPreview)

function AvatarPreview({ preset, spin = true, className = 'h-40 w-28' }: AvatarPreviewProps) {
  // Checked once: a device does not grow a GPU mid-session.
  const [canRender3D] = useState(supportsWebGL)
  const people = usePeople()
  // The preview's own canvas waits for the world's first frame: see useWorldDrawn.
  const worldDrawn = useWorldDrawn()
  const waiting = people === null || !worldDrawn

  // No GPU, or the figures are still on their way: a flat stand-in, in the
  // same box, so the panel does not jump when the real one arrives.
  if (!canRender3D || waiting) {
    return (
      <div
        className={`flex items-center justify-center ${waiting && canRender3D ? 'motion-safe:animate-pulse' : ''} ${className}`}
      >
        <AvatarSwatch preset={preset} className="h-12 w-12" />
      </div>
    )
  }

  const avatar =
    people === 'failed' ? undefined : people.avatars.find((entry) => entry.id === preset.person)

  return (
    <div className={className}>
      <Canvas
        // Capped at 2: this is a 110px-wide figure, and the world canvas should
        // get the pixel budget. Below 2 a face this small is a smudge.
        dpr={[1, 2]}
        // 'demand' with nothing calling invalidate() renders exactly one frame,
        // which is what a parked preview needs.
        frameloop={spin ? 'always' : 'demand'}
        gl={{ antialias: true, powerPreference: 'low-power' }}
        // The real figures face +Z, so the camera sits on +Z to see a face.
        // Distance and fov are paired to frame ~2 m of height: tan(17°) * 3.3.
        camera={{ position: [0, 0.05, 3.3], fov: 34, near: 0.1, far: 14 }}
      >
        <ambientLight intensity={1.35} />
        {/* Key light, over the camera's shoulder — this is the one that reads. */}
        <directionalLight position={[1.9, 3.1, 3.0]} intensity={2.0} />
        {/* Warm rim from behind, so the silhouette separates from the panel. */}
        <directionalLight position={[-1.8, 1.2, -1.6]} intensity={0.7} color="#ffb870" />
        {/*
          Both figures stand with their origin between their feet, but R3F aims
          the default camera at the world origin — so drop the body by just over
          half its height and the camera frames it from the ankles up.
        */}
        <group position={[0, -preset.heightM * 0.52, 0]}>
          {avatar !== undefined ? (
            // Keyed by person: a different person is a different figure, not
            // the same one re-dressed.
            <RealFigure key={avatar.id} avatar={avatar} heightM={preset.heightM} spin={spin} />
          ) : (
            <BuiltFigure preset={preset} spin={spin} />
          )}
        </group>
      </Canvas>
    </div>
  )
}
