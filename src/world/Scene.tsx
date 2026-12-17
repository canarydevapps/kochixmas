import { OrbitControls, Stars } from '@react-three/drei'
import Boats from './Boats'
import Fireworks from './Fireworks'
import FishingNets from './FishingNets'
import Palms from './Palms'
import Promenade from './Promenade'
import SkyLanterns from './SkyLanterns'
import Skyline from './Skyline'
import Water from './Water'

type SceneProps = {
  /** Fireworks density — rises as midnight approaches, peaks at the finale. */
  intensity: number
}

export default function Scene({ intensity }: SceneProps) {
  return (
    <>
      <color attach="background" args={['#050912']} />
      <fog attach="fog" args={['#070d18', 60, 420]} />

      {/* Night ambience: cool moonlight, warm bounce from the shore lamps. */}
      <hemisphereLight intensity={0.22} color="#2a3f6b" groundColor="#14100c" />
      <directionalLight
        castShadow
        position={[-70, 60, 40]}
        intensity={0.5}
        color="#8fa6d8"
        shadow-mapSize={[2048, 2048]}
        shadow-camera-near={1}
        shadow-camera-far={300}
        shadow-camera-left={-120}
        shadow-camera-right={120}
        shadow-camera-top={120}
        shadow-camera-bottom={-120}
        shadow-bias={-0.0005}
      />

      {/* Moon */}
      <mesh position={[-150, 95, -260]}>
        <sphereGeometry args={[11, 24, 20]} />
        <meshBasicMaterial color="#e8eeff" />
      </mesh>

      <Stars radius={320} depth={90} count={5200} factor={6} fade speed={0.4} />

      <Water />
      <Skyline />
      <Promenade />
      <FishingNets />
      <Palms />
      <Boats />
      <SkyLanterns />
      <Fireworks intensity={intensity} />

      <OrbitControls
        makeDefault
        enableDamping
        dampingFactor={0.06}
        minDistance={18}
        maxDistance={220}
        maxPolarAngle={Math.PI / 2 - 0.04}
        target={[0, 14, -25]}
      />
    </>
  )
}
