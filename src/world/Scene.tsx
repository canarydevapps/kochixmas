import { OrbitControls, Sky, Stars } from '@react-three/drei'
import City from './City'
import Ground from './Ground'
import Landmark from './Landmark'
import Trees from './Trees'

type SceneProps = {
  night: boolean
}

export default function Scene({ night }: SceneProps) {
  const sunPosition: [number, number, number] = night
    ? [-60, 12, -40]
    : [60, 45, 30]
  const skyColor = night ? '#05060f' : '#bcd9f2'

  return (
    <>
      <color attach="background" args={[skyColor]} />
      <fog attach="fog" args={[skyColor, 70, 240]} />

      <hemisphereLight
        intensity={night ? 0.18 : 0.6}
        color={night ? '#30406b' : '#dceaff'}
        groundColor="#2d3a2a"
      />
      <directionalLight
        castShadow
        position={sunPosition}
        intensity={night ? 0.35 : 2.4}
        color={night ? '#8aa0d8' : '#fff3d6'}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-near={1}
        shadow-camera-far={220}
        shadow-camera-left={-90}
        shadow-camera-right={90}
        shadow-camera-top={90}
        shadow-camera-bottom={-90}
        shadow-bias={-0.0005}
      />

      {night ? (
        <Stars radius={180} depth={60} count={4000} factor={5} fade speed={0.6} />
      ) : (
        <Sky sunPosition={sunPosition} turbidity={5} rayleigh={1.4} />
      )}

      <Ground night={night} />
      <City night={night} />
      <Trees />
      <Landmark night={night} />

      <OrbitControls
        makeDefault
        enableDamping
        dampingFactor={0.07}
        minDistance={12}
        maxDistance={160}
        maxPolarAngle={Math.PI / 2 - 0.05}
        target={[0, 4, 0]}
      />
    </>
  )
}
