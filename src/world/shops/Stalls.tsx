import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedMesh,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Sphere,
  SphereGeometry,
  Vector3,
  type Group,
  type PerspectiveCamera,
  type ShaderMaterial,
} from 'three'
import { buildSignAtlas, createSignMesh, STALL_SIGN_LAYOUT } from './signAtlas'
import {
  glowFragmentShader,
  glowVertexShader,
  lightFragmentShader,
  lightVertexShader,
} from './stallShaders'
import { buildStalls } from './stallBuild'
import { cameraInStallFrame, createStallPeople, drawStallPeople } from './stallPeople'
import { createRealStallPeople } from './stallRealPeople'
import { loadPeople, type People } from '../people/assets'
import { stallSites, type StallRing } from './stallLayout'
import { createVendorFrame } from './vendorWork'

/**
 * The night market: tarpaulin pitches, the trade going on behind each counter,
 * and the people queueing at them.
 *
 * WHAT CHANGED, AND WHY IT IS A DIFFERENT TRADE FROM BEFORE
 *
 * This module used to be eight draw calls of instanced boxes: a merged pole
 * frame instanced per stall, ONE unit box carrying every flat part in the place,
 * one disc for every wheel. That is the correct shape when you have thousands of
 * copies of a few primitives. It is the wrong shape here, for two reasons that
 * only show up when you walk up to a stall rather than fly over it.
 *
 *   - Everything had to be a box. There was no pan, no gas ring, no urn, no
 *     glass rack, no brazier and no festoon wire, because a single instanced
 *     BoxGeometry cannot be any of those things.
 *   - It cost three draw calls a frame, for ever, to avoid holding about 1 MB
 *     of vertex data once. Twenty-five stalls is not a case where memory is the
 *     scarce resource; frame time on a mid-range Android is.
 *
 * So the whole static market is now BAKED into one vertex-coloured mesh (see
 * `meshBake.ts`) — the same call the park agent made, for the same reason —
 * which buys round pans, pipes, flames and real frustum bounds at one draw call
 * instead of three.
 *
 * DRAW CALLS, measured by counting what is added to the group: SEVEN, whatever
 * the stall count.
 *
 *   1  baked static market   poles, tarps, counters, stock, kit, carts, van
 *   1  hand-lettered boards  one instanced quad, one 1024x512 atlas
 *   1  pools of light        additive quads: ground pools and mouth glows
 *   1  balloons              instanced, animated
 *   3  people                the shared instanced meshes of stage/humanRig
 *   1  lights                every bulb, gas flame, ember and wisp of steam
 *
 * — which is eight, one FEWER than the nine the old arrangement would have cost
 * once signs and glows were added to it, and it carries all of the new detail.
 *
 * PLUS THE REAL PEOPLE, near the camera only. Within 28 m a vendor or customer
 * is a scanned, motion-captured person (`stallRealPeople.ts`) and their jointed
 * figure is not written; that is one draw call per avatar type in use, eight
 * at the very most (`STALL_CAST_SIZE`), and one for their contact shadows — and
 * none at all while nobody at a stall is that close. When everybody posed is
 * near, the three figure meshes above are empty and issue nothing.
 *
 * NOT ONE THREE.JS LIGHT. See the note at the top of `stallBuild.ts`.
 */

export type { StallKind, StallSite, StallRing, Station } from './stallLayout'
export { stallSites, STALL_MAX_HEIGHT, VELI_TREE_CENTRE } from './stallLayout'

/*
 * WHO IS AT THE STALLS and how far out they are posed now lives in
 * `stallPeople.ts` -- VENDOR_STALLS, CUSTOMER_STALLS, PEOPLE_CUT, FIGURE_BUDGET
 * and the posing itself. It was moved there so that it could be run, and
 * counted, without a WebGL context: for the whole life of this module the only
 * way to find out whether anybody was being drawn was to look at the screen, and
 * nobody was. See `drawStallPeople`.
 */

