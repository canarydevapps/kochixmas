import { Instance, Instances } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, Color, DoubleSide, type Group } from 'three'
import { registerReflectors, releaseReflectors } from '../water/datum'
import { buildGlobeSprite } from '../walkway/furniture'
import { buildOverlook, overlookGlow } from './build'
import { overlookSite, type BridgeDeckContract } from './site'

/**
 * The bridgehead overlooks: four paved aprons, four stone viewing bays, four
 * benches facing the river, sixteen lamps and the festoons between them.
 *
 * Mount it with NO transform — everything is already in world metres:
 *
 *   import BridgeOverlook from './marine/overlook'
 *   import { BRIDGE_NAV } from './navigation'
 *
 *   <BridgeOverlook night={night} bridge={BRIDGE_NAV} />
 *
 * THE BRIDGE IS DATA. This component owns no coordinates: it is handed the
 * bridge's published navigation contract and lays everything out from it, so
 * when the crossing moves again — it has moved twice — this follows without an
 * edit. See `site.ts` for why the contract arrives as a prop rather than an
 * import.
 *
 * NO three.js LIGHTS, and nothing here reads a clock. `night` comes from the
 * scene's own dusk and drives every emissive and nothing else.
 */
export type BridgeOverlookProps = {
  /** 0 = full daylight, 1 = full night. */
  night: number
  /** The bridge's published deck contract — `navigation.BRIDGE_NAV`. */
  bridge: BridgeDeckContract
  seed?: number
}

/**
 * Beyond this the benches, bins and bollards are sub-pixel. The aprons, the
 * bays, the pools and the bulbs draw at any distance: at night the glow here is
 * most of what tells a visitor on the promenade that the crossing is worth
 * walking to, and cutting it is cutting the thing itself.
 */
const DETAIL_RANGE = 240

/** Sodium warmth. Every surface takes some, scaled by `night`. */
const LAMP_WASH = '#ffb070'

/**
 * How hard the wash hits the paving.
 *
 * Set at the promenade's 0.34 rather than the park's 0.18, and deliberately:
 * light MULTIPLIES colour, the pavers are a mid-tone warm stone, and the one
 * complaint that has run through this whole project is that the world reads as
 * black after dusk. This apron is somewhere a visitor is asked to STOP and sit,
 * so it is allowed to be the brightest ground in the scene.
 */
const PAVING_WASH = 0.34

