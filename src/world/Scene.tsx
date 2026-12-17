import { OrbitControls, Stars } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import Boats from './Boats'
import FirstPerson from './FirstPerson'
import Crowd from './Crowd'
import FestiveTrees from './FestiveTrees'
import Fireworks from './Fireworks'
import FishingNets from './FishingNets'
import Palms from './Palms'
import Promenade from './Promenade'
import RainTree from './RainTree'
import SkyLanterns from './SkyLanterns'
import Skyline from './Skyline'
import StringLights from './StringLights'
import Water from './Water'
import type { Daylight } from './daylight'
import { PROMENADE_HEIGHT } from './layout'

/** Framed so the rain tree reads as the hero, with the waterfront beyond it. */
const ORBIT_POSITION: [number, number, number] = [30, 26, 108]
const ORBIT_TARGET: [number, number, number] = [0, 13, 44]

/** Puts the camera back where the orbit view expects it after a walkabout. */
function OrbitCamera() {
  const camera = useThree((state) => state.camera)

  useEffect(() => {
    camera.position.set(...ORBIT_POSITION)
    camera.rotation.set(0, 0, 0)
    camera.lookAt(...ORBIT_TARGET)
  }, [camera])

  return null
}

type SceneProps = {
  daylight: Daylight
  /** Fireworks density — rises as midnight approaches, peaks at the finale. */
  intensity: number
  /** Eye-level walkabout instead of the orbiting overview. */
  firstPerson: boolean
  /** On-screen walk button held down (touch devices). */
  walking: boolean
}

export default function Scene({
  daylight,
  intensity,
  firstPerson,
  walking,
}: SceneProps) {
  const night = daylight.nightFactor

  return (
    <>
      <color attach="background" args={[daylight.skyColor]} />
      <fog attach="fog" args={[daylight.fogColor, 110, 520]} />

      {/* Light levels stay readable at every hour; only the colour shifts. */}
      <ambientLight intensity={daylight.ambientIntensity} color={daylight.hemiSkyColor} />
      <hemisphereLight
        intensity={daylight.hemiIntensity}
        color={daylight.hemiSkyColor}
        groundColor={daylight.hemiGroundColor}
      />
      <directionalLight
        castShadow
        position={daylight.lightPosition}
        intensity={daylight.sunIntensity}
        color={daylight.sunColor}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-near={1}
        shadow-camera-far={400}
        shadow-camera-left={-130}
        shadow-camera-right={130}
        shadow-camera-top={130}
        shadow-camera-bottom={-130}
        shadow-bias={-0.0005}
      />

      {daylight.showSun && (
        <mesh position={daylight.sunDiscPosition}>
          <sphereGeometry args={[13, 24, 20]} />
          <meshBasicMaterial color="#fff4d2" toneMapped={false} />
        </mesh>
      )}

      {daylight.showMoon && (
        <mesh position={[-130, 100, -160]}>
          <sphereGeometry args={[11, 24, 20]} />
          <meshBasicMaterial color="#f2f6ff" toneMapped={false} />
        </mesh>
      )}

      {daylight.showStars && (
        <Stars radius={320} depth={90} count={4000} factor={5} fade speed={0.4} />
      )}

      <Water color={daylight.waterColor} />
      <Skyline night={night} />
      <Promenade night={night} />
      <StringLights night={night} />
      <FestiveTrees night={night} />
      {/* Veli Ground's rain tree — the hero landmark. */}
      <group position={[0, PROMENADE_HEIGHT, 52]}>
        <RainTree night={night} />
      </group>
      <Crowd />
      <FishingNets night={night} />
      <Palms />
      <Boats night={night} />
      {night > 0.35 && <SkyLanterns />}
      {night > 0.3 && <Fireworks intensity={intensity} />}

      {firstPerson ? (
        <FirstPerson walking={walking} />
      ) : (
        <>
          <OrbitCamera />
          <OrbitControls
            makeDefault
            enableDamping
            dampingFactor={0.06}
            minDistance={12}
            maxDistance={220}
            maxPolarAngle={Math.PI / 2 - 0.04}
            target={ORBIT_TARGET}
          />
        </>
      )}
    </>
  )
}
