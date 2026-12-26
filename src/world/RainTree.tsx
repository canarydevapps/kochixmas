import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Euler,
  FrontSide,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  Points,
  Quaternion,
  Sphere,
  Vector3,
  type Mesh,
  type ShaderMaterial,
} from 'three'
import { serverNow } from '../net/serverClock'
import { strobesAllowed } from './flashSafety'
import { createRng } from './layout'
import { CANOPY_RADIUS, TREE_HEIGHT, buildShellGeometry } from './raintree/crown'
import { LEAF_SEED, TREE_SEED, bakeFoliage, buildTwigs, planFoliage } from './raintree/foliage'
import {
  FINIAL_MAST,
  FINIAL_RADIUS,
  FINIAL_Y,
  STAR_RADIUS,
  buildHangers,
} from './raintree/hangers'
import { LEAF_ALPHA_TEST, buildLeafAtlas } from './raintree/leafTexture'
import { ICE, createTreeLightMaterial, updateTreeLights } from './raintree/iceLights'
import { buildLights } from './raintree/lights'
import {
  buildBellGeometry,
  buildCordGeometry,
  buildDappleTexture,
  buildStarGeometry,
} from './raintree/ornaments'
import { buildWoodGeometry } from './raintree/wood'

/**
 * The rain tree at Veli Ground, Fort Kochi — a ~200-year-old Samanea saman
 * about 80 ft (24 m) tall, buried under lights every New Year.
 *
 * The crown's measured shape and the limb skeleton live in `raintree/crown.ts`;
 * the bole and the limbs in `raintree/wood.ts`; the leaves and the branchlets
 * in `raintree/foliage.ts`; the bipinnate leaf atlas in
 * `raintree/leafTexture.ts`; the bells, stars and the dappled light in
 * `raintree/ornaments.ts`, and what each of them hangs from in
 * `raintree/hangers.ts`; every bulb in `raintree/lights.ts`, which is the
 * part of the tree people actually come to see; and this year's ice-blue
 * colour and light show in `raintree/iceLights.ts`. What is left here is the
 * assembly: shaders, the swinging ornaments and the tree itself.
 *
 * Decoration follows this season's real plan: ~2,000 string-light sets (the
 * dense curtain field and the drips that fall from it to the ground), 170
 * stars, 150 clay bells and 100+ dancing balls, with a big green
 * tree-of-lights frame at the base.
 *
 * Every bulb, curtain strand and dancing ball is a single Points draw call;
 * every leaf in the tree is a second one; all the wood is a third. This has to
 * stay cheap enough for a mid-range Android phone.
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

/**
 * How far the shell is dragged toward whatever colour the canopy is showing.
 *
 * The shell is the one surface inside the crown that the bulbs do not light:
 * the leaves carry a baked per-vertex glow and it carries none, so while the
 * leaves cross-fade from gold to red to blue it stayed a fixed leaf-green.
 * Seen from the rim that read as flat painted slabs lying across the dome
 * wherever the leaf layer thinned — easily the most visible artifact in the
 * hero view, and invisible to every numeric check, because the geometry was
 * doing exactly what it was asked to do. Taking the canopy's own hue and
 * sitting well below it in value turns it back into the shadow behind the
 * leaves, which is all it was ever meant to be.
 */
const SHELL_TINT = 0.8
/** How far the shell is darkened at full night, after taking the tint. */
const SHELL_DARKEN = 0.8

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
 * The paper the stars are made of. In the 2026 ice-blue year every star in the
 * crown is warm: white, cream and gold points scattered through the blue, which
 * is what makes the blue read as cold. Red is out this year. Repeats are the
 * weighting.
 *
 * These are what a star looks like switched off, in daylight, which is how it
 * spends most of the day and what it never used to have: the old stars were an
 * unlit white multiplied by 0.18 until nightfall, so by day every one of them
 * was a mid-grey slab.
 */
const STAR_PAPER = [
  '#f6f2e8',
  '#f3dfae',
  '#f0bd2c',
  '#f6f2e8',
  '#ffd36a',
  '#f3dfae',
  '#f6f2e8',
  '#f0bd2c',
  '#f3dfae',
  '#ffd36a',
  '#f6f2e8',
  '#f3dfae',
] as const

/**
 * How hard a star glows at full night, as a multiple of its paper colour.
 * Past 1 on purpose: it has to clear the night grade's bloom threshold to read
 * as lit from inside rather than as a pale object.
 */
