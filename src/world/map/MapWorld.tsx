/**
 * The world, as the aerial map draws it: the same modules the game mounts, in
 * the same places, minus everything that moves or costs (crowd, people, boats,
 * fireworks, lanterns, the night grade, shadows, the player).
 *
 * Mounts mirror `Scene.tsx`. Keep the two in step when a piece moves frame.
 */

import { memo } from 'react'
// For its side effect, and before anything can compile a shader: see the file.
import '../grade/lightCulling'
import FortKochiCity from '../city'
import BackdropTown from '../city/TownBackdrop'
import { CITY_RADIUS } from '../city/radius'
import { onLand } from '../city/extent'
import { CHANNEL, OPEN_WATER, TREE, BRIDGE, WALKWAY } from '../marine/composition'
import { Backwaters, waterHeightAt } from '../marine/water'
import { Island } from '../marine/island'
import Walkway from '../marine/walkway'
import RainbowBridge from '../marine/bridge'
import ThoppumpadyBridge from '../bridges/thoppumpady'
import BridgeOverlook from '../marine/overlook'
import JettyPier, { inJettyFootprint } from '../marine/jetty'
import WaterMetroTerminal, { inWaterMetroFootprint } from '../marine/watermetro'
import Breakwater from '../marine/breakwater'
import FishPen from '../marine/fishpen'
import BankRail from '../marine/bankrail'
import { BRIDGE_NAV } from '../navigation'
import BoundaryFence from '../fence/BoundaryFence'
import LighthousePlot from '../lighthouse/LighthousePlot'
import Beach from '../beach'
import BoatTrips from '../marine/trips'
import GiantWheelPlot from '../giantwheel/GiantWheelPlot'
import ColumbusRide from '../columbus/ColumbusRide'
import SantaSleigh from '../santa/SantaSleigh'
import KochiSign from '../kochisign/KochiSign'
import FlashTower from '../flashtower/FlashTower'
import RainTree from '../RainTree'
import { RAIN_TREE } from '../marine/composition'
import Stalls from '../shops/Stalls'
import StallGameBooths from '../stallgames/StallGameBooths'
import PhotoSpots from '../photospots/PhotoSpots'
import Pappanji, { IslandLights } from '../pappanji'
import { Stage } from '../stage'
import { VeliDj, useDjBeatClock } from '../veli/dj'
import VeliPark from '../veli/park'
import { VELI_TO_WORLD } from '../veli/frame'
import type { Daylight } from '../daylight'

const WATER_HOLES = [OPEN_WATER, CHANNEL] as const
const CENTER: [number, number] = [TREE[0], TREE[1]]
const VELI_OFFSET: [number, number, number] = [VELI_TO_WORLD[0], 0, VELI_TO_WORLD[1]]
const railGap = (x: number, z: number) => inJettyFootprint(x, z, 1) || inWaterMetroFootprint(x, z, 1)
/** A day away from midnight: the Pappanji stands, unburnt. */
const NOT_MIDNIGHT = 24 * 3600

function MapWorld({ daylight }: { daylight: Daylight }) {
  const night = daylight.nightFactor
  const beat = useDjBeatClock()
  return (
    <>
      <color attach="background" args={[daylight.skyColor]} />
      <ambientLight intensity={daylight.ambientIntensity + 0.25} color={daylight.hemiSkyColor} />
      <hemisphereLight
        intensity={daylight.hemiIntensity}
        color={daylight.hemiSkyColor}
        groundColor={daylight.hemiGroundColor}
      />
      <directionalLight
        position={[daylight.lightPosition[0] + CENTER[0], daylight.lightPosition[1], daylight.lightPosition[2] + CENTER[1]]}
        intensity={daylight.sunIntensity}
        color={daylight.sunColor}
      />

      <FortKochiCity night={night} radius={CITY_RADIUS} center={CENTER} roads={false} buildings={false} waterHoles={WATER_HOLES} />
      <BackdropTown night={night} />

      <group position={[RAIN_TREE[0], 0, RAIN_TREE[1]]}>
        <RainTree night={night} />
      </group>
      <StallGameBooths night={night} />

      <group position={VELI_OFFSET}>
        <Pappanji night={night} secondsToMidnight={NOT_MIDNIGHT} replayHourly={false} />
        <Stalls night={night} />
        <Stage night={night} cast={[]} preset="warm" bpm={110} energy={0.4} message="" />
        <VeliDj night={night} phase={0} clock={beat} />
        <VeliPark night={night} phase={0} />
      </group>

      <Backwaters night={night} shape={WATER_HOLES} bankAt={onLand} level={-2.4} reflectorCapacity={24} />
      <Island night={night} />
      <IslandLights night={night} />
      <Walkway night={night} path={WALKWAY} waterSide="right" railGap={railGap} />
      <JettyPier night={night} />
      <WaterMetroTerminal night={night} waterHeightAt={waterHeightAt} />
      <Breakwater />
      <FishPen night={night} />
      <BankRail night={night} />
      <group position={[BRIDGE[0], -2.4, BRIDGE[1]]} rotation={[0, Math.PI / 2, 0]}>
        <RainbowBridge night={night} />
      </group>
      <ThoppumpadyBridge night={night} />
      <BridgeOverlook night={night} bridge={BRIDGE_NAV} />
      <PhotoSpots night={night} />
      <BoundaryFence night={night} />
      <LighthousePlot />
      <Beach night={night} animate={false} />
      <BoatTrips night={night} live={false} />
      <GiantWheelPlot />
      <ColumbusRide night={night} live={false} />
      <SantaSleigh night={night} />
      <KochiSign night={night} />
      <FlashTower night={night} live={false} />
    </>
  )
}

export default memo(MapWorld)
