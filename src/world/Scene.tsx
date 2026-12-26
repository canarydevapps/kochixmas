import { OrbitControls, Stars } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { memo, useEffect, useMemo, type ComponentProps } from 'react'
import { STATE, type PlayerState } from '../net/protocol'
import type { RoomApi } from '../net/useRoom'
import { localPose, setLocalPose } from '../player/localPose'
import RemotePlayers from './RemotePlayers'
import { GreetingsWorld } from './greetings'
import { PhotoModeRig, SocialLayer } from './social'
import { EVENT } from '../event'
import { serverNow } from '../net/serverClock'
import { useCountdown } from '../hooks/useCountdown'
import { useKochiHour } from '../hooks/useDaylight'
import type { SpatialAudioApi } from '../audio/useSpatialAudio'
import Crowd from './Crowd'
import NightGrade from './grade'
import StagedMount from './loading/StagedMount'
import StaticShadows from './grade/StaticShadows'
import { fogForHour } from './grade/atmosphere'
// For its side effect, and before anything can compile a shader: see the file.
import './grade/lightCulling'
import { BRIDGE_NAV, getPlayerNav, safeSpawn } from './navigation'
import { Backwaters } from './marine/water'
import { Island } from './marine/island'
import Walkway from './marine/walkway'
import RainbowBridge from './marine/bridge'
import ThoppumpadyBridge from './bridges/thoppumpady'
import BridgeOverlook from './marine/overlook'
import BoundaryFence from './fence/BoundaryFence'
import LighthousePlot from './lighthouse/LighthousePlot'
import Beach from './beach'
import GiantWheelPlot from './giantwheel/GiantWheelPlot'
import ColumbusRide from './columbus/ColumbusRide'
import { withColumbus, withColumbusGround } from './columbus/nav'
import SantaSleigh from './santa/SantaSleigh'
import KochiSign from './kochisign/KochiSign'
import FlashTower from './flashtower/FlashTower'
import CarnivalParade from './parade/CarnivalParade'
import Carnival from './carnival/Carnival'
import { withCarnival } from './carnival/nav'
import PappanjiBoard from './pappanjiboard/PappanjiBoard'
import { withFlashGround, withFlashTower } from './flashtower/nav'
import { withParkPlay } from './veli/park/play/nav'
import { Boats } from './marine/boats'
import JettyPier, { inJettyFootprint } from './marine/jetty'
import WaterMetroTerminal, { inWaterMetroFootprint } from './marine/watermetro'
import Breakwater from './marine/breakwater'
import FishPen from './marine/fishpen'
import BankRail from './marine/bankrail'
import BoatTrips, { remoteGroundHeight, withBoatRides } from './marine/trips'
import { waterHeightAt } from './marine/water'
import {
  TREE, RAIN_TREE, WALKWAY, BRIDGE, CHANNEL, OPEN_WATER, BOAT_LANES, LANE_HALF_WIDTH, CRUISE_LANE,
} from './marine/composition'
import Fireworks from './Fireworks'
import RainTree from './RainTree'
import FriendsLayer from './friends/FriendsLayer'
import SkyDome from './SkyDome'
import SkyLanterns from './SkyLanterns'
import PassportMarkers from './passport/PassportMarkers'
import StarHunt from './starhunt/StarHunt'
import LanternLayer from './lanterns/LanternLayer'
import ActivitiesLayer from './activities/ActivitiesLayer'
// The controller with the local player's emotes plugged into its `emote` prop
// (cheer at midnight, keys 1-5). Same props; see midnight/LocalEmoteController.
// Wrapped once more by the dance game, which pauses walking while its panel is
// open; it still goes through midnight/LocalEmoteController.
import ThirdPersonController from './dancegame/DanceAwareController'
import { DanceGameRig } from './dancegame'
import { surfaceSpeedFactor } from './avatar/speed'
import FortKochiCity from './city'
import BackdropTown from './city/TownBackdrop'
import FarLand from './backdrop'
import Pappanji, { IslandLights } from './pappanji'
import Stalls from './shops/Stalls'
import HeldFood from './food/HeldFood'
import StallGameBooths from './stallgames/StallGameBooths'
import PhotoSpots from './photospots/PhotoSpots'
import StarLanterns from './festive/StarLanterns'
import { Stage, ledMessageAt, programmeAt } from './stage'
import { VeliDj, useDjBeatClock } from './veli/dj'
import VeliPark from './veli/park'
import { STAGE, rigToVeli } from './veli/dj/danceZone'
import { veliToWorld } from './veli/frame'
import type { AvatarAnimState } from './avatar/animations'
import type { AvatarAppearance } from './avatar/AvatarRig'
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
/**
 * The world is now measured from Marine Drive Ground, the origin of
 * `marine/survey.ts`. The festival modules below were written against Veli
 * Ground in the old Fort Kochi frame, so they are carried here by a single
 * group offset rather than rewritten -- one transform, in one place, instead
 * of edits scattered through eight modules.
 */
