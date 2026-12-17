import { useMemo } from 'react'
import {
  PROMENADE_DEPTH,
  PROMENADE_HEIGHT,
  PROMENADE_LENGTH,
  createRng,
} from './layout'

const LAMP_SPACING = 18
/** Only a few lamps cast real light — the rest are emissive only, for frame rate. */
const LIT_LAMP_STRIDE = 3

export default function Promenade() {
  const lamps = useMemo(() => {
    const rng = createRng(4242)
    const count = Math.floor(PROMENADE_LENGTH / LAMP_SPACING)
    return Array.from({ length: count + 1 }, (_, i) => ({
      key: `lamp-${i}`,
      x: -PROMENADE_LENGTH / 2 + i * LAMP_SPACING,
      lit: i % LIT_LAMP_STRIDE === 0,
      flicker: rng(),
    }))
  }, [])

  const railPosts = useMemo(() => {
    const count = Math.floor(PROMENADE_LENGTH / 3)
    return Array.from({ length: count + 1 }, (_, i) => ({
      key: `post-${i}`,
      x: -PROMENADE_LENGTH / 2 + i * 3,
    }))
  }, [])

  return (
    <group>
      {/* Walkway slab */}
      <mesh position={[0, PROMENADE_HEIGHT / 2, PROMENADE_DEPTH / 2]} receiveShadow castShadow>
        <boxGeometry args={[PROMENADE_LENGTH, PROMENADE_HEIGHT, PROMENADE_DEPTH]} />
        <meshStandardMaterial color="#2b2f38" roughness={0.95} />
      </mesh>

      {/* Land behind the walkway */}
      <mesh
        position={[0, PROMENADE_HEIGHT / 2 - 0.05, PROMENADE_DEPTH + 60]}
        receiveShadow
      >
        <boxGeometry args={[PROMENADE_LENGTH + 180, PROMENADE_HEIGHT, 120]} />
        <meshStandardMaterial color="#1d2420" roughness={1} />
      </mesh>

      {/* Sea wall facing the water */}
      <mesh position={[0, PROMENADE_HEIGHT / 2, 0.2]} receiveShadow castShadow>
        <boxGeometry args={[PROMENADE_LENGTH, PROMENADE_HEIGHT + 0.6, 0.8]} />
        <meshStandardMaterial color="#3a3f49" roughness={0.9} />
      </mesh>

      {/* Railing */}
      <mesh position={[0, PROMENADE_HEIGHT + 1.15, 0.2]} castShadow>
        <boxGeometry args={[PROMENADE_LENGTH, 0.12, 0.12]} />
        <meshStandardMaterial color="#8d9299" metalness={0.6} roughness={0.5} />
      </mesh>
      {railPosts.map((post) => (
        <mesh key={post.key} position={[post.x, PROMENADE_HEIGHT + 0.6, 0.2]} castShadow>
          <cylinderGeometry args={[0.055, 0.055, 1.2, 6]} />
          <meshStandardMaterial color="#7c8188" metalness={0.5} roughness={0.6} />
        </mesh>
      ))}

      {/* Lamp posts */}
      {lamps.map((lamp) => (
        <group key={lamp.key} position={[lamp.x, PROMENADE_HEIGHT, PROMENADE_DEPTH - 1.5]}>
          <mesh position-y={2.6} castShadow>
            <cylinderGeometry args={[0.1, 0.16, 5.2, 8]} />
            <meshStandardMaterial color="#343941" roughness={0.8} />
          </mesh>
          <mesh position-y={5.3}>
            <sphereGeometry args={[0.42, 14, 12]} />
            <meshStandardMaterial
              color="#fff0c4"
              emissive="#ffc072"
              emissiveIntensity={2.4}
            />
          </mesh>
          {lamp.lit && (
            <pointLight
              position={[0, 5.3, 0]}
              intensity={28}
              distance={34}
              decay={2}
              color="#ffcf8f"
            />
          )}
        </group>
      ))}
    </group>
  )
}
