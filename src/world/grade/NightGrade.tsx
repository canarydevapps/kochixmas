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
import { useEffect, useMemo } from 'react'
import { NightBloom, type BloomSettings } from './bloom'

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
}

export default function NightGrade({
  night,
  enabled = true,
  overrides,
  onSupport,
}: NightGradeProps) {
  const gl = useThree((state) => state.gl)
  const scene = useThree((state) => state.scene)
  const camera = useThree((state) => state.camera)
  const size = useThree((state) => state.size)
  const dpr = useThree((state) => state.viewport.dpr)

  const bloom = useMemo(() => new NightBloom(gl), [gl])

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
    if (!enabled) {
      gl.setRenderTarget(null)
      gl.render(scene, camera)
      return
    }
    bloom.setNight(night)
    if (overrides) bloom.configure(overrides)
    bloom.render(scene, camera)
  }, 1)

  return null
}
