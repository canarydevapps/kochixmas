import { MeshReflectorMaterial } from '@react-three/drei'
import { WATER_EXTENT } from './layout'

/**
 * The backwater. Reflections are what sell a night waterfront, so this uses a
 * real reflector rather than a flat material — fireworks and lamps land in it.
 */
export default function Water() {
  return (
    <mesh rotation-x={-Math.PI / 2} position={[0, 0, -WATER_EXTENT / 2 + 20]}>
      <planeGeometry args={[WATER_EXTENT, WATER_EXTENT]} />
      <MeshReflectorMaterial
        resolution={512}
        mirror={0.72}
        mixBlur={7}
        mixStrength={2.4}
        blur={[320, 80]}
        depthScale={1.1}
        minDepthThreshold={0.4}
        maxDepthThreshold={1.3}
        color="#08121d"
        metalness={0.72}
        roughness={0.85}
      />
    </mesh>
  )
}
