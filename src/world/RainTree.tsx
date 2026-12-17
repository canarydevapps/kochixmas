import { Instance, Instances } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  MeshLambertMaterial,
  Object3D,
  Points,
  Shape,
  ShapeGeometry,
  Sphere,
  Vector3,
  type ShaderMaterial,
} from 'three'
import { createRng } from './layout'
import {
  BRANCH_BASE_RADIUS,
  BRANCH_COUNT,
  BRANCH_LENGTH,
  BRANCH_TILT,
  BRANCH_TIP_RADIUS,
  CANOPY_RADIUS,
  TREE_HEIGHT,
  TRUNK_BASE_RADIUS,
  TRUNK_HEIGHT,
  TRUNK_TOP_RADIUS,
  buildShellGeometry,
  canopyPoint,
  outwardFrom,
} from './raintree/crown'
import { buildFoliage, buildTwigs } from './raintree/foliage'
import { LEAF_ALPHA_TEST, buildLeafAtlas } from './raintree/leafTexture'
import { BELL_COUNT, STAR_COUNT, buildLights } from './raintree/lights'

/**
 * The rain tree at Veli Ground, Fort Kochi — a ~200-year-old Samanea saman
 * about 80 ft (24 m) tall, buried under lights every New Year.
 *
 * The crown's measured shape lives in `raintree/crown.ts`; the leaves and the
 * secondary branching in `raintree/foliage.ts`; the bipinnate leaf atlas in
 * `raintree/leafTexture.ts`; and every bulb in `raintree/lights.ts`, which is
 * the part of the tree people actually come to see. What is left here is the
 * assembly: shaders, themes, the hanging ornaments and the tree itself.
 *
 * Decoration follows this season's real plan: ~2,000 string-light sets (the
 * dense curtain field and the drips that fall from it to the ground), 170
 * stars, 150 clay bells and 100+ dancing balls, with a big green
 * tree-of-lights frame at the base.
 *
 * Every bulb, curtain strand and dancing ball is a single Points draw call;
 * every leaf in the tree is a second one. This has to stay cheap enough for a
 * mid-range Android phone.
 */

/**
 * Leaf albedo, and the single most important number in this file.
 *
 * The canopy used to be #17301c. Put through the renderer's ACES filmic chain
 * that is a 2% surface: at night it resolved to near-black whatever the lights
 * did, which is what made the tree read as a stack of black sheets. This is a
 * real rain-tree green at 23% relative luminance — the same order as the city
 * grass, which was lifted from #1f2c1c to #718c57 for exactly this reason.
 *
 * The leaf atlas multiplies it, and the atlas averages about 0.62 in linear
 * light over its opaque texels, so the colour here is deliberately well above
 * where the leaves should finally land.
 */
const FOLIAGE_COLOR = '#9fbe6e'

/**
 * The interior. Deliberately darker than the leaves — that contrast through
 * the gaps is what gives the crown depth — but three times the luminance of
 * the old shell, so a gap reads as shadow rather than a hole cut in the world.
 */
const SHELL_COLOR = '#74955a'

const BARK_COLOR = '#4a3b2c'

/**
 * How bright the baked bulb light is allowed to make a leaf at full night.
 * Pushed much past this the gold and white themes wash the leaves to near
 * white and the canopy loses the theme's hue, which is the thing worth having.
 */
const FOLIAGE_GLOW = 1.4

/**
 * Back-lit translucency. A rain tree's leaflets are thin enough to glow when
 * the sun or moon is behind them, and that is most of what the underside of a
 * canopy looks like from directly below — the one view a visitor walking the
 * ground gets. It also rescues the shaded underside at noon, which the
 * hemisphere light alone leaves at about 2% luminance: properly dark for a
 * dense tree, but unreadable on a screen.
 */
const FOLIAGE_TRANSLUCENCY = 0.5

/**
 * One theme per year, as the tree has actually been decorated — gold first.
 *
 * The order is the only thing that decides what a visitor sees when the page
 * opens, and the reference the client is matching is the 2025 gold year: a
 * dense warm-gold mass, not the 2023 red. Sampling the lit canopy out of the
 * five-year strip gives a mid-tone of #fff046 once normalised, which is this
 * hue a stop brighter; the bulbs' own twinkle and the additive stacking of a
 * dense field carry the rest of the way, so the stored colour stays the warm
 * #ffd23c rather than being pushed to white.
 */
export const TREE_THEMES = [
  { year: 2025, color: '#ffd23c' },
  { year: 2023, color: '#ff2740' },
  { year: 2024, color: '#2f6dff' },
  { year: 2019, color: '#23d85d' },
  { year: 2022, color: '#e9f1ff' },
] as const

