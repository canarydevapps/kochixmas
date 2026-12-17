import { OrbitControls, Stars } from '@react-three/drei'
import Boats from './Boats'
import Crowd from './Crowd'
import FestiveTrees from './FestiveTrees'
import Fireworks from './Fireworks'
import FishingNets from './FishingNets'
import Palms from './Palms'
import Promenade from './Promenade'
import SkyLanterns from './SkyLanterns'
import Skyline from './Skyline'
import StringLights from './StringLights'
import Water from './Water'

type SceneProps = {
  /** Fireworks density — rises as midnight approaches, peaks at the finale. */
  intensity: number
}

export default function Scene({ intensity }: SceneProps) {
  return (
    <>
      {/* Festive evening blue rather than black — the world has to be readable. */}
      <color attach="background" args={['#0d1e3d']} />
      <fog attach="fog" args={['#16294a', 110, 520]} />

      {/* Bright enough to read every object, with warm bounce from the shore lamps. */}
      <ambientLight intensity={1.15} color="#9db6e8" />
      <hemisphereLight intensity={1.1} color="#6f8fd0" groundColor="#6b5a3e" />
      <directionalLight
        castShadow
        position={[-70, 60, 40]}
        intensity={1.5}
        color="#cfdcff"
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

      <Stars radius={320} depth={90} count={4000} factor={5} fade speed={0.4} />

      <Water />
      <Skyline />
      <Promenade />
      <StringLights />
      <FestiveTrees />
      <Crowd />
      <FishingNets />
      <Palms />
      <Boats />
      <SkyLanterns />
      <Fireworks intensity={intensity} />

      <OrbitControls
        makeDefault
        enableDamping
        dampingFactor={0.06}
        minDistance={12}
        maxDistance={220}
        maxPolarAngle={Math.PI / 2 - 0.04}
        target={[0, 8, -14]}
      />
    </>
  )
}
