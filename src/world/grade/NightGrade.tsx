/**
 * Mounts the night bloom and grade into the react-three-fiber render loop.
 *
 * HOW TO USE IT. One line, anywhere inside the `<Canvas>` -- in `Scene.tsx`,
 * alongside the lights:
 *
 *     <NightGrade night={daylight.nightFactor} />
 *
 * It renders nothing of its own. It takes over the render loop (`useFrame`
 * with a positive priority, which is react-three-fiber's documented way of
 * saying "I will do the drawing"), runs the scene through `NightBloom`, and
 * puts the graded result on the canvas. Remove the line and the loop goes back
 * to exactly what it was.
 *
 * ONLY ONE THING IN THE APP MAY DO THIS. A positive `useFrame` priority
 * suppresses react-three-fiber's automatic render for the whole canvas, so a
 * second pass claiming the loop would mean one of them silently never draws.
 * If post-processing grows past bloom, it belongs inside `NightBloom`'s chain,
 * not in a second component.
 */

import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { NightBloom, type BloomSettings } from './bloom'
import { ShaderWarmup } from './shaderWarmup'

export type NightGradeProps = {
  /**
   * 0 = full daylight, 1 = full night. Pass `daylight.nightFactor` straight
   * through -- the whole look is keyed to it, and below 0.04 the pass turns
   * itself off and the frame is identical to one without this component.
   */
  night: number
  /**
   * Set false to bypass the pass entirely while leaving it mounted -- for an
   * A/B, or for a quality setting. Rendering still works; it just goes
   * straight to the canvas.
   */
  enabled?: boolean
  /** Fine-tuning on top of the night curve. Mostly for previews. */
  overrides?: Partial<BloomSettings>
  /**
   * Called once with whether the device can run the pass at all, so the
   * caller can say so rather than leaving a flat night unexplained.
   */
  onSupport?: (supported: boolean) => void
  /**
   * Called once, when the first frame of the world has reached the screen
   * (see FRAMES_BEFORE_ANNOUNCING). Until then the canvas is empty -- the scene's shader programs are still
   * compiling in the background (see `shaderWarmup.ts`) -- so this is the
   * moment a caller can take down whatever it was showing in the meantime.
   */
  onFirstFrame?: () => void
  /**
   * Run the chain even below the night threshold, so a fixed look switching
   * from day to evening never changes the program set (see
   * `NightBloom.keepChain`). On by default: the looks are fixed presets now.
   */
  keepChain?: boolean
}

/**
 * How many frames to draw before telling the caller the world is on screen.
 *
 * Not one, because drawing a frame and SHOWING it are different moments. The
 * first frame carries every vertex buffer and texture in the world, and the
 * GPU takes a while to get through them -- 2 s measured on a quiet Intel UHD
 * laptop, 10 s on a busy one -- during which the browser holds further frames
 * back. By the third frame the first has been presented, so a caller that
 * takes its placeholder down on this never uncovers an empty canvas.
 */
const FRAMES_BEFORE_ANNOUNCING = 3

export default function NightGrade({
  night,
  enabled = true,
  overrides,
  onSupport,
  onFirstFrame,
  keepChain = true,
}: NightGradeProps) {
  const gl = useThree((state) => state.gl)
  const scene = useThree((state) => state.scene)
  const camera = useThree((state) => state.camera)
  const size = useThree((state) => state.size)
  const dpr = useThree((state) => state.viewport.dpr)

  const bloom = useMemo(() => new NightBloom(gl), [gl])
  const warmup = useMemo(() => new ShaderWarmup(gl, 'world'), [gl])
  const drawn = useRef(0)
  const appliedNight = useRef(Number.NaN)
  useEffect(() => {
    bloom.keepChain = keepChain
    appliedNight.current = Number.NaN // re-derive the settings next frame
  }, [bloom, keepChain])
  // Held in a ref so a caller passing a new function does not re-subscribe
  // the frame callback; written in an effect, never during render.
  const onFirstFrameRef = useRef(onFirstFrame)
  useEffect(() => {
    onFirstFrameRef.current = onFirstFrame
  }, [onFirstFrame])

  useEffect(() => {
    onSupport?.(bloom.supported)
  }, [bloom, onSupport])

  // The targets are the largest thing this module owns -- a full-size
  // half-float colour buffer. Losing the renderer or unmounting has to free
  // them; three will not.
  useEffect(() => () => bloom.dispose(), [bloom])

  useEffect(() => {
    bloom.setSize(size.width, size.height, dpr)
  }, [bloom, size.width, size.height, dpr])

  /*
   * Priority 1: this callback now owns the frame. It runs after every
   * priority-0 `useFrame` in the app, so everything that animates a uniform or
   * moves a body has already done so for this frame -- which is what we want,
   * since we are about to draw it.
   */
  useFrame(() => {
    /*
     * The look is a fixed preset (../look.ts), so `night` changes a couple of
     * times a day at most: build the settings when it does, not every frame
     * (settingsForNight allocates). Every preset keeps the chain on, so the
     * program set never changes under a running world.
     */
    if (enabled && (night !== appliedNight.current || overrides)) {
      appliedNight.current = night
      bloom.setNight(night)
      if (overrides) bloom.configure(overrides)
    }

    /*
     * Nothing is drawn until the programs it needs exist. `prepare` hands any
     * object it has not seen before to the driver to compile in the background
     * and says whether the frame can go ahead; see `shaderWarmup.ts` for the
     * 22-85 second freeze this replaces.
     */
    const drawable = warmup.prepare(scene, (root) =>
      bloom.compile(scene, camera, root, !enabled),
    )
    if (!drawable) return

    try {
      if (!enabled) {
        gl.setRenderTarget(null)
        gl.render(scene, camera)
      } else {
        bloom.render(scene, camera)
      }
    } finally {
      warmup.release()
    }

    if (drawn.current < FRAMES_BEFORE_ANNOUNCING) {
      // Beside `world:shaders-start` / `-ready`, for reading the load back.
      if (drawn.current === 0) performance.mark('world:first-frame')
      drawn.current++
      if (drawn.current === FRAMES_BEFORE_ANNOUNCING) onFirstFrameRef.current?.()
    }
  }, 1)

  return null
}
