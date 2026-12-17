import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import type { Group } from 'three'
import { createRng } from './layout'

type BoatProps = {
  phase: number
  lanternColor: string
  night: number
}

/** A country boat with a lantern — bobs on the swell. */
function Boat({ phase, lanternColor, night }: BoatProps) {
  const hull = useRef<Group>(null)

  useFrame((state) => {
    if (!hull.current) return
    const t = state.clock.elapsedTime
    hull.current.position.y = Math.sin(t * 0.8 + phase) * 0.18
    hull.current.rotation.z = Math.sin(t * 0.6 + phase) * 0.05
    hull.current.rotation.x = Math.cos(t * 0.5 + phase) * 0.03
  })

  return (
    <group ref={hull}>
      {/* Hull */}
      <mesh position-y={0.35} scale={[1, 0.55, 3.4]} castShadow>
        <sphereGeometry args={[1.5, 14, 10]} />
        <meshStandardMaterial color="#6a5743" roughness={0.95} />
      </mesh>
      {/* Gunwale */}
      <mesh position-y={0.85} scale={[1, 0.12, 3.3]}>
        <sphereGeometry args={[1.45, 14, 8]} />
        <meshStandardMaterial color="#8a7355" roughness={0.9} />
      </mesh>
      {/* Lantern pole */}
      <mesh position={[0, 1.6, -1.2]}>
        <cylinderGeometry args={[0.05, 0.05, 1.6, 5]} />
        <meshStandardMaterial color="#4a4036" roughness={1} />
      </mesh>
      <mesh position={[0, 2.45, -1.2]}>
        <sphereGeometry args={[0.24, 10, 8]} />
        <meshStandardMaterial
          color="#fff0cc"
          emissive={lanternColor}
          emissiveIntensity={3 * night}
        />
      </mesh>
    </group>
  )
}

type BoatsProps = {
  night: number
}

export default function Boats({ night }: BoatsProps) {
  const boats = useMemo(() => {
    const rng = createRng(5150)
    const lanterns = ['#ff9d3c', '#ffd36b', '#ff6f8b']
    return Array.from({ length: 9 }, (_, i) => ({
      key: `boat-${i}`,
      position: [
        (rng() - 0.5) * 190,
        0,
        -12 - rng() * 70,
      ] as [number, number, number],
      rotationY: rng() * Math.PI * 2,
      scale: 0.8 + rng() * 0.6,
      phase: rng() * Math.PI * 2,
      lanternColor: lanterns[Math.floor(rng() * lanterns.length)],
    }))
  }, [])

  return (
    <group>
      {boats.map((boat) => (
        <group
          key={boat.key}
          position={boat.position}
          rotation-y={boat.rotationY}
          scale={boat.scale}
        >
          <Boat
            phase={boat.phase}
            lanternColor={boat.lanternColor}
            night={night}
          />
        </group>
      ))}
    </group>
  )
}
