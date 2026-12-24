/**
 * Mounts the held-food layer (heldLayer.ts) in the scene. At the scene ROOT:
 * the layer works in world metres, taking each body's own group matrix.
 */
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { ROOM_CAPACITY } from '../../net/protocol'
import { pruneBodies } from '../people/handBone'
import { expireRemoteFood } from './foodNet'
import { HeldFoodLayer } from './heldLayer'

export default function HeldFood({ night = 0 }: { night?: number }) {
  // Everyone in the room plus the visitor.
  const layer = useMemo(() => new HeldFoodLayer(ROOM_CAPACITY + 1), [])
  const housekeeping = useRef(0)

  useEffect(() => {
    layer.attach()
    return () => layer.dispose()
  }, [layer])

  useEffect(() => {
    layer.setNight(night)
  }, [layer, night])

  useFrame((_, delta) => {
    const now = performance.now()
    housekeeping.current += delta
    if (housekeeping.current > 1) {
      housekeeping.current = 0
      expireRemoteFood(now)
      pruneBodies(15_000)
    }
    layer.sync(now)
    layer.frame(now)
  })

  return <primitive object={layer.group} />
}