export const WORLD_CENTER: [number, number] = [TREE[0], TREE[1]]
/**
 * Carries the whole Veli cluster -- tree, DJ, park, stalls, stage -- onto the
 * composed site in ONE transform. Their arrangement relative to each other is
 * the real surveyed one and stays untouched; only the cluster moves.
 */
const VELI_TO_MARINE: [number, number, number] = [
  TREE[0] - VELI_GROUND[0],
  0,
  TREE[1] - VELI_GROUND[1],
]
/**
 * How far out the city is built. Deliberately TIGHT: the festival -- ground,
 * tree, park, promenade, bridge and the water -- fits inside about 420 m, and
 * everything past that is city the visitor never walks to. A wide radius cost
 * frame rate and made the festival itself look small in frame.
 */
/**
 * Metres of terrain built around WORLD_CENTER. Lives in `city/radius.ts` and is
 * re-exported here for the scene's existing consumers: navigation needs the
 * same number and cannot import a `.tsx`, so a declaration here is a
 * declaration only one of the two users can reach.
 */
export { CITY_RADIUS } from './city/radius'
/*
 * Imported SEPARATELY as well, because a re-export does not bind the name in
 * this module -- `export { X } from './y'` forwards X to importers and leaves
 * X undefined here. This scene uses the value itself, below.
 */
import { CITY_RADIUS } from './city/radius'
import { onLand } from './city/extent'
import { OPENING_CAMERA_POSITION, OPENING_CAMERA_TARGET } from './openingView'

/** Frozen at module scope: a fresh array each render would rebuild the
 *  terrain geometry on every frame the scene re-renders. The water surface
 *  uses the same shape and has the same rule. Passing it inline cost ~970 ms
 *  per countdown tick on an Intel UHD laptop (1.7 FPS), measured. */
const WATER_HOLES = [OPEN_WATER, CHANNEL] as const
/** Other players' feet: on a trip boat, the landing, the Flash Tower's platform, or in one of its seats. */
const REMOTE_GROUND = withColumbusGround(withFlashGround(remoteGroundHeight))
/** The social layer's ground: 0 everywhere, but a Flash Tower rider's tags ride up with the seat. */
const SOCIAL_GROUND = withColumbusGround(withFlashGround(() => 0))

/*
 * Scene re-renders once a second, because the countdown lives in App. These
 * modules take only slow-changing props (night shifts once a minute) yet cost
 * ~60 ms each to re-render, so they skip the tick unless their props change.
 */
const StallsMemo = memo(Stalls)
const VeliParkMemo = memo(VeliPark)
const BackwatersMemo = memo(Backwaters)
const WalkwayMemo = memo(Walkway)
const IslandMemo = memo(Island)
const IslandLightsMemo = memo(IslandLights)

/**
 * Where the promenade's water-edge railing opens for the boat jetty.
 *
 * MODULE SCOPE on purpose: `WalkwayMemo` is memoised on its props, so an inline
 * arrow here would be a new function every render and would rebuild the whole
 * promenade -- paving, hedge, every lamp and palm -- on each one.
 *
 * The 1 m pad is `festivalSolids`', character for character. That file opens the
 * railing COLLIDER over the same footprint; if these two ever disagree the
 * player walks through a rail they can see or bounces off one they cannot, and
 * this project has shipped both.
 */
const jettyRailGap = (x: number, z: number) =>
  // ...and the Kochi Water Metro terminal's gate, the second pier, by the same rule.
  inJettyFootprint(x, z, 1) || inWaterMetroFootprint(x, z, 1)

/*
 * Framed like the reference photographs: taken from standing height, well back,
 * looking slightly UP into the crown. The canopy is 69 m across but only 25 m
 * to the apex, so any camera above the apex flattens it into a disc and throws
 * away the mushroom silhouette that makes the tree recognisable.
 */
/*
 * The opening shot, framed by measurement rather than by eye.
 *
 * It has been pulled in twice. The original rig sat 104 m down-frame at 118 m
 * of height looking at z=-96, which left the bridge 290 m out and gave most of
 * the frame to empty promenade. The first correction helped the composition
 * and not the picture: still 88 m up and 177 m from the tree, which is far
 * enough that distance fog ate the subject.
 *
 * This one sits 133 m from the tree, 190 m from the bridge and 74 m from the
 * jetty, at about 22 degrees of elevation -- high enough to read as an
 * establishing shot, close enough that the festival fills the frame, which is
 * the whole point of compacting the site. Check these distances against the
 * fog planes below whenever either moves; they are a pair.
 */
// The numbers live in `openingView.ts` now: the Pappanji, both stages and the
// giant wheel plot are turned to face this camera and read it from there.
const ORBIT_POSITION: [number, number, number] = [...OPENING_CAMERA_POSITION]
const ORBIT_TARGET: [number, number, number] = [...OPENING_CAMERA_TARGET]

