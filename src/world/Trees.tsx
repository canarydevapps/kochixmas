import { useMemo } from 'react'
import { CITY_EXTENT, createRng } from './layout'

type Tree = {
  key: string
  position: [number, number, number]
  scale: number
  tint: string
}

const FOLIAGE = ['#2f5d34', '#3a6b3c', '#27512c', '#45774a']

export default function Trees() {
  const trees = useMemo(() => {
    const rng = createRng(777)
    const inner = CITY_EXTENT / 2 + 6
    const result: Tree[] = []

    for (let i = 0; i < 140; i++) {
      const angle = rng() * Math.PI * 2
      const radius = inner + rng() * 90
      const x = Math.cos(angle) * radius
      const z = Math.sin(angle) * radius

      // Keep the city plot clear of forest.
      if (Math.abs(x) < inner && Math.abs(z) < inner) continue

      result.push({
        key: `tree-${i}`,
        position: [x, 0, z],
        scale: 0.7 + rng() * 0.9,
        tint: FOLIAGE[Math.floor(rng() * FOLIAGE.length)],
      })
    }

    return result
  }, [])

  return (
    <group>
      {trees.map((tree) => (
        <group key={tree.key} position={tree.position} scale={tree.scale}>
          <mesh position-y={1.1} castShadow>
            <cylinderGeometry args={[0.18, 0.28, 2.2, 6]} />
            <meshStandardMaterial color="#4a3625" roughness={1} />
          </mesh>
          <mesh position-y={3.1} castShadow>
            <coneGeometry args={[1.5, 3.6, 7]} />
            <meshStandardMaterial color={tree.tint} roughness={0.9} flatShading />
          </mesh>
        </group>
      ))}
    </group>
  )
}
