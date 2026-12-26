import { Instance, Instances } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, Color, DoubleSide, type Group } from 'three'
import { registerReflectors, releaseReflectors } from '../water/datum'
import { inJettyFootprint } from '../jetty/jettySite'
import { inWaterMetroFootprint } from '../watermetro/waterMetroSite'
import {
  buildFurniture,
  buildGlobeSprite,
  walkwayGlow,
  type FurnitureBuild,
  type Placement,
  type WalkwayCorridor,
} from './furniture'
import {
  STATION_STEP,
  buildPaving,
  buildPavingTexture,
  buildRibbon,
  type Vec2,
  type WaterSide,
} from './paving'

/**
 * The Marine Drive Walkway, Ernakulam -- the broad paved promenade along the
 * backwaters that is the central spine of this scene.
 *
 * THE PATH IS DATA. This component owns no coordinates. It is handed the
 * surveyed centreline and builds everything along it, so moving the survey
 * moves the walkway and nothing here needs editing. Mount it with NO transform:
 * `path` is already in world metres.
 *
 *   import { WALKWAY_PATH } from '../survey'
 *   <Walkway night={daylight.nightFactor} path={WALKWAY_PATH} waterSide="right" />
 *
 * FRAME: +x east, +z SOUTH, y = 0 ground. The walking surface is at exactly
 * y = 0 -- flat for its whole length, no steps and no ramps -- so a person
 * standing at y = 0 stands on it. The slab hangs below and the sea wall drops
 * 2.4 m from the water edge.
 *
 * DRAW CALLS: 11 near, 8 beyond DETAIL_RANGE.
 *   1 stone      paving, border bands, kerbs, railing plinth, sea wall
 *   1 planting   hedge runs and their beds
 *   1 steel      the three rail runs and every banner pole
 *   1 pools      additive light pool under every lamp and palm
 *   1 globes     every bulb in the walkway, as one Points cloud
 *   1 lamp posts   1 palm trunks   1 palm fronds        (always drawn)
 *   1 balusters    1 benches       1 banners            (the LOD group)
 *
 * NO three.js LIGHTS. Not one. See the note at the top of furniture.ts: the
 * scene's light budget is spent elsewhere, so everything that glows here is
 * emissive geometry whose brightness is multiplied by `night`.
 */
export type WalkwayProps = {
  /** 0 = full daylight, 1 = full night. Comes from the scene; never a clock. */
  night: number
  /** Centreline in world metres, ordered [x, z]. The real survey. */
  path: readonly (readonly [number, number])[]
  /** Full paved width, metres. */
  width?: number
  /**
   * Which hand the backwater is on, looking along the path from `path[0]`.
   * Railings, benches, lamps and palms go on that side; planting and banners
   * on the other. For `survey.WALKWAY_PATH` this is 'right' -- the lagoon
   * shoreline runs 12-18 m off the right-hand edge for its whole length.
   */
  waterSide?: WaterSide
  seed?: number
  /**
   * Where the water-edge railing is OPEN, as a world-metre predicate.
   *
   * For a jetty, a slipway or anything else whose deck meets the kerb head on:
   * a railing drawn across that join is a fence across the only way in. The
   * caller owns the structure, so the caller owns the test -- pass a STABLE
   * function (module scope, not an inline arrow), because this component is
   * memoised on its props and a new closure each render rebuilds the whole
   * promenade.
   *
   * It must be the same predicate `navigation/festivalSolids` opens the railing
   * CAPSULES with, or the player walks through a rail they can see, or bounces
   * off one they cannot.
   */
  railGap?: (x: number, z: number) => boolean
}

/** Beyond this, balusters, benches and banners are sub-pixel on a phone. */
const DETAIL_RANGE = 260

/** Sodium-lamp warmth. Every surface gets some of this, scaled by `night`. */
const LAMP_WASH = '#ffb070'