/*
 * Vehicle audio. The traffic renderer reuses its state array and the objects
 * inside it between frames, so this has to read them inside the callback and
 * never hold on to them. The target array is reused too, for the same reason:
 * this runs every frame and must not allocate.
 *
 * All three vehicle sounds are silent until real recordings exist, so right now
 * this moves nothing you can hear. It is wired because the alternative is
 * discovering the seam on the night.
 */
/*
 * Vehicle audio is parked, not deleted. The traffic simulation and its
 * left-hand lane model are still in src/world/traffic and still correct;
 * this scene simply does not mount them, because the streets are off. If
 * traffic comes back, this is the Doppler feed it needs -- see git history
 * for feedVehicleAudio, which turned VehicleState into MoverSpec.
 */


/**
 * The animator has six states; the wire has four. Mapping is explicit and
 * exhaustive so adding an emote fails the build here rather than silently
 * broadcasting someone as standing still while they dance.
 */
const WIRE_STATE: Record<AvatarAnimState, PlayerState> = {
  idle: STATE.IDLE,
  walk: STATE.WALK,
  jog: STATE.RUN,
  wave: STATE.CHEER,
  dance: STATE.CHEER,
  cheer: STATE.CHEER,
}

/**
 * You arrive just outside the canopy, facing the lit crown -- snapped onto
 * ground the collision solver agrees you can stand on, rather than trusting a
 * hand-picked pair of numbers to stay clear as the layout moves.
 */
/*
 * Worked out on first use, not at import: `safeSpawn` builds the whole
 * collision world, MEASURED at 0.5-1.9 s, and at import time that ran before
 * the lobby could paint anything. Now it is built while the world mounts.
 */
let spawnPoint: [number, number, number] | null = null
const spawn = (): [number, number, number] => (spawnPoint ??= (() => {
  // `?spawn=dj` (or `?spawn=dj-back`): start at the big stage's barrier, or
  // behind its video wall, to check the show and the PA without a long walk.
  const wanted = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('spawn')
  if (wanted === 'dj' || wanted === 'dj-back') {
    const [vx, vz] = wanted === 'dj' ? rigToVeli(STAGE.barrierForward + 4, 0) : rigToVeli(STAGE.deckBack - 14, 0)
    const [x, z] = safeSpawn(...veliToWorld(vx, vz))
    return [x, 0, z]
  }
  // `?spawn=x,z[,headingDeg]` (dev only): stand at an exact world spot, for
  // checking one bank or corner without the walk.
  const at = import.meta.env.DEV && wanted ? wanted.split(',').map(Number) : null
  if (at && at.length >= 2 && at.every(Number.isFinite)) {
    const [x, z] = safeSpawn(at[0], at[1])
    return [x, 0, z]
  }
  // The TRUNK, not the frame anchor: the tree moved west and the spawn with it.
  const [x, z] = safeSpawn(RAIN_TREE[0], RAIN_TREE[1] + 44)
  return [x, 0, z]
})())

/** `?spawn=x,z,headingDeg`'s heading, radians; 0 (north) otherwise. */
const SPAWN_HEADING: number = (() => {
  if (typeof window === 'undefined' || !import.meta.env.DEV) return 0
  const at = (new URLSearchParams(window.location.search).get('spawn') ?? '').split(',').map(Number)
  return at.length >= 3 && Number.isFinite(at[2]) ? (at[2] * Math.PI) / 180 : 0
})()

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
  /** Walking the world as your avatar, in third person. */
  inWorld: boolean
  /** The chosen avatar's look, from the entry panel. */
  appearance: AvatarAppearance
  /** Shared audio engine, owned by App so the mixer UI can reach it too. */
  audio: SpatialAudioApi
  /** 0..1 through the evening. Families early, thinning crowd near midnight. */
  phase: number
  /** The room socket. Reports 'offline' and renders nobody with no server. */
  room: RoomApi
  /** Players this visitor has blocked: neither heard nor seen. */
  blockedIds: ReadonlySet<string>
  /**
   * Called once, when the first frame of the world has been drawn. The canvas
   * is empty until then while the shaders compile in the background; App shows
   * a still backdrop in the meantime and takes it down on this. Must be a
   * stable function -- Scene is memoised on its props.
   */
  onFirstFrame?: () => void
}

/*
 * The only two things in the world that need the countdown to the second.
 * They read it themselves, so the tick re-renders these two small subtrees
 * and not the whole scene (which cost ~140 ms a second when it lived in App).
 *
 * Seconds until midnight; negative afterwards. Drives the whole burn.
 * CAVEAT: this is the visitor's own device clock. On the night it needs a
 * server offset, or a visitor whose phone is four minutes fast will watch the
 * Pappanji catch fire while everyone around them is still counting.
 */
