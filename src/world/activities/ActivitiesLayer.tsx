/**
 * The 3D half of the player activities, mounted once in Scene (no transform:
 * everything here is in world metres, the frame `localPose` uses).
 *
 *   ResolutionStars  the stars players hang on the rain tree
 *   ResolutionBoard  the sign by the tree showing the latest resolutions
 *   WishBox          the box on the south bank facing the Pappanji
 *
 * plus the one frame-loop that ties both to midnight. It samples the Pappanji's
 * own sequence clock (`liveSequenceSeconds`, server time, `?seq=` aware):
 *   - at T-0 the stars light, and stay lit (also lit on load after midnight);
 *   - at T+SLIP_BURN_T the box's slips fly into the fire, every time the
 *     sequence passes that point (the real night and each hourly replay).
 *
 * The DOM half (prompts, panels, the "Let it go" moment) is
 * src/components/activities/ActivitiesOverlay.tsx.
 */

import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'

import { EVENT } from '../../event'
import { serverNow } from '../../net/serverClock'
import { IDLE_T, liveSequenceSeconds } from '../pappanji/midnightSequence'
import { SLIP_BURN_T, crossed, reachedMoment } from './midnight'
import ResolutionBoard from './ResolutionBoard'
import ResolutionStars from './ResolutionStars'
import { activityState, burnSlips, lightStars } from './store'
import WishBox from './WishBox'

function MidnightTicker() {
  const previous = useRef(IDLE_T)
  useFrame(() => {
    const t = liveSequenceSeconds()
    const before = previous.current
    previous.current = t
    if (!activityState.lit) {
      if (reachedMoment(t)) lightStars(t < 30)
      else if (serverNow() >= EVENT.target.getTime()) lightStars(false)
    }
    if (crossed(before, t, SLIP_BURN_T)) burnSlips(serverNow())
  })
  return null
}

export default function ActivitiesLayer({ night, inWorld }: { night: number; inWorld: boolean }) {
  return (
    <>
      <MidnightTicker />
      <ResolutionStars night={night} inWorld={inWorld} />
      <ResolutionBoard night={night} />
      <WishBox night={night} />
    </>
  )
}
