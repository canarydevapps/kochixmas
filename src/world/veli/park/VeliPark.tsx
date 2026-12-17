import { useMemo } from 'react'
import ParkFurniture from './ParkFurniture'
import PlayEquipment from './PlayEquipment'
import { activityAt } from './playZones'

/**
 * The children's park on the east side of the great rain tree at Veli Ground.
 *
 * MOUNTING: every coordinate in here is already in surveyed world metres
 * (origin = Parade Ground centre, +x east, +z south, y = 0 ground), so this
 * must be mounted WITHOUT a transform:
 *
 *   <VeliPark night={daylight.nightFactor} phase={phase} />
 *
 * Wrapping it in a positioned group would move the park off the surveyed
 * ground and away from the zones `playZones` publishes to the crowd.
 *
 * TOTAL DRAW CALLS: 13 near, 11 beyond 650 m (see PlayEquipment and
 * ParkFurniture). Per-frame CPU: about 15 instance matrices, and nothing at
 * all beyond 320 m.
 *
 * NIGHT: the park carries no three.js lights of its own, so `night` also
 * drives a warm emissive floor on every surface — the wash the lamp posts
 * would throw if they were real. Without it the whole park goes to near-black
 * after dusk. See LAMP_WASH_COLOR in both child modules.
 */
type VeliParkProps = {
  /** 0 = daylight, 1 = night. Drives the lamps and festoons. */
  night: number
  /**
   * 0..1, how far into the evening it is. The park is thick with families
   * early on and quietens as midnight comes; this drives both how many swings
   * are occupied and how hard they are being ridden.
   */
  phase: number
}

export default function VeliPark({ night, phase }: VeliParkProps) {
  // One number shared by the renderer and the crowd, so the swings slow down
  // at exactly the rate the children leave.
  const activity = useMemo(() => activityAt(phase), [phase])

  return (
    <group name="veli-park">
      <ParkFurniture night={night} />
      <PlayEquipment activity={activity} night={night} />
    </group>
  )
}