const THEME_HOLD = 16
const THEME_FADE = 3.5

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uMix;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uPulse;

  attribute float aSeed;
  attribute float aSize;
  attribute float aKind;
  attribute float aSparkle;
  attribute float aBob;
  attribute vec3 aTint;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 themed = mix(uColorA, uColorB, uMix) * aTint;

    vec3 base;
    if (aKind > 3.5) {
      // The trunk wrap, the limb runs and the knot at the fork: warm gold
      // white and brighter than the canopy, so the burst radiating out of the
      // centre of the tree reads from the ground.
      base = mix(themed, vec3(1.0, 0.93, 0.72), 0.5) * aTint * 1.2;
    } else if (aKind > 2.5) {
      base = aTint * 1.25;                                  // dancing balls
    } else if (aKind > 1.5) {
      // Free-hanging drips below the rim: theme colour, a touch warmer, the
      // way the falling strands read slightly amber against the dome.
      base = mix(themed, vec3(1.0, 0.82, 0.45), 0.3);
    } else if (aKind > 0.5) {
      base = vec3(0.17, 0.88, 0.42) * aTint;                // green base motif
    } else {
      base = themed;                                        // canopy curtains
    }

    float twinkle = 0.72 + 0.28 * sin(uTime * 1.7 + aSeed * 31.4);
    float sparkle = aSparkle * (0.5 + 0.5 * sin(uTime * 6.0 + aSeed * 11.0));

    vColor = base * (twinkle + sparkle * 1.8) * uPulse;
    vAlpha = 0.85 + sparkle * 0.15;

    // Only the dancing balls and the free-hanging drips move; every other
    // bulb is tied to something solid and carries aBob = 0.
    //
    // A ball bobs up and down. A drip must not: it hangs within a metre of the
    // ground and of the leaves either side of it, so it only drifts sideways,
    // by an amplitude the build ramped in along the strand. isBall keeps both
    // in one branchless expression, and leaves the balls' motion exactly as
    // it was.
    float isBall = step(2.5, aKind) * (1.0 - step(3.5, aKind));
    vec3 displaced = position;
    displaced.y += aBob * isBall * sin(uTime * 1.6 + aSeed * 19.0);
    displaced.x += aBob * mix(
      sin(uTime * 0.6 + aSeed * 7.0),
      0.5 * cos(uTime * 1.1 + aSeed * 13.0),
      isBall
    );
    displaced.z += aBob * (1.0 - isBall) * 0.6 * cos(uTime * 0.47 + aSeed * 5.0);

    vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    // Clamped: standing right under the crown a near bulb would otherwise
    // blow up into a full-screen additive quad and wreck mobile fill rate.
    // Tighter than it was, because there are now about twice as many bulbs
    // and the fill they cost up close is what a phone runs out of first.
    gl_PointSize = clamp(
      (aSize + aSparkle * 1.4) * (300.0 / max(-mvPosition.z, 0.001)),
      0.0,
      17.0
    );
  }
`

const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 offset = gl_PointCoord - vec2(0.5);
    float dist = length(offset);
    if (dist > 0.5) discard;

    // NOT smoothstep(0.5, 0.0, dist): a reversed smoothstep, where edge0 is
    // greater than edge1, is undefined behaviour in the GLSL spec. Desktop
    // drivers happen to do the sensible thing; a mobile GPU is under no
    // obligation to. Same curve, defined everywhere.
    float falloff = 1.0 - smoothstep(0.0, 0.5, dist);
    float core = pow(falloff, 4.0);
    gl_FragColor = vec4(vColor * (falloff + core * 2.0), vAlpha * falloff);
  }
`

/** Flat five-pointed star, like the big white ones hung across the canopy. */
function makeStarGeometry(outer: number, inner: number) {
  const shape = new Shape()
  const points = 5
  for (let i = 0; i < points * 2; i++) {
    const radius = i % 2 === 0 ? outer : inner
    const angle = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2
    const x = Math.cos(angle) * radius
    const y = Math.sin(angle) * radius
    if (i === 0) shape.moveTo(x, y)
    else shape.lineTo(x, y)
  }
  shape.closePath()
  return new ShapeGeometry(shape)
}

type RainTreeProps = {
  /** 0 = daylight (lights off), 1 = night. */
  night: number
}

type BranchPlacement = {
  key: string
  position: [number, number, number]
  rotation: [number, number, number]
}

