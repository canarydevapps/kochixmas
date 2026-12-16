import { useMemo } from 'react'
import {
  BLOCK_PITCH,
  CITY_EXTENT,
  GRID_RADIUS,
  ROAD_WIDTH,
  WORLD_EXTENT,
} from './layout'

type GroundProps = {
  night: boolean
}

export default function Ground({ night }: GroundProps) {
  // One road strip per gap in the block grid, in both directions.
  const roadOffsets = useMemo(() => {
    const offsets: number[] = []
    for (let i = -GRID_RADIUS; i <= GRID_RADIUS + 1; i++) {
      offsets.push((i - 0.5) * BLOCK_PITCH)
    }
    return offsets
  }, [])

  return (
    <group>
      {/* Terrain */}
      <mesh rotation-x={-Math.PI / 2} receiveShadow>
        <planeGeometry args={[WORLD_EXTENT, WORLD_EXTENT]} />
        <meshStandardMaterial color={night ? '#1d2a1c' : '#4b6b3a'} roughness={1} />
      </mesh>

      {/* City slab */}
      <mesh rotation-x={-Math.PI / 2} position-y={0.02} receiveShadow>
        <planeGeometry args={[CITY_EXTENT, CITY_EXTENT]} />
        <meshStandardMaterial color={night ? '#1b1d24' : '#5d6168'} roughness={0.95} />
      </mesh>

      {/* Roads */}
      {roadOffsets.map((offset) => (
        <group key={offset}>
          <mesh rotation-x={-Math.PI / 2} position={[offset, 0.04, 0]} receiveShadow>
            <planeGeometry args={[ROAD_WIDTH, CITY_EXTENT]} />
            <meshStandardMaterial color={night ? '#101218' : '#33363d'} roughness={0.8} />
          </mesh>
          <mesh rotation-x={-Math.PI / 2} position={[0, 0.04, offset]} receiveShadow>
            <planeGeometry args={[CITY_EXTENT, ROAD_WIDTH]} />
            <meshStandardMaterial color={night ? '#101218' : '#33363d'} roughness={0.8} />
          </mesh>
        </group>
      ))}

      {/* Centre-line markings */}
      {roadOffsets.map((offset) => (
        <group key={`line-${offset}`}>
          <mesh rotation-x={-Math.PI / 2} position={[offset, 0.06, 0]}>
            <planeGeometry args={[0.25, CITY_EXTENT]} />
            <meshStandardMaterial
              color="#e8d68a"
              emissive="#e8d68a"
              emissiveIntensity={night ? 0.5 : 0}
            />
          </mesh>
          <mesh rotation-x={-Math.PI / 2} position={[0, 0.06, offset]}>
            <planeGeometry args={[CITY_EXTENT, 0.25]} />
            <meshStandardMaterial
              color="#e8d68a"
              emissive="#e8d68a"
              emissiveIntensity={night ? 0.5 : 0}
            />
          </mesh>
        </group>
      ))}
    </group>
  )
}
