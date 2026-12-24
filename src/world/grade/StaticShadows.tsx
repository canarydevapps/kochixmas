/**
 * The sun's shadow map, drawn when it can have changed instead of every frame.
 *
 * WHY THIS IS SAFE NOW. The look is a fixed preset (see ../look.ts): the key
 * light stands still for as long as the page is open, bar the one switch at
 * 19:00. Nearly everything that casts into its map is architecture -- the
 * tree, stalls, the stage, the bridge, the park -- and stands still too. So
 * re-rendering the whole map every frame, which three does by default, was
 * redrawing the same picture: measured earlier at ~4-5 ms of GPU and ~45 draw
 * calls a frame on the Intel UHD laptop.
 *
 * WHEN IT IS DRAWN
 *   - on the first frames, while the world is still mounting;
 *   - whenever the look changes (the key passed in is the preset object);
 *   - every REFRESH_MS after that, to pick up the few slow changes: a
 *     component that mounts late, the Pappanji burning down, the palms'
 *     sway. One extra shadow pass every couple of seconds is noise; one every
 *     frame was the cost.
 *
 * WHAT MUST NOT CAST. Anything that walks: a shadow drawn into a map that is
 * refreshed every two seconds stays behind and then jumps. The player's own
 * figure, remote players, the DJ and the stage performers have castShadow off
 * for that reason; the crowd never cast (its figures carry contact-shadow
 * discs instead).
 *
 * `?nofix=staticshadows` puts three's every-frame shadow pass back, for an A/B.
 */

import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { fixDisabled } from '../perf/switches'
import { ShadowSchedule } from './shadowSchedule'

export default function StaticShadows({ lookKey }: { lookKey: unknown }) {
  const gl = useThree((state) => state.gl)
  const off = useMemo(() => fixDisabled('staticshadows'), [])
  const schedule = useMemo(() => new ShadowSchedule(), [])

  useEffect(() => {
    if (off) return
    const shadowMap = gl.shadowMap
    const previous = shadowMap.autoUpdate
    shadowMap.autoUpdate = false
    shadowMap.needsUpdate = true
    return () => {
      shadowMap.autoUpdate = previous
    }
  }, [gl, off])

  // Priority 0, so it runs before NightGrade (priority 1) draws the frame.
  useFrame(() => {
    if (off) return
    if (schedule.due(performance.now(), lookKey)) gl.shadowMap.needsUpdate = true
  })

  return null
}
