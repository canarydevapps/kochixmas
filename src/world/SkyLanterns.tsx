import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import type { Group } from 'three'
import { createRng } from './layout'

const COUNT = 46
const CEILING = 120

/** Paper lanterns drifting up off the waterfront. */
export default function SkyLanterns() {
  const groupRef = useRef<Group>(null)

  const lanterns = useMemo(() => {
    const rng = createRng(2027)
    return Array.from({ length: COUNT }, (_, i) => ({
      key: `lantern-${i}`,
      x: (rng() - 0.5) * 220,
      z: 10 - rng() * 120,
      y: rng() * CEILING,
      speed: 2.2 + rng() * 2.6,
      drift: (rng() - 0.5) * 0.9,
      scale: 0.5 + rng() * 0.5,
      phase: rng() * Math.PI * 2,
    }))
  }, [])

  // One frame subscription drives all of them.
  useFrame((state, rawDelta) => {
    const group = groupRef.current
    if (!group) return
    const delta = Math.min(rawDelta, 0.05)

    group.children.forEach((child, i) => {
      const spec = lanterns[i]
      if (!spec) return

      child.position.y += spec.speed * delta
      child.position.x += spec.drift * delta
      child.position.z += Math.sin(state.clock.elapsedTime * 0.3 + spec.phase) * 0.1 * delta

      if (child.position.y > CEILING) {
        child.position.set(spec.x, 2, spec.z)
      }
    })
  })

  return (
    <group ref={groupRef}>
      {lanterns.map((lantern) => (
        <mesh
          key={lantern.key}
          position={[lantern.x, lantern.y, lantern.z]}
          scale={lantern.scale}
        >
          <sphereGeometry args={[0.55, 10, 8]} />
          <meshStandardMaterial
            color="#ffdfa0"
            emissive="#ff9b35"
            emissiveIntensity={2.6}
            transparent
            opacity={0.95}
          />
        </mesh>
      ))}
    </group>
  )
}
