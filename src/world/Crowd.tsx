import { Instance, Instances } from '@react-three/drei'
import { useMemo } from 'react'
import { Color } from 'three'
import { PROMENADE_DEPTH, PROMENADE_HEIGHT, PROMENADE_LENGTH, createRng } from './layout'

const COUNT = 150

/** Clothing colours — bright enough to read against the night. */
const CLOTHES = [
  '#e04f6a',
  '#f0a63c',
  '#4fb0e0',
  '#8a6fe0',
  '#4fd08a',
  '#e8e2d4',
  '#e07ab0',
  '#d8c44a',
]
const SKIN = ['#8d5a3b', '#a9704a', '#6f4429', '#c08b5e']

type Person = {
  position: [number, number, number]
  rotation: number
  height: number
  cloth: Color
  skin: Color
}

/** People out on the waterfront — instanced, so the whole crowd is 2 draw calls. */
export default function Crowd() {
  const people = useMemo(() => {
    const rng = createRng(8311)
    const cloth = CLOTHES.map((hex) => new Color(hex))
    const skin = SKIN.map((hex) => new Color(hex))
    const result: Person[] = []

    for (let i = 0; i < COUNT; i++) {
      // Most people line the railing; the rest spread back across the walkway.
      const atRailing = rng() > 0.45
      const z = atRailing ? 1.4 + rng() * 1.8 : 4 + rng() * (PROMENADE_DEPTH - 4.5)

      result.push({
        position: [
          (rng() - 0.5) * (PROMENADE_LENGTH - 12),
          PROMENADE_HEIGHT,
          z,
        ],
        // Railing-watchers face the water; others mill about.
        rotation: atRailing ? Math.PI + (rng() - 0.5) * 0.5 : rng() * Math.PI * 2,
        height: 0.85 + rng() * 0.35,
        cloth: cloth[Math.floor(rng() * cloth.length)],
        skin: skin[Math.floor(rng() * skin.length)],
      })
    }

    return result
  }, [])

  return (
    <group>
      {/* Bodies — slim capsules roughly 1.5 units tall, so they read as people. */}
      <Instances limit={COUNT} castShadow>
        <capsuleGeometry args={[0.17, 1.05, 4, 8]} />
        <meshStandardMaterial roughness={0.75} />
        {people.map((person, i) => (
          <Instance
            key={`body-${i}`}
            position={[
              person.position[0],
              person.position[1] + 0.7 * person.height,
              person.position[2],
            ]}
            rotation-y={person.rotation}
            scale={[1, person.height, 1]}
            color={person.cloth}
          />
        ))}
      </Instances>

      {/* Heads */}
      <Instances limit={COUNT} castShadow>
        <sphereGeometry args={[0.17, 10, 8]} />
        <meshStandardMaterial roughness={0.8} />
        {people.map((person, i) => (
          <Instance
            key={`head-${i}`}
            position={[
              person.position[0],
              person.position[1] + 1.52 * person.height,
              person.position[2],
            ]}
            color={person.skin}
          />
        ))}
      </Instances>
    </group>
  )
}