export default function BridgeOverlook({ night, bridge, seed = 20261218 }: BridgeOverlookProps) {
  const build = useMemo(() => {
    const site = overlookSite(bridge)
    return { site, parts: buildOverlook(site, seed), sprite: buildGlobeSprite() }
  }, [bridge, seed])

  useEffect(() => {
    const sprite = build.sprite
    return () => sprite.dispose()
  }, [build])

  /*
   * The apron lamps, offered to the water. The channel runs within 3 m of
   * these parapets, so they are the only warm lights in the scene standing
   * close enough to the crossing to lay a column on the water a visitor is
   * leaning out to look at. They never move: one registration per build.
   */
  useEffect(() => {
    const list = build.parts.reflectors
    if (list.length === 0) return
    registerReflectors('bridge-overlook', list)
    return () => releaseReflectors('bridge-overlook')
  }, [build])

  const glow = overlookGlow(night)
  const clamped = Math.min(1, Math.max(0, night))
  const wash = PAVING_WASH * clamped
  const poolTint = useMemo(() => new Color().setScalar(glow), [glow])
  const bulbTint = useMemo(() => new Color().setScalar(0.35 + 1.5 * glow), [glow])

  const detail = useRef<Group>(null)
  useFrame((state) => {
    const group = detail.current
    if (!group) return
    let nearest = Infinity
    for (const probe of build.parts.probes) {
      const dx = state.camera.position.x - probe[0]
      const dz = state.camera.position.z - probe[1]
      const d = dx * dx + dz * dz
      if (d < nearest) nearest = d
    }
    const visible = nearest < DETAIL_RANGE * DETAIL_RANGE
    if (group.visible !== visible) group.visible = visible
  })

  const { site, parts } = build

  return (
    <group name="bridge-overlooks">
      {/* Paving, kerbs, parapet walls, copings and the four bastions. */}
      <mesh geometry={parts.stoneGeometry} castShadow receiveShadow>
        <meshStandardMaterial
          vertexColors
          roughness={0.93}
          emissive={LAMP_WASH}
          emissiveIntensity={wash}
        />
      </mesh>

      {/* Lean-rail posts, bay balustrades and every metre of festoon wire. */}
      <mesh geometry={parts.metalGeometry} castShadow>
        <meshStandardMaterial
          vertexColors
          metalness={0.4}
          roughness={0.55}
          emissive={LAMP_WASH}
          emissiveIntensity={wash * 0.7}
        />
      </mesh>

      {/* The planted beds. */}
      <mesh geometry={parts.plantingGeometry} castShadow receiveShadow>
        <meshStandardMaterial
          vertexColors
          roughness={1}
          flatShading
          emissive={LAMP_WASH}
          emissiveIntensity={wash * 0.5}
        />
      </mesh>

      {/*
        Lamp posts. `frames={1}` on every one of these: drei's <Instances>
        defaults to frames={Infinity} and re-uploads the whole matrix buffer
        every frame, which for static furniture is pure waste — there are
        already nine subscribers in this scene paying that bill.
      */}
      <Instances
        limit={Math.max(1, site.lamps.length)}
        geometry={parts.lampGeometry}
        frames={1}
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
        {site.lamps.map((lamp) => (
          <Instance key={lamp.id} position={[lamp.x, 0, lamp.z]} />
        ))}
      </Instances>

      {/* Benches. Local -z is the way the sitter looks; `yaw` turns it at the
          water, which is the whole point of this module. */}
      <Instances
        limit={Math.max(1, site.benches.length)}
        geometry={parts.benchGeometry}
        frames={1}
        frustumCulled={false}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial
          vertexColors
          roughness={0.7}
          emissive={LAMP_WASH}
          emissiveIntensity={wash * 0.85}
        />
        {site.benches.map((bench) => (
          <Instance key={bench.id} position={[bench.x, 0, bench.z]} rotation-y={bench.yaw} />
        ))}
      </Instances>

      {/* Every pool of light on the paving and on the bay floors. Additive, so
          the black rims vanish and two overlapping pools simply add. */}
      <mesh geometry={parts.poolGeometry} frustumCulled={false} renderOrder={2}>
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

      {/* Festoon bulbs, lamp globes, bollard lenses and bay lanterns: one
          Points call for the lot. The sprite is raw bytes, not a canvas, so
          this module still builds outside a browser. */}
      <points geometry={parts.bulbGeometry} frustumCulled={false} renderOrder={3}>
        <pointsMaterial
          size={1.5}
          sizeAttenuation
          vertexColors
          map={build.sprite}
          color={bulbTint}
          transparent
          depthWrite={false}
          blending={AdditiveBlending}
          toneMapped={false}
        />
      </points>

      <group ref={detail}>
        <Instances
          limit={Math.max(1, site.bollards.length)}
          geometry={parts.bollardGeometry}
          frames={1}
          frustumCulled={false}
        >
          <meshStandardMaterial
            vertexColors
            metalness={0.35}
            roughness={0.6}
            emissive={LAMP_WASH}
            emissiveIntensity={wash * 0.8}
          />
          {site.bollards.map((bollard) => (
            <Instance key={bollard.id} position={[bollard.x, 0, bollard.z]} />
          ))}
        </Instances>

        <Instances
          limit={Math.max(1, site.bins.length)}
          geometry={parts.binGeometry}
          frames={1}
          frustumCulled={false}
          castShadow
        >
          <meshStandardMaterial
            vertexColors
            metalness={0.3}
            roughness={0.7}
            emissive={LAMP_WASH}
            emissiveIntensity={wash * 0.7}
          />
          {site.bins.map((bin) => (
            <Instance key={bin.id} position={[bin.x, 0, bin.z]} />
          ))}
        </Instances>
      </group>
    </group>
  )
}
