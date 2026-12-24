/**
 * Sky lanterns in the 3D world: the stand on the walkway and every lantern in
 * the air, in two draw calls.
 *
 * Mount once, inside the Canvas, with NO transform: everything here is in
 * world metres, the frame `localPose` and the room use.
 *
 * Each frame it writes, into one instanced mesh:
 *   1. the three lanterns hanging lit at the stand (its sign);
 *   2. every player lantern in the air (`lanternSky`), the player's own and
 *      everyone else's in the room;
 *   3. at midnight (and on each hourly replay of the Pappanji sequence) the
 *      crowd's lanterns, a pure function of the sequence clock -- so they are
 *      the same on every screen and a late arrival sees them mid-climb.
 * Nothing is allocated per frame and nothing re-renders React.
 */

import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'

import { liveSequenceSeconds } from '../pappanji/midnightSequence'
import { CROWD_LANTERN_COUNT, DISPLAY_LANTERN_COUNT, LANTERN_INSTANCES, LANTERN_STAND } from './config'
import { crowdPoseAt, crowdWindowOpen, emptyPose } from './flight'
import { createLanternMesh, createLanternWriter, createStandMesh, displayPoseAt } from './mesh'
import { lanternSky } from './store'

export default function LanternLayer() {
  const core = useMemo(() => {
    const lanterns = createLanternMesh(LANTERN_INSTANCES)
    return {
      lanterns,
      writer: createLanternWriter(lanterns),
      stand: createStandMesh(LANTERN_STAND.x, LANTERN_STAND.z),
      pose: emptyPose(),
    }
  }, [])

  useEffect(() => {
    return () => {
      core.lanterns.dispose()
      core.stand.dispose()
    }
  }, [core])

  useFrame((frame) => {
    const { writer, pose } = core
    const time = frame.clock.elapsedTime
    writer.begin(time)

    // 1. The display lanterns at the stand.
    for (let i = 0; i < DISPLAY_LANTERN_COUNT; i++) {
      writer.add(displayPoseAt(i, time, LANTERN_STAND.x, LANTERN_STAND.z, pose))
    }

    // 2. Everyone's lanterns.
    lanternSky.forEachPose(Date.now(), pose, writer.add)

    // 3. The crowd's, around the moment.
    const t = liveSequenceSeconds()
    if (crowdWindowOpen(t)) {
      for (let i = 0; i < CROWD_LANTERN_COUNT; i++) {
        if (crowdPoseAt(i, t, pose)) writer.add(pose)
      }
    }

    writer.commit()
  })

  return (
    <>
      <primitive object={core.stand.mesh} />
      <primitive object={core.lanterns.mesh} />
    </>
  )
}
