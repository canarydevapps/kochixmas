import { useMemo } from 'react'
import { SKYLINE_Z, createRng } from './layout'

type Tower = {
  key: string
  position: [number, number, number]
  size: [number, number, number]
  lit: boolean
}

type SkylineProps = {
  night: number
}

/** Ernakulam across the water — distant, hazy, mostly silhouette and windows. */
export default function Skyline({ night }: SkylineProps) {
  const towers = useMemo(() => {
    const rng = createRng(606)
    const result: Tower[] = []

    for (let i = 0; i < 70; i++) {
      const width = 6 + rng() * 14
      const height = 10 + rng() * 52
      const depth = 6 + rng() * 12
      result.push({
        key: `tower-${i}`,
        position: [
          -360 + rng() * 720,
          height / 2,
          SKYLINE_Z - rng() * 70,
        ],
        size: [width, height, depth],
        lit: rng() > 0.25,
      })
    }

    return result
  }, [])

  return (
    <group>
      {towers.map((tower) => (
        <mesh key={tower.key} position={tower.position}>
          <boxGeometry args={tower.size} />
          <meshStandardMaterial
            color="#38506f"
            emissive={tower.lit ? '#8fb0e8' : '#1b2a44'}
            // Windows only glow once it gets dark.
            emissiveIntensity={(tower.lit ? 1.2 : 0.3) * night}
            roughness={1}
          />
        </mesh>
      ))}
    </group>
  )
}