function useSecondsToMidnight(): number {
  const countdown = useCountdown(EVENT.target)
  return countdown.arrived ? -countdown.elapsed / 1000 : countdown.remaining / 1000
}

function LivePappanji({ night }: { night: number }) {
  return <Pappanji night={night} secondsToMidnight={useSecondsToMidnight()} />
}

/*
 * The stage's running order, on the Kochi clock. The LOOK is a fixed preset
 * now (see look.ts), so the hour is no longer part of `daylight`; this reads
 * it itself, once a minute, and only the stage re-renders when it moves.
 */
function LiveStage({ night }: { night: number }) {
  const hour = useKochiHour()
  const programme = programmeAt(hour)
  return (
    <Stage
      night={night}
      cast={programme.act.cast}
      preset={programme.act.lighting}
      bpm={programme.bpm}
      energy={programme.energy}
      message={ledMessageAt(hour)}
    />
  )
}

function LiveSocialLayer(props: Omit<ComponentProps<typeof SocialLayer>, 'secondsToMidnight'>) {
  return <SocialLayer {...props} secondsToMidnight={useSecondsToMidnight()} />
}

/*
 * Memoised: App re-renders every second for the HUD countdown, and every prop
 * here is kept stable across that tick (see App), so the world skips it.
 */
/*
 * Mounted in the FIRST commit; everything else follows a part per frame while
 * the driver compiles what is already in (loading/StagedMount.tsx). The frame
 * owner and the camera rig, plus EVERY component that carries a light: three
 * keys lit shaders on the light count, so a light mounted later would throw
 * away the programs compiled before it. Adding a light to another component?
 * Add that component here (a dev build warns when one is missing).
 */
const UPFRONT: readonly unknown[] = [
  AudioListenerRig, NightGrade, StaticShadows, ThirdPersonController,
  RainTree, LivePappanji, LiveStage, VeliDj, IslandLightsMemo, RainbowBridge, Fireworks,
]

export default memo(Scene)