export type StallsProps = {
  /** 0 = day, 1 = night. Bulbs and the pools of light follow it. */
  night: number
  /**
   * Which rings to build.
   *
   * DEFAULTS TO 'veli' AND 'maidan' — the packed bazaar under the rain tree,
   * and the food frontage along the east edge of the open festival ground that
   * replaced the children's park. Thirteen pitches of the latter against the
   * bazaar's twenty-six, food and ice cream only: see `veli/maidan/site` for
   * why it is a frontage with the walking lanes left through it rather than a
   * second market.
   *
   * 'parade' puts another sixty-odd
   * pitches round the Parade Ground outline 1.6 km north — correct survey, real
   * edges, and nobody can walk to it: it is past the fog, past the city radius,
   * and the scene no longer renders the streets that lead there. Those pitches
   * were 60% of this module's triangles and vendors for a place the visitor
   * never reaches. Pass `rings={['parade', 'veli', 'maidan']}` to get them back.
   */
  rings?: readonly StallRing[]
  seed?: number
}

/**
 * How much more night fill a person at a stall gets than one in the open.
 * Tuned by looking, at 22:00, from the customer's side of a counter.
 */
const STALL_FILL_LIFT = 1

export default function Stalls({ night, rings = ['veli', 'maidan'], seed = 3112 }: StallsProps) {
  const build = useMemo(() => {
    const sites = stallSites(rings, seed)
    const market = buildStalls(sites, seed)

    /* ---- the baked market: one draw call ------------------------------- */
    const marketMaterial = new MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.04,
    })

    /* ---- the boards ----------------------------------------------------- */
    const atlas = buildSignAtlas(market.signRequests, STALL_SIGN_LAYOUT)
    const signs = createSignMesh(atlas, market.boards)
    signs.mesh.castShadow = false
    signs.mesh.receiveShadow = false

    /* ---- the lights ----------------------------------------------------- */
    const lightGeometry = new BufferGeometry()
    lightGeometry.setAttribute('position', new BufferAttribute(market.lights.positions, 3))
    lightGeometry.setAttribute('aSeed', new BufferAttribute(market.lights.seeds, 1))
    lightGeometry.setAttribute('aSize', new BufferAttribute(market.lights.sizes, 1))
    lightGeometry.setAttribute('aTint', new BufferAttribute(market.lights.tints, 3))
    lightGeometry.setAttribute('aKind', new BufferAttribute(market.lights.kinds, 1))
    // Hand-made bounds from the actual extent: the sprites rise up to a metre
    // above their anchors, so the radius is padded rather than recomputed.
    lightGeometry.boundingSphere = new Sphere(
      new Vector3(...market.lights.centre),
      market.lights.radius + 1.2,
    )

    /* ---- the pools of light --------------------------------------------- */
    const glowGeometry = new PlaneGeometry(1, 1)
    const glowCount = Math.max(market.glows.length, 1)
    const glowTints = new Float32Array(glowCount * 3)
    const glowStrengths = new Float32Array(glowCount)
    market.glows.forEach((glow, i) => {
      glowTints[i * 3] = glow.tint[0]
      glowTints[i * 3 + 1] = glow.tint[1]
      glowTints[i * 3 + 2] = glow.tint[2]
      glowStrengths[i] = glow.strength
    })
    glowGeometry.setAttribute('aTint', new InstancedBufferAttribute(glowTints, 3))
    glowGeometry.setAttribute('aStrength', new InstancedBufferAttribute(glowStrengths, 1))

    /* ---- balloons -------------------------------------------------------- */
    // 6 x 4 segments, not 8 x 6: a balloon is 300 mm across and never seen from
    // closer than a metre, and this is 36 triangles against 80.
    const balloonGeometry = new SphereGeometry(1, 6, 4)
    const balloons = new InstancedMesh(
      balloonGeometry,
      new MeshStandardMaterial({ roughness: 0.3, metalness: 0.05 }),
      Math.max(market.balloons.length, 1),
    )
    balloons.instanceColor = new InstancedBufferAttribute(
      new Float32Array(balloons.count * 3).fill(1),
      3,
    )
    balloons.castShadow = true
    balloons.frustumCulled = false
    balloons.count = market.balloons.length
    const balloonColour = new Color()
    const BALLOON_COLORS = ['#ff3d5f', '#ffd23c', '#2fa8d6', '#36c26b', '#b45bd6']
    market.balloons.forEach((_unused, i) => {
      balloonColour.set(BALLOON_COLORS[i % BALLOON_COLORS.length])
      balloons.setColorAt(i, balloonColour)
    })
    if (balloons.instanceColor) balloons.instanceColor.needsUpdate = true

    /* ---- people ---------------------------------------------------------- */
    // Built by `stallPeople.ts`, which also poses them, so a unit test can
    // construct exactly this and count what one frame actually draws.
    const people = createStallPeople(sites, market, seed)

    return {
      ...people,
      marketMaterial,
      atlas,
      signs,
      lightGeometry,
      glowGeometry,
      balloonGeometry,
      balloons,
      glowCount: market.glows.length,
    }
  }, [rings, seed])

  useEffect(() => {
    const current = build
    return () => {
      current.market.geometry.dispose()
      current.marketMaterial.dispose()
      current.signs.dispose()
      current.atlas.dispose()
      current.lightGeometry.dispose()
      current.glowGeometry.dispose()
      current.balloonGeometry.dispose()
      current.balloons.material.dispose()
      current.figureParts.dispose()
    }
  }, [build])

  /**
   * The real people. They load after the world is up (they are megabytes and
   * not in the bundle), so until they arrive -- and for good if they fail to --
   * `real` is null and every vendor and customer is the jointed figure.
   */
  const [loaded, setLoaded] = useState<People | null>(null)
  useEffect(() => {
    let alive = true
    loadPeople().then(
      (people) => {
        if (alive) setLoaded(people)
      },
      (error: unknown) => {
        // eslint-disable-next-line no-console
        console.warn('[stalls] real people did not load; keeping the built figures.', error)
      },
    )
    return () => {
      alive = false
    }
  }, [])
  const real = useMemo(
    () => (loaded ? createRealStallPeople(loaded, build.market) : null),
    [loaded, build],
  )
  useEffect(() => () => real?.set.dispose(), [real])

  const lightUniforms = useMemo(
    () => ({ uTime: { value: 0 }, uNight: { value: 1 }, uPixelScale: { value: 1200 } }),
    [],
  )
  const glowUniforms = useMemo(() => ({ uNight: { value: 1 } }), [])
  const lightMaterial = useRef<ShaderMaterial>(null)
  const glowMaterial = useRef<ShaderMaterial>(null)
  const glowMesh = useRef<InstancedMesh>(null)
  const dummy = useMemo(() => new Object3D(), [])
  const vendorFrame = useMemo(() => createVendorFrame(), [])
  /** The mounted market group, and scratch for the camera it converts. */
  const stallGroup = useRef<Group>(null)
  const camLocal = useMemo(() => new Vector3(), [])

  // The glow quads never move, so they are written the first frame they exist
  // rather than every frame.
  const glowsWritten = useRef(false)

  useFrame((state) => {
    const time = state.clock.elapsedTime
    // Bulbs come up with the evening but never go fully out: a stall's own
    // string is on while the stall is open, and the stalls open at four.
    const lit = 0.1 + 0.9 * night
    const { market } = build

    if (lightMaterial.current) {
      const uniforms = lightMaterial.current.uniforms
      uniforms.uTime.value = time
      uniforms.uNight.value = lit
      // Sprite size in metres needs the real projection: buffer height over
      // tan(half the vertical field). Read live, so it survives a resize, a
      // device-pixel-ratio change and any camera the scene swaps in.
      const camera = state.camera as PerspectiveCamera
      const fov = typeof camera.fov === 'number' ? camera.fov : 75
      const height = state.gl.domElement.height || 1080
      uniforms.uPixelScale.value = height / Math.tan((fov * Math.PI) / 360)
    }
    if (glowMaterial.current) glowMaterial.current.uniforms.uNight.value = lit
    build.signs.update(lit, time)

    if (!glowsWritten.current && glowMesh.current) {
      const mesh = glowMesh.current
      market.glows.forEach((glow, i) => {
        dummy.position.set(glow.position[0], glow.position[1], glow.position[2])
        dummy.rotation.set(glow.flat ? -Math.PI / 2 : 0, glow.yaw, 0, 'YXZ')
        dummy.scale.set(glow.width, glow.height, 1)
        dummy.updateMatrix()
        mesh.setMatrixAt(i, dummy.matrix)
      })
      mesh.instanceMatrix.needsUpdate = true
      glowsWritten.current = true
    }

    // Balloons tug at their strings.
    const { balloons } = build
    market.balloons.forEach((balloon, i) => {
      const bobX = Math.sin(time * 0.9 + balloon.phase) * 0.07
      const bobZ = Math.cos(time * 0.73 + balloon.phase * 1.7) * 0.06
      dummy.position.set(
        balloon.anchor.x + balloon.offset.x + bobX,
        balloon.anchor.y + balloon.offset.y + Math.sin(time * 1.4 + balloon.phase) * 0.03,
        balloon.anchor.z + balloon.offset.z + bobZ,
      )
      dummy.rotation.set(bobZ * 0.5, 0, -bobX * 0.5)
      dummy.scale.set(balloon.radius, balloon.radius * 1.22, balloon.radius)
      dummy.updateMatrix()
      balloons.setMatrixAt(i, dummy.matrix)
    })
    if (market.balloons.length > 0) balloons.instanceMatrix.needsUpdate = true

    /* ---- people: nearest pitches only ---------------------------------- */
    /*
     * THE CAMERA COMES INTO THE STALL FRAME FIRST. `sites[i].position` is Veli
     * survey metres (x ~ 295, z ~ 1577); `state.camera.position` is composed
     * world metres (x ~ -22, z ~ -91), because this group is mounted inside
     * `VELI_TO_MARINE`. Subtracting one from the other -- which is what this
     * did -- made every pitch ~1700 m away, so the cut below fired at rank 0
     * and not one vendor and not one customer was ever drawn, anywhere, for the
     * whole life of the module. The conversion is the group's own world matrix,
     * so it cannot disagree with the mount. See `cameraInStallFrame`.
     */
    if (stallGroup.current) {
      const cam = cameraInStallFrame(stallGroup.current, state.camera.position, camLocal)
      // Lifted over the walking crowd's fill: these people stand under a
      // tarpaulin whose bulbs are sprites, not lights, and a scanned figure in
      // its own dark clothes goes to a silhouette there. See `stallPalette`.
      real?.set.setFill(night, STALL_FILL_LIFT)
      drawStallPeople(build, cam.x, cam.z, time, vendorFrame, real)
    }
  })

  return (
    <group name="stalls" ref={stallGroup}>
      <mesh
        geometry={build.market.geometry}
        material={build.marketMaterial}
        castShadow
        receiveShadow
      />
      <primitive object={build.signs.mesh} />
      <instancedMesh
        ref={glowMesh}
        args={[build.glowGeometry, undefined, Math.max(build.glowCount, 1)]}
        count={build.glowCount}
        frustumCulled={false}
      >
        <shaderMaterial
          ref={glowMaterial}
          vertexShader={glowVertexShader}
          fragmentShader={glowFragmentShader}
          uniforms={glowUniforms}
          transparent
          depthWrite={false}
          side={DoubleSide}
          blending={AdditiveBlending}
        />
      </instancedMesh>
      <primitive object={build.balloons} />
      <primitive object={build.figureParts.group} />
      {/* Same group, same survey metres, as the figures they stand in for. */}
      {real && <primitive object={real.set.group} />}
      <points geometry={build.lightGeometry} frustumCulled={false}>
        <shaderMaterial
          ref={lightMaterial}
          vertexShader={lightVertexShader}
          fragmentShader={lightFragmentShader}
          uniforms={lightUniforms}
          transparent
          depthWrite={false}
          blending={AdditiveBlending}
        />
      </points>
    </group>
  )
}