const STAR_GLOW = 1.5

/**
 * Where the camera counts as under the crown, in the tree's own frame: inside
 * this radius and below this height. Only the leaf draw order hangs on it; see
 * `FoliageBuild.indexFromInside`.
 */
const UNDER_RADIUS = 27
const UNDER_HEIGHT = 15

/**
 * The colour of the tree, this year and only this year: 2026 is ICE BLUE.
 *
 * The bulbs, their 30 s ice-blue / 5 s multicolour-flicker cycle and their
 * shader live in `raintree/iceLights.ts`, driven from the shared server clock.
 * This replaced the five-year theme rotation (2025 gold, 2023 red, 2024 blue,
 * 2019 green, 2022 white) that cycled on each phone's own clock.
 *
 * What is set here is everything ELSE that takes the canopy's colour — the
 * leaves' baked bulb glow, the ground pool, the crown's shadow — which reads
 * the tint `updateTreeLights` writes each frame.
 */
const CANOPY_TINT = ICE.mid

/**
 * The warm light the tree throws on the crowd, re-tinted ice blue for 2026.
 * #8fd0ff has the same luminance as the old #ffb978, so the limb-clip tuning
 * in the comment on the point light below still holds.
 */
const TREE_LIGHT_COLOR = '#8fd0ff'

/** The finial on top: gold, as on the real tree. */
const FINIAL_COLOR = '#ffcf4a'

/**
 * The wire the bulbs are clipped to.
 *
 * Twenty-odd thousand short segments, drawn only within a few tens of metres.
 * The fade is the whole reason this is affordable: close up it is the detail
 * that stops every bulb looking like it is floating, and past 55 m it costs
 * nothing but the vertex transform, which is what keeps the aerial view — the
 * one view that has already been signed off — pixel-for-pixel as it was.
 */
const wireVertexShader = /* glsl */ `
  varying float vFade;
  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    // edge0 < edge1. A reversed smoothstep is undefined in GLSL and this
    // codebase has shipped one twice.
    vFade = 1.0 - smoothstep(16.0, 55.0, -mvPosition.z);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const wireFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  varying float vFade;
  void main() {
    if (vFade <= 0.004) discard;
    gl_FragColor = vec4(uColor, vFade * 0.75);
  }
`

/**
 * Dappled light and shade on the ground under the crown.
 *
 * Two texture lookups at different scales, drifting against each other, which
 * is enough to read as leaf shadow moving in the wind without any of it being
 * real. By day it darkens; at night it washes the ground with the theme's
 * colour where the gaps in the canopy are, which is where the bulbs shine
 * through. One blended disc, one draw call, no extra lights.
 */
const dappleVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const dappleFragmentShader = /* glsl */ `
  uniform sampler2D uDapple;
  uniform float uTime;
  uniform float uNight;
  uniform vec3 uGlow;
  uniform vec3 uShade;

  varying vec2 vUv;

  void main() {
    vec2 drift = vec2(uTime * 0.0045, uTime * 0.0027);
    float coarse = texture2D(uDapple, vUv * 3.0 + drift).r;
    float fine = texture2D(uDapple, vUv * 8.0 - drift * 1.7).r;
    float cover = clamp(coarse * 0.72 + fine * 0.52 - 0.12, 0.0, 1.0);

    // Soft rim, so the pool does not end in a drawn circle. edge0 < edge1.
    float r = length(vUv - 0.5) * 2.0;
    float edge = 1.0 - smoothstep(0.52, 1.0, r);
    if (edge <= 0.002) discard;

    vec3 tint = mix(uShade, uGlow, uNight);
    float amount = mix(cover * 0.40, (1.0 - cover) * 0.34, uNight) * edge;
    gl_FragColor = vec4(tint, amount);
  }
`

type RainTreeProps = {
  /** 0 = daylight (lights off), 1 = night. */
  night: number
}