export default function RainTree({ night }: RainTreeProps) {
  const pointsRef = useRef<Points>(null)
  const materialRef = useRef<ShaderMaterial>(null)

  const {
    geometry,
    shellGeometry,
    uniforms,
    foliageUniforms,
    foliageGeometry,
    foliageMaterial,
    twigGeometry,
    starGeometry,
    apexGeometry,
    stars,
    bells,
    branches,
  } = useMemo(() => {
    // Three independent random streams, one per subsystem. Changing the light
    // rig can no longer silently move the stars, and the leaves cannot move
    // the bulbs — which is what happened when all three drew from a single
    // sequence in file order.
    const rig = buildLights(createRng(1886))

    const geom = new BufferGeometry()
    geom.setAttribute('position', new BufferAttribute(rig.positions, 3))
    geom.setAttribute('aTint', new BufferAttribute(rig.tints, 3))
    geom.setAttribute('aSeed', new BufferAttribute(rig.seeds, 1))
    geom.setAttribute('aSize', new BufferAttribute(rig.sizes, 1))
    geom.setAttribute('aKind', new BufferAttribute(rig.kinds, 1))
    geom.setAttribute('aSparkle', new BufferAttribute(rig.sparkles, 1))
    geom.setAttribute('aBob', new BufferAttribute(rig.bobs, 1))
    // The drips hang nearly to the ground now, so the rig is no longer a cap
    // over the crown and the bounds have to cover the whole tree.
    geom.boundingSphere = new Sphere(
      new Vector3(0, TREE_HEIGHT * 0.45, 0),
      CANOPY_RADIUS * 1.35,
    )

    // --- Leaves ------------------------------------------------------------
    // Built after the bulbs, because every leaf vertex bakes how much bulb
    // light reaches it. Twigs first: some of the leaf clusters hang off them.
    // Its own random stream, deliberately — see above.
    const leafRng = createRng(1886 ^ 0x1eaf)
    const twigs = buildTwigs(leafRng)
    const foliage = buildFoliage(leafRng, rig.canopyBulbs, twigs.twigs)
    const atlas = buildLeafAtlas(leafRng)

    const sharedUniforms = {
      uTime: { value: 0 },
      uMix: { value: 0 },
      uColorA: { value: new Color(TREE_THEMES[0].color) },
      uColorB: { value: new Color(TREE_THEMES[1].color) },
      uPulse: { value: 1 },
    }

    /**
     * The foliage shares the light rig's theme uniforms by reference, so the
     * leaves cross-fade red -> blue -> gold with the bulbs in the same frame,
     * from the same two Colors, with no second update path to keep in step.
     */
    const foliageGlow = {
      uColorA: sharedUniforms.uColorA,
      uColorB: sharedUniforms.uColorB,
      uMix: sharedUniforms.uMix,
      uGlow: { value: 0 },
    }

    /**
     * Lambert, not standard: the canopy is thousands of alpha-tested quads and
     * the fill cost is all that matters here. A rough dielectric leaf gains
     * nothing from a GGX lobe.
     *
     * The injected term is the whole lighting trick. `aGlow` is how much of
     * the 2,000 bulbs' light reaches this vertex, measured once at build time;
     * multiplying it by the live theme colour is what makes a bulb appear to
     * light the leaves around it without a single extra three.js light.
     */
    const leafMaterial = new MeshLambertMaterial({
      color: new Color(FOLIAGE_COLOR),
      map: atlas.texture,
      alphaTest: LEAF_ALPHA_TEST,
      side: DoubleSide,
    })
    leafMaterial.customProgramCacheKey = () => 'canary-raintree-foliage'
    leafMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uColorA = foliageGlow.uColorA
      shader.uniforms.uColorB = foliageGlow.uColorB
      shader.uniforms.uMix = foliageGlow.uMix
      shader.uniforms.uGlow = foliageGlow.uGlow

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           attribute float aGlow;
           attribute float aShade;
           varying float vGlow;
           varying float vShade;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vGlow = aGlow;
           vShade = aShade;`,
        )

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform vec3 uColorA;
           uniform vec3 uColorB;
           uniform float uMix;
           uniform float uGlow;
           varying float vGlow;
           varying float vShade;`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
           // Self-shading: deep leaves and the mottling of the mass.
           diffuseColor.rgb *= vShade;
           // Bulb light. Mostly the bulb's own colour, because a bright close
           // source washes a thin leaf out, with enough of the leaf's green
           // left in it that the canopy never turns into coloured paper.
           vec3 bulb = mix(uColorA, uColorB, uMix);
           totalEmissiveRadiance += bulb * (vGlow * uGlow) * (0.55 + 0.9 * diffuseColor.rgb);`,
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
           #if ( NUM_DIR_LIGHTS > 0 )
             // Light coming through the leaf from behind. directionalLights[0]
             // is the scene's one key light, pointing at the sun by day and the
             // moon by night; its .direction already points towards the light.
             float backlit = max(0.0, -dot(geometryNormal, directionalLights[0].direction));
             reflectedLight.indirectDiffuse +=
               directionalLights[0].color * (backlit * backlit * ${FOLIAGE_TRANSLUCENCY.toFixed(3)} * vShade)
               * diffuseColor.rgb;
           #endif`,
        )
    }

    // --- 170 stars pinned across the whole crown ---------------------------
    // Area-weighted (sqrt) so they cover the dome evenly from apex to rim,
    // which is how they are strung in the photographs — not just near the top.
    //
    // Third stream. These used to take whatever the light rig had left the
    // shared sequence on, which made every star and bell in the tree a hostage
    // to the bulb count; pinning them here is what lets the rig be tuned.
    const rng = createRng(1886 ^ 0x57a5)
    const dummy = new Object3D()
    const facing = new Vector3()
    const starList = Array.from({ length: STAR_COUNT }, (_, i) => {
      const theta = rng() * Math.PI * 2
      const u = Math.sqrt(rng()) * 0.97
      const point = canopyPoint(u, theta, 1.05, new Vector3())
      dummy.position.copy(point)
      dummy.lookAt(outwardFrom(point, facing))
      return {
        key: `star-${i}`,
        position: [point.x, point.y, point.z] as [number, number, number],
        rotation: [dummy.rotation.x, dummy.rotation.y, dummy.rotation.z] as [
          number,
          number,
          number,
        ],
        scale: 0.75 + rng() * 0.7,
      }
    })

    // --- 150 clay bells hanging under the crown ----------------------------
    const bellList = Array.from({ length: BELL_COUNT }, (_, i) => {
      const theta = rng() * Math.PI * 2
      const u = 0.3 + rng() * 0.68
      const anchor = canopyPoint(u, theta, 1.0, new Vector3())
      const drop = Math.min(1.2 + rng() * 2.6, Math.max(0, anchor.y - 3))
      return {
        key: `bell-${i}`,
        position: [anchor.x, anchor.y - drop, anchor.z] as [number, number, number],
        scale: 0.9 + rng() * 0.6,
      }
    })

    // --- Main limbs --------------------------------------------------------
    const up = new Vector3(0, 1, 0)
    const dir = new Vector3()
    const branchList: BranchPlacement[] = Array.from(
      { length: BRANCH_COUNT },
      (_, i) => {
        const angle = (i / BRANCH_COUNT) * Math.PI * 2
        dir
          .set(
            Math.cos(angle) * Math.cos(BRANCH_TILT),
            Math.sin(BRANCH_TILT),
            Math.sin(angle) * Math.cos(BRANCH_TILT),
          )
          .normalize()
        dummy.quaternion.setFromUnitVectors(up, dir)
        const mid = new Vector3(Math.cos(angle) * 2, TRUNK_HEIGHT - 0.2, Math.sin(angle) * 2)
          .addScaledVector(dir, BRANCH_LENGTH / 2)
        return {
          key: `branch-${i}`,
          position: [mid.x, mid.y, mid.z] as [number, number, number],
          rotation: [dummy.rotation.x, dummy.rotation.y, dummy.rotation.z] as [
            number,
            number,
            number,
          ],
        }
      },
    )

    return {
      geometry: geom,
      shellGeometry: buildShellGeometry(),
      uniforms: sharedUniforms,
      foliageUniforms: foliageGlow,
      foliageGeometry: foliage.geometry,
      foliageMaterial: leafMaterial,
      twigGeometry: twigs.geometry,
      starGeometry: makeStarGeometry(1.25, 0.5),
      apexGeometry: makeStarGeometry(2.6, 1.05),
      stars: starList,
      bells: bellList,
      branches: branchList,
    }
  }, [])

  const themeIndex = useRef(0)
  const themeClock = useRef(0)
  /**
   * The foliage's glow strength, held by reference so the frame loop is not
   * writing into a value produced by `useMemo`. It is the very same uniform
   * object the leaf shader was compiled against, so setting `.value` here is
   * what the leaves read next frame.
   */
  const foliageGlowRef = useRef(foliageUniforms.uGlow)

  useFrame((state, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05)

    // Slow breathing pulse; lights fade out in daylight. Updated before the
    // bail-out below, so the leaves follow the hour even on a frame where the
    // bulb material has not been attached yet.
    const breathe = 0.9 + Math.sin(state.clock.elapsedTime * 0.9) * 0.1
    // The leaves breathe with the bulbs that light them.
    foliageGlowRef.current.value = breathe * night * FOLIAGE_GLOW

    const material = materialRef.current
    if (!material) return

    material.uniforms.uTime.value = state.clock.elapsedTime

    // Hold a theme, then cross-fade into the next one.
    themeClock.current += delta
    if (themeClock.current > THEME_HOLD + THEME_FADE) {
      themeClock.current = 0
      themeIndex.current = (themeIndex.current + 1) % TREE_THEMES.length
      material.uniforms.uColorA.value.set(TREE_THEMES[themeIndex.current].color)
      material.uniforms.uColorB.value.set(
        TREE_THEMES[(themeIndex.current + 1) % TREE_THEMES.length].color,
      )
    }
    material.uniforms.uMix.value =
      themeClock.current <= THEME_HOLD
        ? 0
        : (themeClock.current - THEME_HOLD) / THEME_FADE

    material.uniforms.uPulse.value = breathe * night
  })

  const starBrightness = useMemo(
    () => new Color().setScalar(0.18 + 0.82 * night),
    [night],
  )

  return (
    <group>
      {/*
        The interior. Not the canopy — the leaves are. This only stops you
        seeing the far side's bulbs through a gap in the near foliage, so it
        sits well inside the leaf mass and is vertex-mottled rather than flat.
      */}
      <mesh geometry={shellGeometry}>
        <meshLambertMaterial
          color={SHELL_COLOR}
          vertexColors
          flatShading
          side={DoubleSide}
        />
      </mesh>

      {/* Stout low bole */}
      <mesh position-y={TRUNK_HEIGHT / 2} castShadow receiveShadow>
        <cylinderGeometry
          args={[TRUNK_TOP_RADIUS, TRUNK_BASE_RADIUS, TRUNK_HEIGHT, 14]}
        />
        <meshStandardMaterial color={BARK_COLOR} roughness={1} />
      </mesh>

      {/* Main limbs lifting into the crown, all finishing under the leaves */}
      {branches.map((branch) => (
        <mesh
          key={branch.key}
          position={branch.position}
          rotation={branch.rotation}
          castShadow
        >
          <cylinderGeometry
            args={[BRANCH_TIP_RADIUS, BRANCH_BASE_RADIUS, BRANCH_LENGTH, 8]}
          />
          <meshStandardMaterial color={BARK_COLOR} roughness={1} />
        </mesh>
      ))}

      {/* Secondary branching, so from underneath there are limbs and not a lid */}
      <mesh geometry={twigGeometry} castShadow>
        <meshLambertMaterial color={BARK_COLOR} />
      </mesh>

      {/* Every leaf in the tree, in one draw call */}
      <mesh geometry={foliageGeometry} material={foliageMaterial} castShadow />

      {/* Every bulb, curtain strand and dancing ball, in one draw call */}
      <points ref={pointsRef} geometry={geometry} frustumCulled={false}>
        <shaderMaterial
          ref={materialRef}
          vertexShader={vertexShader}
          fragmentShader={fragmentShader}
          uniforms={uniforms}
          transparent
          depthWrite={false}
          blending={AdditiveBlending}
        />
      </points>

      {/* 170 stars across the canopy */}
      <Instances limit={STAR_COUNT} geometry={starGeometry} frustumCulled={false}>
        <meshBasicMaterial toneMapped={false} color={starBrightness} side={DoubleSide} />
        {stars.map((star) => (
          <Instance
            key={star.key}
            position={star.position}
            rotation={star.rotation}
            scale={star.scale}
          />
        ))}
      </Instances>

      {/* 150 clay bells */}
      <Instances limit={BELL_COUNT} frustumCulled={false}>
        <cylinderGeometry args={[0.09, 0.2, 0.32, 8, 1, true]} />
        <meshStandardMaterial color="#b4542c" roughness={0.85} side={DoubleSide} />
        {bells.map((bell) => (
          <Instance key={bell.key} position={bell.position} scale={bell.scale} />
        ))}
      </Instances>

      {/* Finial star at the crown, as in the 2023/2024/2025 photographs */}
      <mesh geometry={apexGeometry} position={[0, TREE_HEIGHT + 1.8, 0]}>
        <meshBasicMaterial toneMapped={false} color={starBrightness} side={DoubleSide} />
      </mesh>

      {/* The tree throws real light on the crowd underneath */}
      {night > 0.05 && (
        <pointLight
          position={[0, 12, 0]}
          intensity={520 * night}
          distance={120}
          decay={1.7}
          color="#ffb978"
        />
      )}
    </group>
  )
}
