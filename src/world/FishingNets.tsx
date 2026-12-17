import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import type { Group } from 'three'
import { createRng } from './layout'

/** Cheena vala — the cantilevered Chinese fishing nets Kochi is known for. */
const ARM_LENGTH = 22
const DECK_Z = 2.5

type NetProps = {
  elevation: number
  lantern: boolean
  phase: number
  night: number
}

function FishingNet({ elevation, lantern, phase, night }: NetProps) {
  const armRef = useRef<Group>(null)

  // The arm dips and lifts as the net is worked.
  useFrame((state) => {
    if (!armRef.current) return
    const sway = Math.sin(state.clock.elapsedTime * 0.25 + phase) * 0.05
    armRef.current.rotation.x = -(Math.PI / 2 - elevation) + sway
  })

  const tip = useMemo(() => {
    const y = 5 + Math.sin(elevation) * ARM_LENGTH
    const z = DECK_Z - Math.cos(elevation) * ARM_LENGTH
    return { y, z }
  }, [elevation])

  const netY = Math.max(tip.y - 11, 0.4)

  return (
    <group>
      {/* Stilts into the water */}
      {[
        [-2.6, 0.5],
        [2.6, 0.5],
        [-2.6, 5],
        [2.6, 5],
      ].map(([x, z]) => (
        <mesh key={`${x}:${z}`} position={[x, 1.6, z]} castShadow>
          <cylinderGeometry args={[0.16, 0.2, 7.2, 6]} />
          <meshStandardMaterial color="#6e5a42" roughness={1} />
        </mesh>
      ))}

      {/* Deck */}
      <mesh position={[0, 4.9, DECK_Z]} castShadow receiveShadow>
        <boxGeometry args={[6, 0.3, 6]} />
        <meshStandardMaterial color="#7d6549" roughness={1} />
      </mesh>

      {/* Fulcrum A-frame */}
      <mesh position={[-1.5, 7, DECK_Z + 1.4]} rotation-z={0.22} castShadow>
        <cylinderGeometry args={[0.13, 0.15, 4.6, 6]} />
        <meshStandardMaterial color="#715c43" roughness={1} />
      </mesh>
      <mesh position={[1.5, 7, DECK_Z + 1.4]} rotation-z={-0.22} castShadow>
        <cylinderGeometry args={[0.13, 0.15, 4.6, 6]} />
        <meshStandardMaterial color="#715c43" roughness={1} />
      </mesh>

      {/* Cantilever arm, pivoting at the fulcrum */}
      <group ref={armRef} position={[0, 5, DECK_Z]}>
        <mesh position={[0, ARM_LENGTH / 2, 0]} castShadow>
          <cylinderGeometry args={[0.16, 0.26, ARM_LENGTH, 7]} />
          <meshStandardMaterial color="#8a6e4e" roughness={1} />
        </mesh>
        {/* Short tail behind the pivot, where the ropes are tied */}
        <mesh position={[0, -3, 0]} castShadow>
          <cylinderGeometry args={[0.22, 0.24, 6, 7]} />
          <meshStandardMaterial color="#8a6e4e" roughness={1} />
        </mesh>
      </group>

      {/* Suspension ropes from the arm tip down to the net frame */}
      {[
        [-4, -4],
        [4, -4],
        [-4, 4],
        [4, 4],
      ].map(([ox, oz]) => {
        const dy = tip.y - netY
        const dz = tip.z - (tip.z + oz)
        const length = Math.hypot(dy, Math.hypot(ox, dz))
        return (
          <mesh
            key={`rope-${ox}:${oz}`}
            position={[ox / 2, netY + dy / 2, tip.z + oz / 2]}
            rotation={[Math.atan2(oz / 2, dy), 0, Math.atan2(-ox / 2, dy)]}
          >
            <cylinderGeometry args={[0.035, 0.035, length, 4]} />
            <meshStandardMaterial color="#9a8b6f" roughness={1} />
          </mesh>
        )
      })}

      {/* The net itself */}
      <group position={[0, netY, tip.z]}>
        <mesh rotation-x={-Math.PI / 2}>
          <planeGeometry args={[9, 9, 7, 7]} />
          <meshBasicMaterial color="#d8c6a4" wireframe transparent opacity={0.8} />
        </mesh>
        {/* Frame poles */}
        <mesh position={[0, 0, -4.5]}>
          <boxGeometry args={[9, 0.1, 0.1]} />
          <meshStandardMaterial color="#8a7557" roughness={1} />
        </mesh>
        <mesh position={[0, 0, 4.5]}>
          <boxGeometry args={[9, 0.1, 0.1]} />
          <meshStandardMaterial color="#8a7557" roughness={1} />
        </mesh>
        <mesh position={[-4.5, 0, 0]}>
          <boxGeometry args={[0.1, 0.1, 9]} />
          <meshStandardMaterial color="#8a7557" roughness={1} />
        </mesh>
        <mesh position={[4.5, 0, 0]}>
          <boxGeometry args={[0.1, 0.1, 9]} />
          <meshStandardMaterial color="#8a7557" roughness={1} />
        </mesh>
      </group>

      {/* Counterweight stones at the shore end */}
      {[0, 1, 2, 3].map((i) => (
        <group key={`stone-${i}`} position={[-1.2 + i * 0.8, 0, DECK_Z + 6.2]}>
          <mesh position-y={3.4}>
            <cylinderGeometry args={[0.03, 0.03, 3.2, 4]} />
            <meshStandardMaterial color="#9a8b6f" roughness={1} />
          </mesh>
          <mesh position-y={1.6} castShadow>
            <dodecahedronGeometry args={[0.45, 0]} />
            <meshStandardMaterial color="#6d6a63" roughness={1} flatShading />
          </mesh>
        </group>
      ))}

      {/* Working lantern on the deck */}
      {lantern && night > 0.05 && (
        <group position={[2.2, 5.6, DECK_Z - 1.6]}>
          <mesh>
            <sphereGeometry args={[0.3, 12, 10]} />
            <meshStandardMaterial
              color="#ffe6b0"
              emissive="#ff9d3c"
              emissiveIntensity={2.8 * night}
            />
          </mesh>
          <pointLight
            intensity={26 * night}
            distance={26}
            decay={2}
            color="#ffb061"
          />
        </group>
      )}
    </group>
  )
}

type FishingNetsProps = {
  night: number
}

export default function FishingNets({ night }: FishingNetsProps) {
  const nets = useMemo(() => {
    const rng = createRng(1341)
    return [-92, -52, -14, 30, 72, 112].map((x, i) => ({
      key: `net-${i}`,
      x,
      rotationY: (rng() - 0.5) * 0.3,
      elevation: 0.28 + rng() * 0.22,
      lantern: i % 2 === 0,
      phase: rng() * Math.PI * 2,
    }))
  }, [])

  return (
    <group>
      {nets.map((net) => (
        <group key={net.key} position={[net.x, 0, 0]} rotation-y={net.rotationY}>
          <FishingNet
            elevation={net.elevation}
            lantern={net.lantern}
            phase={net.phase}
            night={night}
          />
        </group>
      ))}
    </group>
  )
}