export default function RainTree({ night }: RainTreeProps) {
  const pointsRef = useRef<Points>(null)
  const bellsRef = useRef<InstancedMesh>(null)
  const cordsRef = useRef<InstancedMesh>(null)
  const starsRef = useRef<InstancedMesh>(null)
  const foliageRef = useRef<Mesh>(null)
  const dappleRef = useRef<ShaderMaterial>(null)
  const shellRef = useRef<MeshLambertMaterial>(null)
  /** Scratch colour, so the frame loop allocates nothing. */
  const shellBase = useRef(new Color(SHELL_COLOR))

  const {
    geometry,
    shellGeometry,
    woodGeometry,
    wireGeometry,
    lightMaterial,
    canopyTint,
    wireUniforms,
    dappleUniforms,
    foliageUniforms,
    foliageGeometry,
    foliageOrders,
    foliageMaterial,
    twigGeometry,
    starGeometry,
    starMaterial,
    starUniforms,
    bellGeometry,
    cordGeometry,
    stars,
    bells,
  } = useMemo(() => {
    // Three independent random streams, one per subsystem. Changing the light
    // rig can no longer silently move the stars, and the leaves cannot move
    // the bulbs — which is what happened when all three drew from a single
    // sequence in file order.
    //
    // The leaves are PLACED first and lit second, with the rig strung in
    // between: the bulbs sit on the leaves, and the leaves bake the bulbs.
    // Twigs before leaves: some of the leaf clusters hang off them.
    const leafRng = createRng(LEAF_SEED)
    const twigs = buildTwigs(leafRng)
    const leafPlan = planFoliage(leafRng, twigs.twigs)
    const rig = buildLights(createRng(TREE_SEED), leafPlan.surface)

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

    const wires = new BufferGeometry()
    wires.setAttribute('position', new BufferAttribute(rig.wires, 3))
    wires.boundingSphere = new Sphere(
      new Vector3(0, TREE_HEIGHT * 0.45, 0),
      CANOPY_RADIUS * 1.35,
    )

    // --- Leaves ------------------------------------------------------------
    // Lit after the bulbs are strung, because every leaf vertex bakes how much
    // bulb light reaches it. The leaf stream then goes on to draw the atlas.
    const foliage = bakeFoliage(leafPlan, rig.canopyBulbs)
    const atlas = buildLeafAtlas(leafRng)

    /**
     * The colour the canopy washes the leaves with: ice blue, lifting toward
     * white while the bulbs flicker. `updateTreeLights` writes it every frame.
     * The leaf shader still takes an A/B pair and a mix (it is unchanged, so
     * its program is too); both ends are this one Color.
     */
    const canopyTint = { value: new Color(CANOPY_TINT) }
    const foliageGlow = {
      uColorA: canopyTint,
      uColorB: canopyTint,
      uMix: { value: 0 },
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

    // --- 170 stars and 150 clay bells, hung from the tree --------------------
    // From the tree that was just built, not from the crown's formula: every
    // one is tied to a leaf cluster or a limb and hangs clear below it. See
    // `raintree/hangers.ts` for why that distinction is the whole point.
    //
    // Third stream. These used to take whatever the light rig had left the
    // shared sequence on, which made every star and bell in the tree a hostage
    // to the bulb count; pinning them here is what lets the rig be tuned.
    const hung = buildHangers(createRng(TREE_SEED ^ 0x57a5), foliage)

    /**
     * Paper, lit like paper by day and from inside at night.
     *
     * Lambert rather than the unlit material these had: an unlit star has no
     * form in daylight, and has to be dimmed by hand to stop it glowing at
     * noon — which is how they came to be grey. The glow is the paper's own
     * colour pushed into the emissive term, so a red star glows red.
     */
    const starGlow = { uStarGlow: { value: 0 } }
    const paper = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide })
    paper.customProgramCacheKey = () => 'canary-raintree-star'
    paper.onBeforeCompile = (shader) => {
      shader.uniforms.uStarGlow = starGlow.uStarGlow
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uStarGlow;`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
           totalEmissiveRadiance += diffuseColor.rgb * uStarGlow;`,
        )
    }

    const wood = buildWoodGeometry()

    return {
      geometry: geom,
      shellGeometry: buildShellGeometry(),
      woodGeometry: wood.geometry,
      wireGeometry: wires,
      lightMaterial: createTreeLightMaterial(),
      canopyTint: canopyTint.value,
      wireUniforms: { uColor: { value: new Color('#3a3630') } },
      dappleUniforms: {
        uDapple: { value: buildDappleTexture() },
        uTime: { value: 0 },
        uNight: { value: 0 },
        uGlow: { value: new Color(CANOPY_TINT) },
        uShade: { value: new Color('#101c0d') },
      },
      foliageUniforms: foliageGlow,
      foliageGeometry: foliage.geometry,
      foliageOrders: {
        // `geometry.index` as built is the outside-in order.
        fromOutside: foliage.geometry.index as BufferAttribute,
        fromInside: foliage.indexFromInside,
      },
      foliageMaterial: leafMaterial,
      twigGeometry: twigs.geometry,
      // Origin at the tip of the top point, so a star swings about the end of
      // its string.
      starGeometry: buildStarGeometry(STAR_RADIUS, STAR_RADIUS * 0.4, STAR_RADIUS * 0.3, true),
      starMaterial: paper,
      starUniforms: starGlow,
      bellGeometry: buildBellGeometry(),
      cordGeometry: buildCordGeometry(),
      stars: hung.stars,
      bells: hung.bells,
    }
  }, [])

  /**
   * The foliage's glow strength, held by reference so the frame loop is not
   * writing into a value produced by `useMemo`. It is the very same uniform
   * object the leaf shader was compiled against, so setting `.value` here is
   * what the leaves read next frame.
   */
  const foliageGlowRef = useRef(foliageUniforms.uGlow)

  /** The star glow, held by reference for the same reason. */
  const starGlowRef = useRef(starUniforms.uStarGlow)

  /** Scratch for the ornament matrices; all of them rebuild every frame. */
  const swing = useMemo(
    () => ({
      matrix: new Matrix4(),
      quaternion: new Quaternion(),
      turned: new Quaternion(),
      euler: new Euler(),
      position: new Vector3(),
      scale: new Vector3(),
      camera: new Vector3(),
    }),
    [],
  )

  useFrame((state) => {
    const time = state.clock.elapsedTime

    // --- The light show ----------------------------------------------------
    // 30 s ice blue, 5 s flicker, on the server clock so every visitor sees
    // the same moment. Uniform writes only; the shader does the rest. It also
    // writes the canopy tint the leaves, the ground pool and the shell take.
    const show = updateTreeLights(
      lightMaterial.uniforms,
      serverNow(),
      night,
      strobesAllowed(),
      canopyTint,
    )
    // The leaves glow with the bulbs that light them: at night only, since
    // their glow is baked bulb light and by day the sun swamps it.
    foliageGlowRef.current.value = show.breathe * night * FOLIAGE_GLOW

    starGlowRef.current.value = night * STAR_GLOW

    // --- Leaf draw order ---------------------------------------------------
    // Front to back, whichever side of the leaves the camera is on, so the
    // depth test rejects the layers behind before they are shaded. Two index
    // buffers over one set of vertices; swapping them is a pointer.
    const leaves = foliageRef.current
    if (leaves) {
      const eye = leaves.worldToLocal(swing.camera.copy(state.camera.position))
      const under =
        eye.y < UNDER_HEIGHT && eye.x * eye.x + eye.z * eye.z < UNDER_RADIUS * UNDER_RADIUS
      const order = under ? foliageOrders.fromInside : foliageOrders.fromOutside
      if (leaves.geometry.index !== order) leaves.geometry.setIndex(order)
    }

    // --- The stars and the bells swing ---------------------------------------
    // Each one is an anchor on the tree, a drop, and a swing: the instance
    // matrices are rebuilt every frame about the anchor, so the string and
    // the thing on the end of it pivot together from the point the string is
    // actually tied to.
    const bellMesh = bellsRef.current
    const cordMesh = cordsRef.current
    const starMesh = starsRef.current
    if (bellMesh && cordMesh && starMesh) {
      for (let i = 0; i < bells.length; i++) {
        const bell = bells[i]
        const a = bell.amplitude * Math.sin(time * bell.speed + bell.phase)
        const b = bell.amplitude * 0.62 * Math.cos(time * bell.speed * 0.83 + bell.phase)
        swing.euler.set(a, 0, b)
        swing.quaternion.setFromEuler(swing.euler)

        // Cord: a unit run from the anchor, stretched to the drop.
        swing.scale.set(1, bell.drop, 1)
        swing.matrix.compose(bell.anchor, swing.quaternion, swing.scale)
        cordMesh.setMatrixAt(i, swing.matrix)

        // Bell: the same pivot, translated down the swung cord.
        swing.position
          .set(0, -bell.drop, 0)
          .applyQuaternion(swing.quaternion)
          .add(bell.anchor)
        swing.scale.setScalar(bell.scale)
        swing.matrix.compose(swing.position, swing.quaternion, swing.scale)
        bellMesh.setMatrixAt(i, swing.matrix)
      }

      for (let i = 0; i < stars.length; i++) {
        const star = stars[i]
        const a = star.amplitude * Math.sin(time * star.speed + star.phase)
        const b = star.amplitude * 0.62 * Math.cos(time * star.speed * 0.83 + star.phase)
        swing.euler.set(a, 0, b)
        swing.quaternion.setFromEuler(swing.euler)

        // The string, a little stouter than a bell's cord.
        swing.scale.set(3, star.drop, 3)
        swing.matrix.compose(star.anchor, swing.quaternion, swing.scale)
        cordMesh.setMatrixAt(bells.length + i, swing.matrix)

        // The star turns slowly on its string as well as swinging with it.
        swing.position
          .set(0, -star.drop, 0)
          .applyQuaternion(swing.quaternion)
          .add(star.anchor)
        swing.euler.set(0, star.yaw + 0.3 * Math.sin(time * star.speed * 0.5 + star.phase), 0)
        swing.turned.setFromEuler(swing.euler).premultiply(swing.quaternion)
        swing.scale.setScalar(star.scale)
        swing.matrix.compose(swing.position, swing.turned, swing.scale)
        starMesh.setMatrixAt(i, swing.matrix)
      }

      bellMesh.instanceMatrix.needsUpdate = true
      cordMesh.instanceMatrix.needsUpdate = true
      starMesh.instanceMatrix.needsUpdate = true
    }

    // The colour the canopy is showing this frame, written by the show above.
    // Everything that has to agree with the leaves reads it from here.
    const tint = canopyTint

    const dapple = dappleRef.current
    if (dapple) {
      dapple.uniforms.uTime.value = time
      dapple.uniforms.uNight.value = night
      // The pool on the ground takes that colour too.
      dapple.uniforms.uGlow.value.copy(tint)
    }

    // ...and so does the interior shell. See SHELL_TINT.
    const shell = shellRef.current
    if (shell) {
      shell.color
        .copy(shellBase.current)
        .lerp(tint, SHELL_TINT * night)
        .multiplyScalar(1 - SHELL_DARKEN * night)
      // A little emissive so a gap still reads as shadow rather than as a
      // hole cut in the world, which is the job the shell was added to do.
      shell.emissive.copy(tint).multiplyScalar(0.03 * night)
    }
  })

  return (
    <group>
      {/*
        Dappled light and shade under the crown. Drawn first and with no depth
        write, so it blends over the ground and under everything standing on
        it. It is a blend, not a light: the brief for this tree is no new
        three.js lights, and a 3,000 m2 disc of shadow-mapped spot would be
        the most expensive object in the world.
      */}
      <mesh position={[0, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={-1}>
        <circleGeometry args={[CANOPY_RADIUS * 1.12, 48]} />
        <shaderMaterial
          ref={dappleRef}
          vertexShader={dappleVertexShader}
          fragmentShader={dappleFragmentShader}
          uniforms={dappleUniforms}
          transparent
          depthWrite={false}
        />
      </mesh>

      {/*
        The interior. Not the canopy — the leaves are. This only stops you
        seeing the far side's bulbs through a gap in the near foliage, so it
        sits well inside the leaf mass and is vertex-mottled rather than flat.

        Single-sided, and that is the point: its triangles are wound outward,
        so standing underneath the crown every one of them is back-facing and
        culled. The player walking under this tree sees leaves, limbs and sky
        through the gaps — never a ceiling.
      */}
      <mesh geometry={shellGeometry}>
        <meshLambertMaterial
          ref={shellRef}
          color={SHELL_COLOR}
          vertexColors
          flatShading
          side={FrontSide}
        />
      </mesh>

      {/*
        All the wood in the tree in one draw call: the buttressed bole and the
        seven limbs with their fourteen secondaries, which carry on climbing
        after the leaf mass starts rather than stopping at its edge.
      */}
      <mesh geometry={woodGeometry} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.97} metalness={0} />
      </mesh>

      {/* Branchlets, so from underneath there are twigs and not a lid */}
      <mesh geometry={twigGeometry} castShadow>
        <meshLambertMaterial color="#4a3b2c" />
      </mesh>

      {/* Every leaf in the tree, in one draw call */}
      <mesh ref={foliageRef} geometry={foliageGeometry} material={foliageMaterial} castShadow />

      {/* The string the bulbs are clipped to. Fades out past ~55 m. */}
      <lineSegments geometry={wireGeometry} frustumCulled={false}>
        <shaderMaterial
          vertexShader={wireVertexShader}
          fragmentShader={wireFragmentShader}
          uniforms={wireUniforms}
          transparent
          depthWrite={false}
        />
      </lineSegments>

      {/*
        Every bulb, curtain strand, limb wrap and glowing ball, in one draw
        call: the 2026 ice-blue rig and its flicker (raintree/iceLights.ts).
      */}
      <points
        ref={pointsRef}
        geometry={geometry}
        material={lightMaterial}
        frustumCulled={false}
      />

      {/*
        170 paper stars hanging in the tree, and the finial on top of it. The
        finial is the last two instances rather than a mesh of its own: the
        same star at twice the size, standing on a mast, which is a draw call
        saved. Two, crossed at right angles, because a flat star seen edge-on
        from the side of the maidan is a sliver.
      */}
      <instancedMesh
        args={[starGeometry, starMaterial, stars.length + 2]}
        frustumCulled={false}
        ref={(mesh) => {
          starsRef.current = mesh
          if (!mesh) return
          const paper = new Color()
          stars.forEach((star, i) => {
            mesh.setColorAt(i, paper.set(STAR_PAPER[star.tint % STAR_PAPER.length]))
          })
          // The finial: gold, upright, its lower points down in the top
          // leaves. The geometry's origin is its top tip, hence the offset.
          const finial = FINIAL_RADIUS / STAR_RADIUS
          for (let face = 0; face < 2; face++) {
            mesh.setColorAt(stars.length + face, paper.set(FINIAL_COLOR))
            mesh.setMatrixAt(
              stars.length + face,
              new Matrix4().compose(
                new Vector3(0, FINIAL_Y + FINIAL_RADIUS, 0),
                new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), (face * Math.PI) / 2),
                new Vector3(finial, finial, finial),
              ),
            )
          }
          mesh.instanceMatrix.needsUpdate = true
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
        }}
      />

      {/*
        The cords the bells hang on, the strings the stars hang on, and the
        mast under the finial: one more instance each, all the same cylinder.
      */}
      <instancedMesh
        args={[cordGeometry, undefined, bells.length + stars.length + 1]}
        frustumCulled={false}
        ref={(mesh) => {
          cordsRef.current = mesh
          if (!mesh) return
          // The mast never moves, so it is set once here and the frame loop
          // leaves it alone.
          mesh.setMatrixAt(
            bells.length + stars.length,
            new Matrix4().compose(
              new Vector3(0, FINIAL_Y, 0),
              new Quaternion(),
              new Vector3(7, FINIAL_MAST, 7),
            ),
          )
          mesh.instanceMatrix.needsUpdate = true
        }}
      >
        <meshLambertMaterial color="#6a5a44" side={DoubleSide} />
      </instancedMesh>
      <instancedMesh
        ref={bellsRef}
        args={[bellGeometry, undefined, bells.length]}
        frustumCulled={false}
        castShadow
      >
        <meshStandardMaterial color="#b4542c" roughness={0.85} side={DoubleSide} />
      </instancedMesh>

      {/*
        The tree throws real light on the crowd underneath.

        A single point source inside a tree always blows out whichever limb is
        nearest it, and moving it only moves the hot spot. At y = 12, 520 put
        an outgoing radiance of 2.66 on the brightest limb vertex (measured at
        2.2, 10.0, 0.0): more than double the ~1.2 where ACES clips, so the
        limbs read as pale plastic pipe from underneath rather than as wood.

        Raising the light and trimming it trades that against the warm pool on
        the ground, because moving away from the limbs moves away from the
        crowd too. y = 14 at 480 is the knee of that curve: 1.19 on the limb,
        just under the clip, while the ground keeps 68% of its old level.

        CROSS-MODULE NOTE: that remaining 32% is a real change to shared
        lighting — irradiance at head height directly under the tree goes from
        9.9 to 6.7. The dappled disc below puts some of it back as colour
        rather than as level. If the crowd or the ground was tuned against the
        old number, this is the line to look at.
      */}
      {/* Always mounted, 0 by day: mounting a light at dusk changes three's
          light hash and recompiles every lit material in the scene. */}
      <pointLight
        position={[0, 14, 0]}
        intensity={480 * night}
        distance={120}
        decay={1.7}
        color={TREE_LIGHT_COLOR}
      />
    </group>
  )
}