function Scene({
  daylight,
  intensity,
  inWorld,
  appearance,
  audio,
  phase,
  room,
  blockedIds,
  onFirstFrame,
}: SceneProps) {
  const night = daylight.nightFactor
  // Fog near/far for this look: grade/atmosphere.ts.
  const fogRange = fogForHour(daylight.hour)

  /**
   * ONE beat clock for the whole festival. The DJ rig owns it and the dance
   * floor borrows it, so the lights and the bodies move on the same kick.
   * Without this the crowd ran a private clock on the same seed -- which
   * matches from mount, but a remount leaves the dancers off the rig's grid.
   */
  const beat = useDjBeatClock()

  /**
   * The solid world. ~150 ms to build, once, lazily -- so it is created here
   * during world load rather than being paid for inside the first frame.
   */
  // Wrapped so the player can ride the trip boats (`marine/trips/ride.ts`).
  // Only once the player is in: built in the lobby's first commit it held up
  // the shader compile behind it (loading/StagedMount.tsx). Parts that need the
  // solids during the build (star hunt, greetings) still build them there.
  // And ride the Flash Tower's seats (`flashtower/nav.ts`).
  // Park play (swings, seesaws, slides ...): `veli/park/play/nav.ts`.
  const nav = useMemo(() => (inWorld ? withColumbus(withCarnival(withParkPlay(withFlashTower(withBoatRides(getPlayerNav()))))) : null), [inWorld])

  /*
   * Hand the PA the SAME beat clock the rig's lights run on. Without this the
   * music keeps its own bar line and drifts visibly against the light flashes
   * -- the kick and the strobe pull apart over a few minutes, which reads as
   * the lights being broken rather than the sound.
   */
  audio.useBeatClock(beat)

  /*
   * The evening's phase, from the scene's own clock rather than the audio
   * engine re-deriving it. Crowd murmur rises with the real crowd.
   */
  audio.setPhase({ phase })

  /*
   * Cadence scales with leg length. Without the real height, step rate drifts
   * about 5% from what the avatar's own gait solver is doing.
   */
  audio.setAvatarHeight(appearance.height)
  // The sun/moon are modelled relative to the origin, so shift the key light to
  // wherever we are standing or its shadow frustum misses the world entirely.
  const keyLight: [number, number, number] = [
    daylight.lightPosition[0] + WORLD_CENTER[0],
    daylight.lightPosition[1],
    daylight.lightPosition[2] + WORLD_CENTER[1],
  ]

  return (
    <StagedMount upfront={UPFRONT}>
      <AudioListenerRig audio={audio} />

      <color attach="background" args={[daylight.skyColor]} />
      {/* Blends the fogged horizon into the sky; removes the hard band. */}
      <SkyDome horizon={daylight.fogColor} zenith={daylight.skyColor} />
      {/*
        Per look, from `grade/atmosphere.ts` -- the one place the fog numbers
        live, with the measurements behind them. In daylight the fog colour IS
        the pale sky, so distance fog does not read as atmosphere there -- it
        reads as a blank frame; the whole festival now sits inside `near` and
        the haze starts out over the open sea. Linear on purpose: a FogExp2
        would change every shader's program key (grade/shaderWarmup.ts).
      */}
      <fog attach="fog" args={[daylight.fogColor, fogRange.near, fogRange.far]} />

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
      {/* The look is fixed, so the map above is drawn when it can have changed, not every frame. */}
      <StaticShadows lookKey={daylight} />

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
        Surveyed terrain only. The streets and the background blocks are off:
        the grounds are closed to traffic on the night anyway, and at this
        framing the city was reading as clutter around the festival rather
        than as a place. Flip `roads`/`buildings` back on to get them back.
      */}
      <FortKochiCity
        night={night}
        radius={CITY_RADIUS}
        center={WORLD_CENTER}
        roads={false}
        buildings={false}
        /*
         * The composed backwaters, cut OUT of the land rather than painted
         * over it. Terrain fills its whole view square with ground at y = 0
         * while the water mesh sits at y = -2.4 (the sea wall drop), so
         * without this the land simply covered the water: measured 150 m of
         * ground floating over the backwaters, from the shoreline out to
         * x = 205.5 -- exactly the stretch that is meant to read as river
         * beside the walkway.
         */
        waterHoles={WATER_HOLES}
      />
      {/* Backdrop town edge west of Tree Side's fence, rows 9-15: src/world/city/backdropTownPlan. */}
      <BackdropTown night={night} />
      {/* The far land past the festival's edge, every side but the jetty's and the Flash Tower's: src/world/backdrop. */}
      <FarLand night={night} />

      {/* The hero landmark, on its real spot at the centre of Veli Ground. */}
      <group position={[RAIN_TREE[0], 0, RAIN_TREE[1]]}>
        <RainTree night={night} />
      </group>
      {/* Ring toss and balloon shoot booths, world frame: src/world/stallgames. */}
      <StallGameBooths night={night} />

      {/*
        People. Rebased onto surveyed metres, so agent coordinates and the
        camera are finally the same space and the LOD is right by construction.
        No transform: `center` moves the dance floor, the lanes, the play zones
        and every clamp together.

        `phase` is what fills the floor -- 38 dancers early, 319 by mid-evening,
        front-biased and facing the decks.
      */}
      <Crowd
        night={night}
        phase={phase}
        density={1}
        center={WORLD_CENTER}
        beat={beat}
        /*
         * The player as a physical presence: heads turn at 3.4 m, people step
         * aside at 1.75 m, and a hard radial clamp at 0.62 m that nobody gets
         * inside. `localPose` is passed as the object, not a copy -- it must
         * be the same stable mutable reference every frame, which is also why
         * this cannot be spread or cloned here.
         *
         * null in orbit mode on purpose, so a stale pose from a previous
         * visit does not haunt the crowd while nobody is in the world.
         */
        player={inWorld ? localPose : null}
      />

      {/*
        Everything below was written in the old Fort Kochi frame, against Veli
        Ground and the Parade Ground. Rather than rewrite eight modules'
        coordinates -- and risk the silent off-by-a-kilometre that has bitten
        this project twice -- they are carried onto the Marine Drive site by
        ONE offset, declared once, in one place.
      */}
      <group position={VELI_TO_MARINE}>
        {/*
          The Pappanji at the Parade Ground, on the area centroid of the real
          surveyed outline. It is 1.6 km north of here, so it is beyond the fog
          from Veli Ground -- it exists and burns on time, but you cannot yet
          travel to watch it. That journey is the next thing to build.
        */}
        <LivePappanji night={night} />

        {/*
          The stall band. Eleven stalls ring the tree at 19 m -- deliberately
          inside the 34.6 m crown, in the warm pool of light, with 3.5 m of
          headroom under the lowest rim. The ring is arc-limited to miss the
          park's compound wall to the east and the dance floor to the west.
          The other 66 stalls line the Parade Ground boundary.
        */}
        <StallsMemo night={night} />
        {/* A paper nakshatram at every stall: the Kerala Christmas star. */}
        <StarLanterns night={night} />

        {/*
          The main stage, on Party Side west of the DJ (stage/site.ts),
          facing the Pappanji on his island across the canal, over its own
          audience. The running order drives it: who is on the deck, the
          lighting preset, the tempo and what the LED wall says all come from
          the hour, so at 21:00 it is a folk set and by 23:30 it is the DJ build.
        */}
        <LiveStage night={night} />

        <RemotePlayers room={room} blockedIds={blockedIds} groundHeight={REMOTE_GROUND} />

        {/*
          Emotes, name tags, the shared midnight count and the lantern release.
          Mounted OUTSIDE VELI_TO_MARINE: like the room, it works in world
          metres, so carrying it by the Veli offset would put every name tag
          1.6 km north of the body it belongs to.

          `getSecondsToMidnight` is passed as well as the prop on purpose. The
          prop only changes when this component re-renders, which is once a
          second -- right for the digit being drawn, wrong for the strike,
          which has to land on a frame. Up to a second late is exactly what a
          shared moment cannot be.
        */}
        <LiveSocialLayer
          active={inWorld}
          selfId={room.selfId}
          getSelf={() => localPose}
          sample={room.sample}
          groundHeight={SOCIAL_GROUND}
          blockedIds={blockedIds}
          phase={phase}
          getSecondsToMidnight={() => (EVENT.target.getTime() - serverNow()) / 1000}
        />
        <PhotoModeRig getSelf={() => localPose} groundHeight={() => 0} />

        {/*
          The DJ rig, west of the tree. Like the park, it is already in surveyed
          metres and placed relative to the trunk, so it mounts with no transform.
        */}
        <VeliDj night={night} phase={phase} clock={beat} />

        {/*
          The play park, east of the tree. Mounted with NO transform on purpose:
          it is already built in surveyed world metres, and its published crowd
          zones are in the same frame, so wrapping it in a positioned group would
          desync the park from its own zone contract.
        */}
        <VeliParkMemo night={night} phase={phase} />

        {/* Sky events follow the view, so they read wherever the player stands. */}
      </group>

      {/*
        No traffic. With the street network off there is nothing for vehicles
        to drive on, and the police close these grounds on the night anyway,
        so nothing was ever driving near the festival.
      */}

      {/* Everyone else in the room. Nothing renders when there is no server. */}
      {/* Greeting cards: click/tap targets on players and sparkles; world space. */}
      <GreetingsWorld active={inWorld} sample={room.sample} blockedIds={blockedIds} />
      {/* Friends: gold markers, edge pointers, the rain-tree meeting light. World space. */}
      <FriendsLayer active={inWorld} sample={room.sample} />

      {/*
        Marine Drive. These three are written in the survey frame that this
        scene is now measured in, so they carry no transform at all -- the
        bridge deck meets the walkway at [71.27, 226.28] because that is one
        shared OpenStreetMap node, not because anything was nudged.
      */}
      {/*
        The night grade and bloom. A full-screen pass has to live inside the
        Canvas, so only this file can mount it. It claims the render loop at
        useFrame priority 1 -- nothing else in the app may do that, and future
        post-processing belongs inside its chain rather than in a second pass.
        Below nightFactor 0.04 it short-circuits and daylight costs nothing.
      */}
      <NightGrade night={night} onFirstFrame={onFirstFrame} />

      {/*
        The water sits 2.4 m BELOW the promenade, not 6 cm above it. The
        walkway builds its walking surface at y=0 with a sea wall dropping
        SEA_WALL_DROP = 2.4 m to the water, so level={0.06} had the promenade
        nominally under water and the bridge deck standing 2.4 m in the air at
        the end of the path. It also made the boat air-draft sum come out in
        the wrong frame -- see the bridge mount below.
      */}
      <BackwatersMemo night={night} shape={WATER_HOLES} bankAt={onLand} level={-2.4} reflectorCapacity={24} />

      {/*
        The soil island in the middle of the canal, with the big Pappanji on it.

        Mounted AFTER the water and with no transform. After, because its foam
        line is a transparent band lying 3 cm above the surface and wants the
        water already in the depth buffer; with no transform, because every
        vertex is built at its world position from `marine/island/islandSite`,
        which is the same contract the effigy's feet and the floodlights stand
        on. A positioned group here would move the drawn bank away from the
        numbers everything else is placed by.

        The island is NOT cut out of `WATER_HOLES`, deliberately: leaving it
        inside the channel ring is what makes it unwalkable -- `groundAt`
        refuses to stand a body on water -- so it is a safe burn spot with no
        collider that can go stale. See the module header.
      */}
      <IslandMemo night={night} />

      {/*
        The island's floodlights, lamp ring, fire light and the red pool and
        reflection on the canal.

        No `origin` prop, deliberately: this group has no transform, exactly
        like `IslandMemo` above, and the rig builds every position in world
        survey metres from the same `marine/island` contract the soil and the
        effigy's feet stand on. Passing an origin here would light a spot the
        island is not at -- the market LOD bug, in a different frame.

        The fire light inside this rig used to flicker on three summed sines at
        11.3, 27.1 and 43.7 Hz -- 11 to 44 reversals a second on the brightest
        light in the world, at midnight, squarely inside the photosensitive
        seizure band -- because "flicker" never looked like "strobe" to anyone
        reading the code. It now goes through `safeFlicker` in flashSafety.ts,
        bounded in rate AND depth. Do not reintroduce a raw sine here.
      */}
      <IslandLightsMemo night={night} />
      <WalkwayMemo night={night} path={WALKWAY} waterSide="right" railGap={jettyRailGap} />

      {/*
        The boats. Lanes are the one thing here OSM could not supply, so they
        are drawn rather than surveyed -- declared as such in composition.ts.

        Air draft is 1.888-1.919 m across the three launch classes against the
        bridge's 1.97 m clearance, so passengers really do duck going under;
        the module asserts that on mount rather than letting it rot into a
        clipped roof. It is still sized against 1.97 even though the bridge now
        reports 2.10, deliberately: a margin handed back by one module gets
        spent by the next without either noticing.

        `count` is LAUNCHES. The cruise vessel is additional and rides lane 4,
        her own circuit of the open bay -- she clears neither the bridge
        (6.085 m of air draft) nor the turn into the pontoon, so she is kept
        out of the channel by having nowhere in it to go, not by a flag.
      */}
      <Boats
        night={night}
        routes={BOAT_LANES}
        count={14}
        laneHalfWidth={LANE_HALF_WIDTH}
        cruiseLane={CRUISE_LANE}
        waterHeightAt={waterHeightAt}
      />
      {/*
        The pier. Replaces boats/Jetty, which is now dead: it built in a frame
        where still water is y = 0, so in this composition (water at -2.4) its
        piles hung 2.4 m in the air, and it claimed the same 'jetty' water
        reflector key. Both cannot be mounted.

        No transform and no geometry props -- every coordinate comes from
        composition.JETTY through the module's own (s,t) frame, so the pier
        follows the centreline if it is ever re-seated again.
      */}
      <JettyPier night={night} />
      {/*
        The Kochi Water Metro terminal: the second, non-luxury pier, to the
        right of the jetty as you look out at the water. World metres, no
        transform; see marine/watermetro/waterMetroSite.ts.
      */}
      <WaterMetroTerminal night={night} waterHeightAt={waterHeightAt} />
      {/* Concrete tetrapods along the sea wall: one InstancedMesh, one draw call. */}
      <Breakwater />
      {/* The beach's boat landing, the yacht trip and the Board / Get off prompts. Two draw calls. */}
      <BoatTrips night={night} />
      {/* Fish pen round the Pappanji's island: fence, net and swimming fish. 4 draw calls. */}
      <FishPen night={night} />
      {/* The canal railing and its fingerposts: 2 draw calls. See marine/bankrail. */}
      <BankRail night={night} />
      {/* Food held in people's right hands, at the scene root (world metres). */}
      <HeldFood night={night} />
      {/*
        The bridge module builds its deck along LOCAL +x. Our walkway runs
        north-south and the channel runs east-west, so the deck has to be
        turned a quarter turn to carry the path ACROSS the water. Mounted at
        yaw 0 it ran along the channel instead of over it -- the arch spanned
        nothing, and the comment here used to claim the opposite.
        Rotating +x by PI/2 about Y gives -z, which is the walkway's axis.
      */}
      {/*
        Mounted at the WATERLINE, which is what the bridge module's contract
        asks for: its deck then comes out at y=0, flush with the walkway. At
        y=0 the deck was a 2.4 m step up off the end of the promenade, and its
        1.97 m navigation clearance -- measured from its own origin -- was
        really only 1.91 m over the water. Against a 1.942 m air draft that
        was 3.2 cm of INTERFERENCE, not the 2.8 cm of margin it looked like.
      */}
      <group position={[BRIDGE[0], -2.4, BRIDGE[1]]} rotation={[0, Math.PI / 2, 0]}>
        <RainbowBridge night={night} />
      </group>
      {/* Thoppumpady Bridge, map pins B9-B7 across the canal: world metres, mounts itself. */}
      <ThoppumpadyBridge night={night} />

      {/*
        The bridgeheads: aprons, benches facing the water, viewing bays at the
        parapet, and the lighting that makes the whole corner somewhere to stop
        rather than somewhere to cross.

        A SIBLING of the bridge group, not a child, and deliberately so. That
        group is mounted at the waterline and turned a quarter turn so the
        bridge module can work in its own local frame; this module already
        works in world metres, and nesting it would apply that offset and
        rotation twice. It derives every placement from BRIDGE_NAV, so it
        follows the crossing whenever the crossing moves.
      */}
      <BridgeOverlook night={night} bridge={BRIDGE_NAV} />
      {/* Group photo spots: frame stands and "Stand here" markers. World metres, no transform. */}
      <PhotoSpots night={night} />
      {/* Resolution stars on the rain tree and the wish box by the Pappanji. World metres, no transform. */}
      <ActivitiesLayer night={night} inWorld={inWorld} />

      {/* The wooden boundary fence round each land: world metres, no transform. See fence/plan.ts. */}
      <BoundaryFence night={night} />
      {/* Reserved ground for a future lighthouse: a survey ring only. See lighthouse/plot.ts. */}
      <LighthousePlot />
      {/* The beach and roped swim zone on Party Side's east shore. World metres. See beach/plan.ts. */}
      <Beach night={night} />
      {/* Reserved ground for a future giant wheel: survey lines only. See giantwheel/plot.ts. */}
      <GiantWheelPlot />
      {/* The Columbus pirate-ship swing ride on its E13 plot, on the shared clock. World metres. See columbus/site.ts. */}
      <ColumbusRide night={night} />
      {/* The Santa sleigh display on Tree Side, turned to the opening view. World metres. See santa/site.ts. */}
      <SantaSleigh night={night} />
      {/* The I ❤ KOCHI letters on the Rainbow Bridge's Tree Side plaza. World metres. See kochisign/site.ts. */}
      <KochiSign night={night} />
      {/* The Flash Tower drop ride in I14, eight seats in a row: src/world/flashtower. */}
      <FlashTower night={night} />
      {/* The Fort Kochi carnival parade round the maidan, at set times on the shared clock. World metres. See src/world/parade. */}
      <CarnivalParade night={night} />
      {/* The carnival rides west of the maidan: carousel, bumper cars, mini train. See carnival/zone.ts. */}
      <Carnival night={night} />
      {/* The Pappanji countdown board, a big screen against his toes on the island's front. World metres. See pappanjiboard/site.ts. */}
      <PappanjiBoard night={night} />

      {/*
        THE SECOND JETTY IS GONE. `marine/boatjetty`, the small landing that
        used to be mounted here at the bridge foot, was merged into `JettyPier`
        above: the 46 m pier moved up the promenade to stand beside the bridge
        and now carries the gate, the bilingual board, the ticket hut and the
        berths for both. One jetty on this water, one component for it.
      */}

      <group position={[WORLD_CENTER[0], 0, WORLD_CENTER[1]]}>
        {night > 0.35 && <SkyLanterns />}
        {night > 0.3 ? (
          <Fireworks intensity={intensity} />
        ) : (
          /*
           * Stand-in for the flash light Fireworks owns, so the scene's point
           * light COUNT never changes at dusk. three keys shader programs on
           * that count: a light appearing recompiles every lit material in the
           * scene, a multi-second freeze on an integrated GPU. Swapping one
           * point light for another keeps the key, so nothing recompiles.
           */
          <pointLight intensity={0} distance={380} decay={1.7} />
        )}
      </group>

      {/* Sky lanterns: the stand on the walkway and every lantern in the air. World metres, two draw calls. */}
      <LanternLayer />

      {/* Festival passport: faint rings over unstamped landmarks. World metres, one draw call. */}
      <PassportMarkers active={inWorld} />
      {/* Star hunt: twelve hidden golden stars and the pickup. World metres, two draw calls. */}
      <StarHunt active={inWorld} night={night} />
      {/* Dance game + dance-offs on the DJ floor; same beat clock. World metres. */}
      <DanceGameRig beat={beat} phase={phase} room={room} inWorld={inWorld} />

      {inWorld ? (
        <ThirdPersonController
          appearance={appearance}
          spawn={spawn()}
          /*
           * The solid world: walls, railings, the shoreline, the fort, canopy
           * posts, lamps, benches, stalls and the bridge deck. It replaces the
           * old groundHeightAt/bounds pair and owns sliding, substepping and
           * the no-penetration guarantee. NOTE: position.y is no longer always
           * 0 -- it reaches 2.4 m on the bridge.
           */
          nav={nav!}
          /*
           * Avatar forward is (-sin h, 0, -cos h), so heading 0 faces -z, which
           * is north. We spawn south of the tree, so 0 looks straight at it.
           * Math.PI would turn your back on the one thing you came to see.
           */
          spawnHeading={SPAWN_HEADING}
          /*
           * Sand drags, paving does not. The audio engine already classifies
           * every point against the survey, so walking speed and footstep sound
           * come from the same source of truth rather than two guesses.
           *
           * The FACTOR is now `speed.ts`'s, not a hand-set 0.65: it is 1/eta
           * from the terrain coefficients, which puts sand at 0.667 — within
           * 2.6% of the number that was here, i.e. the hand-set figure
           * vindicated rather than replaced, and now derived for every other
           * surface as well instead of only for sand. It is also the ONLY
           * place the player is charged for the ground; see the long note in
           * the controller's movement block for the double tax this ended.
           */
          surfaceSpeedAt={(x, z) => surfaceSpeedFactor(audio.surfaceAt(x, z))}
          onMove={(report) => {
            // One report, three consumers. The vector is reused by the
            // controller, so everything here reads it immediately rather
            // than keeping a reference.
            const { x, z } = report.position
            audio.setListener(x, z, report.heading)
            setLocalPose(x, z, report.heading, report.speed)
            room.publish(x, z, report.heading, WIRE_STATE[report.state])
          }}
        />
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
    </StagedMount>
  )
}
