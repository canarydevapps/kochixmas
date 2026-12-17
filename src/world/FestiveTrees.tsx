import { Instance, Instances } from '@react-three/drei'
import { useMemo } from 'react'
import { Color } from 'three'
import { FESTIVE_COLORS, PROMENADE_DEPTH, PROMENADE_HEIGHT, createRng } from './layout'

const TIERS = [
  { y: 2.1, radius: 2.4, height: 3.2 },
  { y: 4.3, radius: 1.8, height: 2.8 },
  { y: 6.2, radius: 1.15, height: 2.2 },
]

type Tree = {
  key: string
  position: [number, number, number]
  scale: number
}

type Bulb = {
  position: [number, number, number]
  color: Color
}

type FestiveTreesProps = {
  night: number
}

/** Lit-up conical trees along the walkway, plus one big one at the centre. */
export default function FestiveTrees({ night }: FestiveTreesProps) {
  // Instance colours multiply the material colour, so this dims every bulb at once.
  const dim = useMemo(() => new Color().setScalar(0.25 + 0.75 * night), [night])

  const { trees, bulbs } = useMemo(() => {
    const rng = createRng(1225)
    const palette = FESTIVE_COLORS.map((hex) => new Color(hex))

    const mainX = -40
    const treeList: Tree[] = [
      // The centrepiece, offset so it frames the view instead of blocking it.
      {
        key: 'tree-main',
        position: [mainX, PROMENADE_HEIGHT, PROMENADE_DEPTH - 2],
        scale: 2.2,
      },
    ]

    for (let i = 0; i < 10; i++) {
      const x = -100 + i * 22 + (rng() - 0.5) * 6
      // Leave the middle clear for the camera and keep clear of the centrepiece.
      if (Math.abs(x) < 14 || Math.abs(x - mainX) < 16) continue
      treeList.push({
        key: `tree-${i}`,
        position: [x, PROMENADE_HEIGHT, PROMENADE_DEPTH - 3.2],
        scale: 0.85 + rng() * 0.35,
      })
    }

    // Spiral the bulbs down each tree.
    const bulbList: Bulb[] = []
    for (const tree of treeList) {
      const perTree = tree.scale > 2 ? 90 : 34
      for (let i = 0; i < perTree; i++) {
        const t = i / perTree
        const angle = t * Math.PI * 2 * 5
        // Follow the cone silhouette from base to tip.
        const y = 0.9 + t * 7.4
        const radius = 2.5 * (1 - t) + 0.25
        bulbList.push({
          position: [
            tree.position[0] + Math.cos(angle) * radius * tree.scale,
            tree.position[1] + y * tree.scale,
            tree.position[2] + Math.sin(angle) * radius * tree.scale,
          ],
          color: palette[Math.floor(rng() * palette.length)],
        })
      }
    }

    return { trees: treeList, bulbs: bulbList }
  }, [])

  return (
    <group>
      {trees.map((tree) => (
        <group key={tree.key} position={tree.position} scale={tree.scale}>
          <mesh position-y={0.55} castShadow>
            <cylinderGeometry args={[0.22, 0.3, 1.1, 7]} />
            <meshStandardMaterial color="#4a3728" roughness={1} />
          </mesh>
          {TIERS.map((tier) => (
            <mesh key={tier.y} position-y={tier.y} castShadow>
              <coneGeometry args={[tier.radius, tier.height, 9]} />
              <meshStandardMaterial color="#2c6b3f" roughness={0.85} flatShading />
            </mesh>
          ))}
          {/* Star on top */}
          <mesh position-y={7.9}>
            <octahedronGeometry args={[0.42, 0]} />
            <meshBasicMaterial color="#fff0a8" toneMapped={false} />
          </mesh>
          {tree.scale > 2 && night > 0.05 && (
            <pointLight
              position={[0, 5, 0]}
              intensity={70 * night}
              distance={46}
              color="#ffd9a0"
            />
          )}
        </group>
      ))}

      <Instances limit={bulbs.length} frustumCulled={false}>
        <sphereGeometry args={[0.13, 7, 6]} />
        <meshBasicMaterial toneMapped={false} color={dim} />
        {bulbs.map((bulb, i) => (
          <Instance key={`tree-bulb-${i}`} position={bulb.position} color={bulb.color} />
        ))}
      </Instances>
    </group>
  )
}