/**
 * How hard the lamp wash hits the paving.
 *
 * Higher than anywhere else in the world (the park uses 0.18) and that is the
 * point: this is the best-lit surface in the scene and the one place a visitor
 * is guaranteed to be standing. The repeated complaint on this project is that
 * night goes unreadable; the paving is a mid-tone warm stone, and light
 * MULTIPLIES colour, so without a generous emissive floor it resolves to near
 * black after dusk however many pools are laid on top of it.
 */
const PAVING_WASH = 0.34

export default function Walkway({
  night,
  path,
  width = 12,
  waterSide = 'right',
  seed = 20261231,
  railGap,
}: WalkwayProps) {
  const build = useMemo(() => {
    const ribbon = buildRibbon(path, width, STATION_STEP)
    const paving = buildPaving(ribbon, width, waterSide, seed)
    const furniture = buildFurniture(ribbon, width, waterSide, seed, railGap)
    // A handful of samples down the path, for the LOD distance test: the
    // walkway is the better part of a kilometre long, so a single centre point
    // would switch the small furniture off while the camera stands on it.
    const probeStep = Math.max(1, Math.floor(ribbon.stations.length / 24))
    const probes: Vec2[] = []
    for (let i = 0; i < ribbon.stations.length; i += probeStep) {
      probes.push([ribbon.stations[i].x, ribbon.stations[i].z])
    }
    return {
      ribbon,
      paving,
      furniture,
      probes,
      sprite: buildGlobeSprite(),
      stone: buildPavingTexture(),
    }
  }, [path, width, waterSide, seed, railGap])

  /*
   * One texture unit covers 1 / (uvScale * repeat) metres, and the deck's uv is
   * baked at 0.35 per metre -- so 5.2 puts a tile every 0.55 m, which is just
   * under a paver. Deliberately NOT a whole number of pavers: the grain and the
   * tone are meant to be two independent scales, and a tile that lines up with
   * the joints is a tile you can see.
   */
  useEffect(() => {
    const stone = build.stone
    stone.repeat.set(5.2, 5.2)
    stone.needsUpdate = true
    return () => stone.dispose()
  }, [build])

  /*
   * The globes, offered to the water to reflect. These are the lights whose
   * gold columns run down the backwaters at night; without this the water had
   * no reflectors at all and the night surface was body colour and nothing else.
   * They never move, so this is one registration for the life of the build.
   */
  useEffect(() => {
    const globes = build.furniture.globeReflectors
    if (globes.length === 0) return
    registerReflectors('walkway', globes)
    return () => releaseReflectors('walkway')
  }, [build])

  const glow = walkwayGlow(night)
  const clamped = Math.min(1, Math.max(0, night))
  const wash = PAVING_WASH * clamped
  const poolTint = useMemo(() => new Color().setScalar(glow), [glow])
  /**
   * Puts back the value the stone grain takes out. See `grainMean`: the map is
   * a multiplier that can only darken, so the material's own colour carries the
   * level and the texture carries only the variation.
   */
  const stoneTint = useMemo(
    () => new Color().setScalar(1 / Math.max(build.stone.userData.grainMean ?? 1, 0.05)),
    [build],
  )
  const globeTint = useMemo(() => new Color().setScalar(0.35 + 1.5 * glow), [glow])

  const detail = useRef<Group>(null)
  useFrame((state) => {
    const group = detail.current
    if (!group) return
    let nearest = Infinity
    for (const probe of build.probes) {
      const dx = state.camera.position.x - probe[0]
      const dz = state.camera.position.z - probe[1]
      const d = dx * dx + dz * dz
      if (d < nearest) nearest = d
    }
    const visible = nearest < DETAIL_RANGE * DETAIL_RANGE
    if (group.visible !== visible) group.visible = visible
  })

  const { furniture } = build

  return (
    <group name="marine-drive-walkway">
      {/* Paving, border bands, kerbs, railing plinth and the sea wall. */}
      <mesh geometry={build.paving.geometry} receiveShadow>
        <meshStandardMaterial
          vertexColors
          map={build.stone}
          color={stoneTint}
          roughness={0.92}
          emissive={LAMP_WASH}
          emissiveIntensity={wash}
        />
      </mesh>

      {/* Hedge runs and the beds behind them. */}
      <mesh geometry={furniture.plantingGeometry} receiveShadow castShadow>
        <meshStandardMaterial
          vertexColors
          roughness={1}
          emissive={LAMP_WASH}
          emissiveIntensity={wash * 0.5}
        />
      </mesh>

      {/* The three rail runs, plus every banner pole. */}
      <mesh geometry={furniture.railGeometry} castShadow>
        <meshStandardMaterial
          vertexColors
          metalness={0.45}
          roughness={0.5}
          emissive={LAMP_WASH}
          emissiveIntensity={wash * 0.7}
        />
      </mesh>

      {/* Lamp posts: plinth, shaft, crossarm and arm stubs. */}
      <Instances
        limit={Math.max(1, furniture.lampPosts.length)}
        geometry={furniture.lampGeometry}
        frustumCulled={false}
        castShadow
      >
        <meshStandardMaterial
          vertexColors
          metalness={0.35}
          roughness={0.65}
          emissive={LAMP_WASH}
          emissiveIntensity={wash * 0.8}
        />
        {furniture.lampPosts.map((lamp, index) => (
          <Instance key={`lamp-${index}`} position={lamp.position} rotation-y={lamp.yaw} />
        ))}
      </Instances>

      {/* Palm trunks. Uniform scale, so the scale IS the height in metres. */}
      <Instances
        limit={Math.max(1, furniture.palmTrunks.length)}
        geometry={furniture.trunkGeometry}
        frustumCulled={false}
        castShadow
      >
        <meshStandardMaterial
          vertexColors
          roughness={0.95}
          emissive={LAMP_WASH}
          emissiveIntensity={wash * 0.75}
        />
        {furniture.palmTrunks.map((palm, index) => (
          <Instance
            key={`trunk-${index}`}
            position={palm.position}
            rotation={palm.rotation}
            scale={palm.height}
          />
        ))}
      </Instances>

      {/* Fronds. Uplit from the base, hence the stronger emissive floor. */}
      <Instances
        limit={Math.max(1, furniture.fronds.length)}
        geometry={furniture.frondGeometry}
        frustumCulled={false}
      >
        <meshStandardMaterial
          vertexColors
          roughness={0.85}
          side={DoubleSide}
          flatShading
          emissive={LAMP_WASH}
          emissiveIntensity={wash * 0.95}
        />
        {furniture.fronds.map((frond, index) => (
          <Instance
            key={`frond-${index}`}
            position={frond.position}
            rotation={frond.rotation}
            scale={frond.scale}
          />
        ))}
      </Instances>

      {/* Every pool of light on the paving. Additive, so the black rims
          vanish and two overlapping pools simply add. */}
      <mesh geometry={furniture.poolGeometry} frustumCulled={false} renderOrder={2}>
        <meshBasicMaterial
          vertexColors
          color={poolTint}
          transparent
          depthWrite={false}
          blending={AdditiveBlending}
          side={DoubleSide}
          toneMapped={false}
        />
      </mesh>

      {/* Every globe in the walkway, as one Points call. */}
      <points geometry={furniture.bulbGeometry} frustumCulled={false} renderOrder={3}>
        <pointsMaterial
          size={1.7}
          sizeAttenuation
          vertexColors
          map={build.sprite}
          color={globeTint}
          transparent
          depthWrite={false}
          blending={AdditiveBlending}
          toneMapped={false}
        />
      </points>

      <group ref={detail}>
        {/* Railing balusters. */}
        <Instances
          limit={Math.max(1, furniture.balusters.length)}
          geometry={furniture.balusterGeometry}
          frustumCulled={false}
        >
          <meshStandardMaterial
            vertexColors
            metalness={0.45}
            roughness={0.55}
            emissive={LAMP_WASH}
            emissiveIntensity={wash * 0.7}
          />
          {furniture.balusters.map((post, index) => (
            <Instance key={`baluster-${index}`} position={post.position} rotation-y={post.yaw} />
          ))}
        </Instances>

        {/* Benches, facing the water. */}
        <Instances
          limit={Math.max(1, furniture.benches.length)}
          geometry={furniture.benchGeometry}
          frustumCulled={false}
          castShadow
        >
          <meshStandardMaterial
            vertexColors
            roughness={0.8}
            emissive={LAMP_WASH}
            emissiveIntensity={wash * 0.8}
          />
          {furniture.benches.map((bench, index) => (
            <Instance key={`bench-${index}`} position={bench.position} rotation-y={bench.yaw} />
          ))}
        </Instances>

        {/* Festival banners on the road side. */}
        <Instances
          limit={Math.max(1, furniture.banners.length)}
          geometry={furniture.bannerGeometry}
          frustumCulled={false}
        >
          <meshStandardMaterial
            vertexColors
            roughness={0.9}
            side={DoubleSide}
            emissive={LAMP_WASH}
            emissiveIntensity={wash * 1.1}
          />
          {furniture.banners.map((banner, index) => (
            <Instance
              key={`banner-${index}`}
              position={banner.position}
              rotation-y={banner.yaw}
              color={banner.color}
            />
          ))}
        </Instances>
      </group>
    </group>
  )
}

