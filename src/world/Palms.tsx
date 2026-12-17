import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import type { Group } from 'three'
import { PROMENADE_DEPTH, PROMENADE_HEIGHT, createRng } from './layout'

const TRUNK_SEGMENTS = 7
const FROND_COUNT = 9

type PalmProps = {
  lean: number
  phase: number
}

function Palm({ lean, phase }: PalmProps) {
  const crown = useRef<Group>(null)

  useFrame((state) => {
    if (!crown.current) return
    crown.current.rotation.z = lean + Math.sin(state.clock.elapsedTime * 0.7 + phase) * 0.035
  })

  const segments = useMemo(
    () =>
      Array.from({ length: TRUNK_SEGMENTS }, (_, i) => {
        const t = i / TRUNK_SEGMENTS
        return {
          key: `seg-${i}`,
          y: 1 + i * 1.5,
          x: lean * 6 * t * t,
          radius: 0.34 - t * 0.14,
          tilt: lean * t * 0.9,
        }
      }),
    [lean],
  )

  const crownY = 1 + TRUNK_SEGMENTS * 1.5
  const crownX = lean * 6

  return (
    <group>
      {segments.map((seg) => (
        <mesh key={seg.key} position={[seg.x, seg.y, 0]} rotation-z={seg.tilt} castShadow>
          <cylinderGeometry args={[seg.radius * 0.9, seg.radius, 1.6, 7]} />
          <meshStandardMaterial color="#735c42" roughness={1} />
        </mesh>
      ))}

      <group ref={crown} position={[crownX, crownY, 0]}>
        {Array.from({ length: FROND_COUNT }, (_, i) => {
          const angle = (i / FROND_COUNT) * Math.PI * 2
          const droop = 0.5 + (i % 3) * 0.16
          return (
            <group key={`frond-${i}`} rotation-y={angle}>
              <mesh position={[0, -0.6, 2.3]} rotation-x={droop} castShadow>
                <coneGeometry args={[0.45, 4.8, 4, 1, true]} />
                <meshStandardMaterial
                  color="#3f7f48"
                  roughness={0.9}
                  flatShading
                  side={2}
                />
              </mesh>
            </group>
          )
        })}
        {/* Coconut cluster */}
        <mesh position={[0, -0.45, 0]} castShadow>
          <sphereGeometry args={[0.36, 10, 8]} />
          <meshStandardMaterial color="#7a6a46" roughness={1} />
        </mesh>
      </group>
    </group>
  )
}

export default function Palms() {
  const palms = useMemo(() => {
    const rng = createRng(90909)
    return Array.from({ length: 26 }, (_, i) => {
      // Kept to the flanks so they frame the view instead of blocking it.
      const side = rng() > 0.5 ? 1 : -1
      const x = side * (72 + rng() * 58)
      const z = PROMENADE_DEPTH + 3 + rng() * 32
      return {
        key: `palm-${i}`,
        position: [x, PROMENADE_HEIGHT, z] as [number, number, number],
        scale: 0.8 + rng() * 0.5,
        rotationY: rng() * Math.PI * 2,
        lean: (rng() - 0.5) * 0.3,
        phase: rng() * Math.PI * 2,
      }
    })
  }, [])

  return (
    <group>
      {palms.map((palm) => (
        <group
          key={palm.key}
          position={palm.position}
          scale={palm.scale}
          rotation-y={palm.rotationY}
        >
          <Palm lean={palm.lean} phase={palm.phase} />
        </group>
      ))}
    </group>
  )
}
