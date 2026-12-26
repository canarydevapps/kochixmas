import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  DoubleSide,
  type InstancedMesh,
  MeshStandardMaterial,
  Points,
  type PointLight,
  type ShaderMaterial,
  Frustum,
  Matrix4,
  Vector3,
} from 'three'
import Dj from './Dj'
import { createBeatClock, DJ_SEED, type BeatClock } from './beat'
import { RAIN_TREE_CENTRE, RIG_OFFSET_FROM_TREE, RIG_YAW, STAGE, type Vec2 } from './danceZone'
import {
  createDjLightRig,
  FIXTURE_COUNT,
  KEY_LIGHT,
  MOVING_HEAD_COUNT,
  POOL_INSTANCE_COUNT,
} from './djLights'
import {
  BANNER_X,
  BANNER_Y,
  buildStageGeometry,
  createBannerGeometry,
  createBannerTexture,
  createLedGeometry,
  DECK,
  ledFragmentShader,
  ledVertexShader,
} from './rigGeometry'
import { createVideoWall, WALL_CENTRE_Y, WALL_X } from './videoWall'
import { createMediaPicture, currentTrack, mediaVersion, requestPlaylist, tickPlaylist } from './djMedia'
import { trackWallTitle } from './djPlaylist'
import { createStageFx, dropAgeSeconds } from './stageFx'
import { createArtWall, setCardStyle, songCardStyle } from './djArt'
import { setBeatInfo, SET_ARTIST, SET_TRACKS } from './djSet'
import SpeakerStacks from './SpeakerStacks'

/**
 * Playlist pictures load only while the camera is this close to the wall and
 * it is in view (or very close), and are let go after this long out of range.
 */
const MEDIA_LOAD_DISTANCE = 320
const MEDIA_ALWAYS_DISTANCE = 120
const MEDIA_RELEASE_SECONDS = 8
const scratchWall = new Vector3()
const scratchFrustum = new Frustum()
const scratchMatrix = new Matrix4()

/**
 * The DJ programme on the west side of the Veli Ground rain tree: a 13.2 m LED
 * video wall on two eleven-metre towers with a cantilevered header truss, flown
 * wing ladders of strobes and moving heads either side, hung line arrays, a
 * scaffold deck and console under the picture, ground subs, a painted tarpaulin
 * and a barricade in front. This is the brightest thing on site after midnight
 * and it is meant to be — the whole corner is built around that wall.
 *
 * Rig space: origin on the ground at the centre of the platform, +x forward
 * (at the dance floor), +z the DJ's right. NOTHING IN THIS FILE IS AUTHORED
 * IN WORLD METRES and nothing in it moved when the setup crossed the canal —
 * the placing group at the bottom now carries `RIG_YAW`, which is a quarter
 * turn rather than the zero it used to be by construction.
 *
 * HEIGHT: the tallest thing here is the kingpost over a tower head at
 * 12.85 m. It used to be checked against the rain tree's canopy because the
 * rig stood 52.9 m west of the trunk; the setup is on Party Side now, across
 * the canal, with nothing overhead at all. `RIG_MAX_HEIGHT` in danceZone.ts
 * is the published figure and tracks this.
 *
 * GROUND FOOTPRINT: unchanged. Everything that touches the grass is inside
 * `RIG_FOOTPRINT` (rig-local x -2.4..2.6, z ±4.4), which the navigation layer
 * publishes as the crowd keep-out. The rig is wide where it needs to be by
 * cantilevering and flying, not by planting more feet.
 *
 * BIG STAGE (2026-12-24): everything below is now drawn at `STAGE.scale`
 * inside a 36 x 15 m deck, a 27 m truss roof, PA towers, pit subs and a 40 m
 * barrier (`megaStage.ts`), all merged into the SAME rig draw call; the DJ
 * booth is life size on the deck. The only new draw call is the pair of side
 * screens (one geometry, the wall's material): 16 colour-pass in all.
 *
 * DRAW CALLS — 15 colour-pass, 2 shadow-pass, 1 real light:
 *   1  merged rig: platform, console, subs, towers, header, wings, arrays,
 *      fixture bodies, cables, barricade, props
 *   1  tarpaulin banner (its own canvas texture)
 *   1  equipment LEDs, fairy lights and VU meters (one Points shader)
 *   1  the LED video wall    (one plane, one shader — see videoWall.ts)
 *   1  beam cones            (instanced, 36)
 *   1  fixture lenses        (instanced, 36)
 *   1  floor pools + the wall's ground wash and haloes (instanced, 39)
 *   1  moving-head bodies    (instanced, 10)
 *   7  the DJ figure         (see Dj.tsx)
 *   1  pointLight over the console — the ONLY real light in this component
 * Everything else emissive is additive geometry. The rig's own standard
 * material carries one injected spill term so the steel and the deck take
 * colour off the wall without costing a second light.
 */

