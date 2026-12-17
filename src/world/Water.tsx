import { MeshReflectorMaterial } from '@react-three/drei'
import type { Color } from 'three'
import { WATER_EXTENT } from './layout'

type WaterProps = {
  /** Comes from the daylight model, so the backwater matches the sky. */
  color: Color
}

/**
 * The backwater. Reflections are what sell the waterfront, so this uses a real
 * reflector rather than a flat material — lamps, lights and fireworks land in it.
 */
export default function Water({ color }: WaterProps) {
  return (
    <mesh rotation-x={-Math.PI / 2} position={[0, 0, -WATER_EXTENT / 2 + 20]}>
      <planeGeometry args={[WATER_EXTENT, WATER_EXTENT]} />
      <MeshReflectorMaterial
        resolution={512}
        mirror={0.65}
        mixBlur={6}
        mixStrength={2.2}
        blur={[320, 80]}
        depthScale={1.1}
        minDepthThreshold={0.4}
        maxDepthThreshold={1.3}
        color={color}
        metalness={0.6}
        roughness={0.8}
      />
    </mesh>
  )
}
