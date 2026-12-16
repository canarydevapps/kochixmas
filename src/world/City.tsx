import { useMemo } from 'react'
import { BLOCK_PITCH, ROAD_WIDTH, cityBlocks, createRng } from './layout'

type Building = {
  key: string
  position: [number, number, number]
  size: [number, number, number]
  color: string
  lit: boolean
}

const PALETTE = [
  '#8d949e',
  '#6f7682',
  '#a8a195',
  '#7c8a93',
  '#9aa3ad',
  '#5f6b74',
  '#b0a89b',
]

type CityProps = {
  night: boolean
}

export default function City({ night }: CityProps) {
  const buildings = useMemo(() => {
    const rng = createRng(20261216)
    const usable = BLOCK_PITCH - ROAD_WIDTH
    const lot = usable / 2
    const result: Building[] = []

    for (const { gx, gz } of cityBlocks()) {
      const blockX = gx * BLOCK_PITCH
      const blockZ = gz * BLOCK_PITCH
      // Downtown is dense and tall; the outskirts thin out.
      const distance = Math.hypot(gx, gz)
      const falloff = Math.max(0.25, 1 - distance / 5)

      for (let lx = 0; lx < 2; lx++) {
        for (let lz = 0; lz < 2; lz++) {
          if (rng() > 0.55 + falloff * 0.4) continue

          const width = lot * (0.6 + rng() * 0.3)
          const depth = lot * (0.6 + rng() * 0.3)
          const height = (4 + rng() * 26) * falloff + 3

          result.push({
            key: `${gx}:${gz}:${lx}:${lz}`,
            position: [
              blockX + (lx - 0.5) * lot,
              height / 2,
              blockZ + (lz - 0.5) * lot,
            ],
            size: [width, height, depth],
            color: PALETTE[Math.floor(rng() * PALETTE.length)],
            lit: rng() > 0.35,
          })
        }
      }
    }

    return result
  }, [])

  return (
    <group>
      {buildings.map((b) => (
        <group key={b.key} position={b.position}>
          <mesh castShadow receiveShadow>
            <boxGeometry args={b.size} />
            <meshStandardMaterial
              color={b.color}
              roughness={0.7}
              metalness={0.1}
              emissive={night && b.lit ? '#ffcf87' : '#000000'}
              emissiveIntensity={night && b.lit ? 0.22 : 0}
            />
          </mesh>

          {/* Roof cap */}
          <mesh position-y={b.size[1] / 2 + 0.15} castShadow>
            <boxGeometry args={[b.size[0] * 1.04, 0.3, b.size[2] * 1.04]} />
            <meshStandardMaterial color="#4a4f57" roughness={0.9} />
          </mesh>

          {/* Antenna on the tall ones */}
          {b.size[1] > 18 && (
            <mesh position-y={b.size[1] / 2 + 2} castShadow>
              <cylinderGeometry args={[0.08, 0.12, 4, 6]} />
              <meshStandardMaterial
                color="#d05a4a"
                emissive="#ff4b36"
                emissiveIntensity={night ? 1.4 : 0.2}
              />
            </mesh>
          )}
        </group>
      ))}
    </group>
  )
}