/* --------------------------------------------------------- component --- */

/**
 * Where the DJ stands on the deck: 0.58 m behind the console's centre line,
 * which leaves 5 cm between his chest and the back edge of the table. See the
 * note in `Dj.tsx` — this distance is what keeps his elbows bent.
 */
export const DJ_STAND_X = -0.58

export type DjSetupProps = {
  /** 0 = daylight, 1 = night. The component never reads a clock itself. */
  night: number
  /** 0 = early evening, 1 = packed and going hard. */
  phase: number
  /** Shared beat clock, so the rig and the DJ are on the same grid. */
  clock: BeatClock
  seed?: number
}

export default function DjSetup({ night, phase, clock, seed = DJ_SEED }: DjSetupProps) {
  const beams = useRef<InstancedMesh>(null)
  const lenses = useRef<InstancedMesh>(null)
  const pools = useRef<InstancedMesh>(null)
  const heads = useRef<InstancedMesh>(null)
  const keyLight = useRef<PointLight>(null)
  const leds = useRef<Points>(null)
  const ledMaterial = useRef<ShaderMaterial>(null)

  // BIG STAGE: the flown rig, the life-size booth and the stage shell, merged.
  const rigGeometry = useMemo(() => buildStageGeometry(seed), [seed])
  // The two side screens: one geometry, the wall's own material.

  const lightRig = useMemo(() => createDjLightRig(seed + 1), [seed])
  const videoWall = useMemo(() => createVideoWall(), [])
  const picture = useMemo(() => createMediaPicture(), [])
  const art = useMemo(() => createArtWall(), [])
  const media = useRef({ version: -1, lastActive: -1e9 })

  // The manifest is a few hundred bytes; ask for it once the stage mounts.
  useEffect(() => {
    void requestPlaylist()
  }, [])

  /**
   * The rig's own material, with ONE extra term injected: the spill of the LED
   * video wall.
   *
   * WHY a shader injection rather than a second light: the scene's budget is
   * one real light for this whole module and it is already spent on the point
   * light over the console. Without this the wall is a bright rectangle in
   * front of unlit grey steel, which is the single thing that gives a fake
   * stage away. With it, the towers, the header, the deck and the subs all
   * take blue and magenta off the picture, falling off with distance from the
   * wall plane and with how squarely each surface faces it.
   *
   * It costs one shader permutation and three uniforms, and no draw calls.
   */
  const rigMaterial = useMemo(() => {
    const material = new MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.82,
      metalness: 0.12,
    })
    const uniforms = videoWall.rigSpillUniforms
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uWallColor = uniforms.uWallColor
      shader.uniforms.uWallLevel = uniforms.uWallLevel
      shader.uniforms.uWallCentre = uniforms.uWallCentre
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec3 vRigPosition;
           varying vec3 vRigNormal;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vRigPosition = position;
           vRigNormal = normal;`,
        )
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform vec3 uWallColor;
           uniform float uWallLevel;
           uniform vec3 uWallCentre;
           varying vec3 vRigPosition;
           varying vec3 vRigNormal;`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
           {
             vec3 toWall = uWallCentre - vRigPosition;
             float dist = length(toWall);
             // 1/(1+d^2) out to about fifteen metres, which is the whole rig.
             float falloff = 1.0 / (1.0 + 0.055 * dist * dist);
             float facing = max(dot(normalize(vRigNormal), normalize(toWall)), 0.0);
             totalEmissiveRadiance +=
               uWallColor * uWallLevel * falloff * (0.22 + 0.78 * facing) * 1.6;
           }`,
        )
    }
    // Without this every mesh sharing the material would still compile once,
    // but three.js keys its program cache on the material's own key; naming the
    // injection keeps it from colliding with any other standard material.
    material.customProgramCacheKey = () => 'veli-dj-rig-wall-spill'
    return material
  }, [videoWall])

  const banner = useMemo(() => {
    const texture = createBannerTexture()
    return {
      geometry: createBannerGeometry(),
      material: new MeshStandardMaterial({
        map: texture,
        roughness: 0.95,
        side: DoubleSide,
      }),
      texture,
    }
  }, [])

  const ledGeometry = useMemo(() => createLedGeometry(seed + 3, { stage: true }), [seed])
  const ledUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPunch: { value: 0 },
      uLevel: { value: 0 },
      uBeats: { value: 0 },
    }),
    [],
  )

  useEffect(
    () => () => {
      rigGeometry.dispose()
      rigMaterial.dispose()
      banner.geometry.dispose()
      banner.material.dispose()
      banner.texture.dispose()
      ledGeometry.dispose()
      lightRig.dispose()
      videoWall.dispose()
      picture.dispose()
      art.dispose()
    },
    [rigGeometry, rigMaterial, banner, ledGeometry, lightRig, videoWall, picture, art],
  )

  useFrame((state) => {
    const beat = clock.advance(state.clock.elapsedTime, phase)

    // The wall first: the floor pools, the haloes, the rig's spill term and the
    // colour of the one real light all read what it settled on this frame.
    videoWall.update(beat, night, phase)

    // What the wall shows: the playlist song's own pictures/video, or an
    // ORIGINAL "now playing" card (djArt.ts). Lazy: near or in view only.
    const now = state.clock.elapsedTime
    // The playlist runs on the WORLD clock (serverNow), so every visitor's wall
    // shows the same song the PA is playing for everyone.
    tickPlaylist()
    const track = currentTrack()
    videoWall.mesh.getWorldPosition(scratchWall)
    const dist = state.camera.position.distanceTo(scratchWall)
    let active = dist < MEDIA_ALWAYS_DISTANCE
    if (!active && dist < MEDIA_LOAD_DISTANCE) {
      scratchMatrix.multiplyMatrices(state.camera.projectionMatrix, state.camera.matrixWorldInverse)
      active = scratchFrustum.setFromProjectionMatrix(scratchMatrix).containsPoint(scratchWall)
    }
    if (active) media.current.lastActive = now
    else active = now - media.current.lastActive < MEDIA_RELEASE_SECONDS

    if (track) {
      if (mediaVersion() !== media.current.version) {
        media.current.version = mediaVersion()
        const strip = trackWallTitle(track)
        videoWall.setTitle(strip.title, strip.sub)
      }
      let texture = picture.update(active, beat.beats)
      let aspect = picture.aspect
      if (!texture && active && ((!track.video && track.images.length === 0) || picture.broken)) {
        // A song with no art of its own (or whose cover will not load) gets a
        // generated title card: Malayalam + English title and the artist.
        const style = songCardStyle(track.titleEn)
        texture = art.show({
          ...style,
          titleMl: track.titleMl,
          titleEn: track.titleEn,
          artist: track.artist,
          tag: 'KOCHI · NEW YEAR NIGHT',
        })
        aspect = art.aspect
      }
      videoWall.setMedia(texture, aspect)
    } else {
      media.current.version = -1
      picture.update(false, beat.beats)
      // THE ORIGINAL SET: a title card for every section, the big festive
      // greeting on the builds and drops. On the world clock like the music.
      let texture = null
      if (active && beat.trackIndex >= 0 && !beat.build && !beat.drop) {
        const set = SET_TRACKS[beat.trackIndex]
        const info = setBeatInfo(beat.beats)
        if (set) {
          texture = art.show({
            ...setCardStyle(beat.trackIndex, info.sectionIndex),
            titleMl: set.titleMl,
            titleEn: set.title,
            artist: SET_ARTIST,
            tag: `${info.section.toUpperCase()}  ·  ${Math.round(set.bpm)} BPM  ·  KOCHI NEW YEAR 2027`,
          })
          videoWall.setTitle(`${set.titleMl}  ·  ${set.title}`, SET_ARTIST)
        }
      }
      videoWall.setMedia(texture, art.aspect)
    }

    lightRig.update(
      {
        beams: beams.current,
        lenses: lenses.current,
        pools: pools.current,
        heads: heads.current,
      },
      beat,
      night,
      phase,
      videoWall.spill,
    )

    if (keyLight.current) {
      keyLight.current.color.copy(lightRig.keyColor)
      keyLight.current.intensity = lightRig.keyIntensity
    }

    if (ledMaterial.current) {
      const uniforms = ledMaterial.current.uniforms
      uniforms.uTime.value = state.clock.elapsedTime
      uniforms.uPunch.value = beat.punch
      uniforms.uBeats.value = beat.beats
      uniforms.uLevel.value = night * (0.2 + 0.8 * phase)
    }
  })

  // Beams, pools and lenses are pure decoration in daylight; skipping them
  // removes three draw calls and a hundred transparent sorts before noon. The
  // wall itself stays up: by day it is a dark grey panel, which is what is
  // actually standing there.
  const lightsVisible = night > 0.02

  return (
    <group>
    {/*
      BIG STAGE: the whole rig -- structure, wall, LEDs and every light -- in
      one group at STAGE.scale. The life-size booth is merged into the rig
      geometry already divided by the scale; the DJ and the key light are
      placed outside this group, at life size, by their own positions.
    */}
    <group scale={STAGE.scale}>
      <mesh geometry={rigGeometry} material={rigMaterial} castShadow receiveShadow />
      <mesh
        geometry={banner.geometry}
        material={banner.material}
        position={[BANNER_X, BANNER_Y, 0]}
        castShadow
      />
      <points ref={leds} geometry={ledGeometry} frustumCulled={false}>
        <shaderMaterial
          ref={ledMaterial}
          vertexShader={ledVertexShader}
          fragmentShader={ledFragmentShader}
          uniforms={ledUniforms}
          transparent
          depthWrite={false}
          blending={AdditiveBlending}
        />
      </points>

      {/*
        The LED video wall. One plane, one shader, one draw call, and the
        brightest thing on site: see videoWall.ts.
      */}
      <primitive object={videoWall.mesh} position={[WALL_X, WALL_CENTRE_Y, 0]} />

      <instancedMesh
        ref={heads}
        args={[lightRig.headGeometry, lightRig.headMaterial, MOVING_HEAD_COUNT]}
        frustumCulled={false}
      />
      <instancedMesh
        ref={lenses}
        args={[lightRig.lensGeometry, lightRig.lensMaterial, FIXTURE_COUNT]}
        frustumCulled={false}
        visible={lightsVisible}
      />
      <instancedMesh
        ref={pools}
        args={[lightRig.poolGeometry, lightRig.poolMaterial, POOL_INSTANCE_COUNT]}
        frustumCulled={false}
        visible={lightsVisible}
      />
      <instancedMesh
        ref={beams}
        args={[lightRig.beamGeometry, lightRig.beamMaterial, FIXTURE_COUNT]}
        frustumCulled={false}
        visible={lightsVisible}
      />

      {/*
        The one real light in this component. It hangs over the console and takes
        its colour from whichever gels are lit, so the DJ's face and the first few
        rows genuinely change colour with the set. Everything else is emissive.
      */}
    </group>

      {/* The side screens: unscaled, on the wall's own material. */}

      <pointLight
        ref={keyLight}
        position={[
          KEY_LIGHT.position[0] + STAGE.boothForward,
          KEY_LIGHT.position[1] + STAGE.deckTop,
          KEY_LIGHT.position[2],
        ]}
        distance={KEY_LIGHT.distance}
        decay={KEY_LIGHT.decay}
        color={KEY_LIGHT.color}
        intensity={0}
      />
    </group>
  )
}

/* -------------------------------------------------------- the corner --- */

export type VeliDjProps = {
  /** 0 = daylight, 1 = night. Dims the whole setup. */
  night: number
  /** 0 = quiet early evening, 1 = packed by 23:00. */
  phase: number
  /**
   * Surveyed centre of the rain tree. The rig is placed relative to it, so a
   * re-survey of the trunk moves the whole corner rather than splitting it.
   */
  treeCentre?: Vec2
  /** Ground height at Veli Ground, if the park is not at y = 0. */
  groundY?: number
  /**
   * `false` renders in rig-local space (origin on the ground at the centre of
   * the platform, +x towards the tree) so a parent can position the group.
   */
  placed?: boolean
  /**
   * The beat clock to run on. Pass the object from `useDjBeatClock()` and hand
   * the SAME object to `<Crowd beat={...} />`, and the dance floor bounces on
   * exactly the kick the lights flash on. Omitted, this component makes its own
   * from `seed`, which is what it did before the clock was shareable.
   */
  clock?: BeatClock
  seed?: number
}

/**
 * The whole DJ corner: rig, lights and the DJ working them.
 *
 * `phase` is supplied by the caller rather than derived here, because the event
 * timeline belongs to the scene — this component has no business knowing what
 * time it is.
 */
export function VeliDj({
  night,
  phase,
  treeCentre = RAIN_TREE_CENTRE,
  groundY = 0,
  placed = true,
  clock: sharedClock,
  seed = DJ_SEED,
}: VeliDjProps) {
  // One clock for the rig, the DJ and — if the scene passes it in — the crowd.
  // Everybody calls `advance` and the first caller each frame does the work, so
  // they can never disagree about the beat. `useDjBeatClock` is the hook the
  // scene should use to make the shared one; this fallback keeps the component
  // standalone. The hook is called unconditionally either way.
  const ownClock = useMemo(() => createBeatClock(seed), [seed])
  const clock = sharedClock ?? ownClock

  const content = (
    <>
      <DjSetup night={night} phase={phase} clock={clock} seed={seed} />
      <StageFxLayer clock={clock} phase={phase} seed={seed + 29} />
      {/* The giant speaker towers either side of the wall, with their wave effects. */}
      <SpeakerStacks clock={clock} night={night} phase={phase} />
      {/* BIG STAGE: on the life-size booth, centre-front of the deck. */}
      <group position={[STAGE.boothForward + DJ_STAND_X, STAGE.deckTop + DECK, 0]}>
        <Dj night={night} phase={phase} clock={clock} seed={seed + 11} />
      </group>
    </>
  )

  if (!placed) return <group>{content}</group>

  return (
    <group
      position={[
        treeCentre[0] + RIG_OFFSET_FROM_TREE[0],
        groundY,
        treeCentre[1] + RIG_OFFSET_FROM_TREE[1],
      ]}
      /*
       * THE RIG IS TURNED NOW, and this one line is the whole of it.
       *
       * Everything inside is still authored in rig space (+x forward at the
       * crowd, +z the DJ's right) and none of it moved. `RIG_YAW` used to be
       * zero by construction, which is why this group carried no rotation at
       * all and the comment above said so. The setup has crossed the canal to
       * Party Side and now faces DOWN-FRAME at the bridge, so the group turns
       * a quarter turn and `danceZone.rigToVeli` applies the same turn to
       * every published position. The two cannot disagree: they are the same
       * angle, read from the same export.
       */
      rotation={[0, RIG_YAW, 0]}
    >
      {content}
    </group>
  )
}

/**
 * CO2 jets and confetti on every drop (stageFx.ts): one always-mounted Points
 * draw call, driven by the seconds since the drop landed on the shared clock.
 */
function StageFxLayer({ clock, phase, seed }: { clock: BeatClock; phase: number; seed: number }) {
  const fx = useMemo(() => createStageFx(seed), [seed])
  const lastDropAt = useRef(-1e4)
  useEffect(() => () => fx.dispose(), [fx])
  useFrame((state) => {
    const beat = clock.advance(state.clock.elapsedTime, phase)
    const now = state.clock.elapsedTime
    const age = dropAgeSeconds(beat.dropImpact, beat.bpm)
    if (age !== null) lastDropAt.current = now - age
    fx.update(now - lastDropAt.current, now, state.size.height * state.viewport.dpr)
  })
  return <primitive object={fx.points} />
}
