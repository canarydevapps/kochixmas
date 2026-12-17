import { OrbitControls, Stars } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import type { SpatialAudioApi } from '../audio/useSpatialAudio'
import FirstPerson from './FirstPerson'
import Fireworks from './Fireworks'
import RainTree from './RainTree'
import SkyLanterns from './SkyLanterns'
import FortKochiCity from './city'
import VeliPark from './veli/park'
import type { Daylight } from './daylight'

/**
 * The world now stands on the real survey: every coordinate below is metres in
 * the A1 master layout, origin at Parade Ground centre, x east and z south.
 * Nothing here is invented — see data/fort-kochi-layout.json.
 */

/** Veli Ground, OSM way/90344043 — where the great rain tree actually stands. */
const VELI_GROUND: [number, number] = [294.9, 1576.8]

/**
 * We build the city around one centre rather than all 6,650 surveyed buildings:
 * Veli Ground is the current focus (tree, DJ to its west, play park to its east).
 * Parade Ground, 1.6 km north, comes in as a second zone once its own pieces land.
 */
const WORLD_CENTER = VELI_GROUND
const CITY_RADIUS = 520

/*
 * Framed like the reference photographs: taken from standing height, well back,
 * looking slightly UP into the crown. The canopy is 69 m across but only 25 m
 * to the apex, so any camera above the apex flattens it into a disc and throws
 * away the mushroom silhouette that makes the tree recognisable.
 */
const ORBIT_POSITION: [number, number, number] = [
  WORLD_CENTER[0] + 34,
  10.5,
  WORLD_CENTER[1] + 148,
]
const ORBIT_TARGET: [number, number, number] = [
  WORLD_CENTER[0],
  15,
  WORLD_CENTER[1],
]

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

/**
 * Keeps the ears on the camera. The audio engine works in survey metres and
 * needs a heading, so we hand it the camera's position and its yaw about Y
 * every frame; the engine itself throttles the expensive work to ~22 Hz.
 */
function AudioListenerRig({ audio }: { audio: SpatialAudioApi }) {
  const camera = useThree((state) => state.camera)

  useFrame(() => {
    // Yaw from the camera's forward vector: atan2(x, z) gives the heading we
    // want without having to care about roll or the order Euler angles apply in.
    const yaw = Math.atan2(
      -(camera.matrixWorld.elements[8]),
      -(camera.matrixWorld.elements[10]),
    )
    audio.setListener(camera.position.x, camera.position.z, yaw)
    audio.tick(performance.now())
  })

  return null
}

type SceneProps = {
  daylight: Daylight
  /** Fireworks density — rises as midnight approaches, peaks at the finale. */
  intensity: number
  /** Eye-level walkabout. Retired once the third-person controller lands. */
  firstPerson: boolean
  /** On-screen walk button held down (touch devices). */
  walking: boolean
  /** Shared audio engine, owned by App so the mixer UI can reach it too. */
  audio: SpatialAudioApi
  /** 0..1 through the evening. Families early, thinning crowd near midnight. */
  phase: number
}

export default function Scene({
  daylight,
  intensity,
  firstPerson,
  walking,
  audio,
  phase,
}: SceneProps) {
  const night = daylight.nightFactor

  // The sun/moon are modelled relative to the origin, so shift the key light to
  // wherever we are standing or its shadow frustum misses the world entirely.
  const keyLight: [number, number, number] = [
    daylight.lightPosition[0] + WORLD_CENTER[0],
    daylight.lightPosition[1],
    daylight.lightPosition[2] + WORLD_CENTER[1],
  ]

  return (
    <>
      <AudioListenerRig audio={audio} />

      <color attach="background" args={[daylight.skyColor]} />
      <fog attach="fog" args={[daylight.fogColor, 110, CITY_RADIUS]} />

      {/* Light levels stay readable at every hour; only the colour shifts. */}
      <ambientLight intensity={daylight.ambientIntensity} color={daylight.hemiSkyColor} />
      <hemisphereLight
        intensity={daylight.hemiIntensity}
        color={daylight.hemiSkyColor}
        groundColor={daylight.hemiGroundColor}
      />
      <directionalLight
        castShadow
        position={keyLight}
        intensity={daylight.sunIntensity}
        color={daylight.sunColor}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-near={1}
        shadow-camera-far={600}
        shadow-camera-left={-180}
        shadow-camera-right={180}
        shadow-camera-top={180}
        shadow-camera-bottom={-180}
        shadow-bias={-0.0005}
      />

      {daylight.showSun && (
        <mesh
          position={[
            daylight.sunDiscPosition[0] + WORLD_CENTER[0],
            daylight.sunDiscPosition[1],
            daylight.sunDiscPosition[2] + WORLD_CENTER[1],
          ]}
        >
          <sphereGeometry args={[13, 24, 20]} />
          <meshBasicMaterial color="#fff4d2" toneMapped={false} />
        </mesh>
      )}

      {daylight.showMoon && (
        <mesh position={[WORLD_CENTER[0] - 130, 100, WORLD_CENTER[1] - 160]}>
          <sphereGeometry args={[11, 24, 20]} />
          <meshBasicMaterial color="#f2f6ff" toneMapped={false} />
        </mesh>
      )}

      {daylight.showStars && (
        <Stars radius={320} depth={90} count={4000} factor={5} fade speed={0.4} />
      )}

      {/*
        STOPGAP — remove once the city's land polygon covers the inland south.
        The dry-land polygon is cut from the surveyed coastline, which the city
        module documents as untrustworthy past ~800 m from Parade Ground. Veli
        Ground sits 1.6 km south, so it currently falls on the sea side of that
        polygon and renders as black water. This plane puts ground back under
        the tree until the land fill is fixed properly.
      */}
      <mesh
        position={[WORLD_CENTER[0], -0.02, WORLD_CENTER[1]]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[CITY_RADIUS * 2.2, CITY_RADIUS * 2.2]} />
        {/*
          Deliberately lighter than the city module's night ground. A festival
          street at night is lit by lamps and shopfronts, not moonlight, and the
          client's first complaint about this world was that it read as black.
        */}
        <meshStandardMaterial
          color={night > 0.5 ? '#6b6150' : '#9b8f78'}
          roughness={1}
        />
      </mesh>

      {/* Real Fort Kochi: surveyed terrain, streets and building footprints. */}
      <FortKochiCity night={night} radius={CITY_RADIUS} center={WORLD_CENTER} />

      {/* The hero landmark, on its real spot at the centre of Veli Ground. */}
      <group position={[VELI_GROUND[0], 0, VELI_GROUND[1]]}>
        <RainTree night={night} />
      </group>

      {/*
        The play park, east of the tree. Mounted with NO transform on purpose:
        it is already built in surveyed world metres, and its published crowd
        zones are in the same frame, so wrapping it in a positioned group would
        desync the park from its own zone contract.
      */}
      <VeliPark night={night} phase={phase} />

      {/* Sky events follow the view, so they read wherever the player stands. */}
      <group position={[WORLD_CENTER[0], 0, WORLD_CENTER[1]]}>
        {night > 0.35 && <SkyLanterns />}
        {night > 0.3 && <Fireworks intensity={intensity} />}
      </group>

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
            maxDistance={320}
            maxPolarAngle={Math.PI / 2 - 0.04}
            target={ORBIT_TARGET}
          />
        </>
      )}
    </>
  )
}