/**
 * The walkable corridor for a given path, without building any geometry.
 *
 * The crowd system needs this before the component has ever rendered, so it is
 * a plain function over the same inputs rather than something the component
 * publishes. Same path in, same corridor out.
 */
const buildCache = new Map<string, FurnitureBuild>()

/** The two piers' gateways: the same opening `MapWorld` hands the scene's walkway. */
function pierGateway(x: number, z: number): boolean {
  return inJettyFootprint(x, z, 1) || inWaterMetroFootprint(x, z, 1)
}

function furnitureFor(
  path: readonly (readonly [number, number])[],
  width: number,
  waterSide: WaterSide,
  seed: number,
): FurnitureBuild {
  // Memoised, because the crowd module asked for it in a comment and was right
  // to: this builds the whole furniture set -- every lamp, baluster, palm and
  // frond -- to hand back a centreline and a half width, and it is called from
  // a lazy initialiser that a remount runs again.
  const key = `${width}|${waterSide}|${seed}|${path.length}|${path[0]?.[0]}|${path[0]?.[1]}|${
    path[path.length - 1]?.[0]
  }|${path[path.length - 1]?.[1]}`
  const hit = buildCache.get(key)
  if (hit) return hit
  // With the piers' gateways, as the scene's walkway and the solids have them,
  // so the crowd is never sat on a bench the scene left out of a gateway.
  const build = buildFurniture(buildRibbon(path, width, STATION_STEP), width, waterSide, seed, pierGateway)
  buildCache.set(key, build)
  return build
}

export function walkwayCorridor(
  path: readonly (readonly [number, number])[],
  width = 12,
  waterSide: WaterSide = 'right',
  seed = 20261231,
): WalkwayCorridor {
  return furnitureFor(path, width, waterSide, seed).corridor
}

/**
 * Where the benches are, for the crowd to sit people on.
 *
 * Published for the same reason as the corridor: the alternative is the crowd
 * module building its own furniture from a copy of these four arguments, which
 * is a silent drift away from the benches that are actually drawn the first
 * time anybody changes the width or the seed here.
 */
export function walkwayBenches(
  path: readonly (readonly [number, number])[],
  width = 12,
  waterSide: WaterSide = 'right',
  seed = 20261231,
): readonly Placement[] {
  return furnitureFor(path, width, waterSide, seed).benches
}
