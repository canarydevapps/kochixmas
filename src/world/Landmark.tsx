import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'
import type { Group } from 'three'

type LandmarkProps = {
  night: boolean
}

/** Central plaza spire — the anchor of the world and the animation example. */
export default function Landmark({ night }: LandmarkProps) {
  const ring = useRef<Group>(null)
  const orb = useRef<Group>(null)

  useFrame((state, delta) => {
    if (ring.current) ring.current.rotation.y += delta * 0.35
    if (orb.current) {
      orb.current.rotation.y -= delta * 0.8
      orb.current.position.y = 15 + Math.sin(state.clock.elapsedTime * 1.2) * 0.6
    }
  })

  return (
    <group>
      {/* Plaza */}
      <mesh rotation-x={-Math.PI / 2} position-y={0.08} receiveShadow>
        <circleGeometry args={[6.5, 48]} />
        <meshStandardMaterial color={night ? '#23262e' : '#9b9ea4'} roughness={0.9} />
      </mesh>

      {/* Spire */}
      <mesh position-y={6} castShadow receiveShadow>
        <cylinderGeometry args={[0.9, 1.8, 12, 12]} />
        <meshStandardMaterial color="#c9ccd2" roughness={0.35} metalness={0.4} />
      </mesh>
      <mesh position-y={13} castShadow>
        <coneGeometry args={[1.1, 3, 12]} />
        <meshStandardMaterial
          color="#ffb347"
          emissive="#ff9a1f"
          emissiveIntensity={night ? 1.6 : 0.3}
        />
      </mesh>

      {/* Rotating ring */}
      <group ref={ring} position-y={9}>
        <mesh rotation-x={Math.PI / 2} castShadow>
          <torusGeometry args={[4.2, 0.18, 10, 64]} />
          <meshStandardMaterial
            color="#6fd6ff"
            emissive="#36b9ff"
            emissiveIntensity={night ? 1.2 : 0.35}
            metalness={0.5}
            roughness={0.3}
          />
        </mesh>
      </group>

      {/* Floating orb */}
      <group ref={orb}>
        <mesh position={[3, 0, 0]} castShadow>
          <icosahedronGeometry args={[0.8, 1]} />
          <meshStandardMaterial
            color="#ffe9a8"
            emissive="#ffcf6b"
            emissiveIntensity={night ? 1.8 : 0.4}
            flatShading
          />
        </mesh>
      </group>

      {night && <pointLight position={[0, 14, 0]} intensity={60} distance={70} color="#ffc46b" />}
    </group>
  )
}
