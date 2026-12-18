import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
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
  type PerspectiveCamera,
  type ShaderMaterial,
} from 'three'
import { createRng } from '../layout'
import {
  createFigureParts,
  createPose,
  writeFigure,
  type Palette,
} from '../stage/humanRig'
import { buildSignAtlas, createSignMesh, STALL_SIGN_LAYOUT } from './signAtlas'
import {
  glowFragmentShader,
  glowVertexShader,
  lightFragmentShader,
  lightVertexShader,
} from './stallShaders'
import { buildStalls } from './stallBuild'
import { STALL_STATIONS, stallSites, type StallRing, type StallSite } from './stallLayout'
import {
  PROP_BOXES_PER_PERSON,
  PROP_CYLINDERS_PER_PERSON,
  PROP_SPHERES_PER_PERSON,
  createVendorFrame,
  drawCustomerProps,
  drawVendorProps,
  phoneIsOut,
  poseCustomer,
  poseVendor,
  stallPalette,
  type CustomerRole,
} from './vendorWork'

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
 * NOT ONE THREE.JS LIGHT. See the note at the top of `stallBuild.ts`.
 */

export type { StallKind, StallSite, StallRing, Station } from './stallLayout'
export { stallSites, STALL_MAX_HEIGHT, VELI_TREE_CENTRE } from './stallLayout'

/**
 * How far away a stall still gets its vendor posed with full IK, and how many
 * stalls at a time. Posing is 24 matrix composes a figure, so this is the knob.
 *
 * Nine is chosen against the bazaar's own geometry rather than plucked: standing
 * in the lane you can see the four pitches on each side of you plus the van at
 * the end, and standing at the ring you can see about five of a six-pitch run.
 * Nine therefore covers everything a person can actually look at, and the
 * remaining pitches cost nothing until you walk to them.
 */
const VENDOR_STALLS = 9
/**
 * Customers are three bodies a pitch, so they are capped harder. Five pitches
 * of queue is still fifteen people, which at a counter is a crowd.
 */
const CUSTOMER_STALLS = 5
/** Past this, nobody at a stall is posed at all. */
const PEOPLE_CUT = 52

/** Figures the rig has to have room for, worst case. */
const FIGURE_BUDGET = VENDOR_STALLS + CUSTOMER_STALLS * STALL_STATIONS.length

/**
 * Every third pitch has somebody walking away from it with what they bought,
 * on a slow circuit in front of the counter. A queue where nobody ever leaves
 * is a waxwork; this is the cheapest possible fix for it.
 */
const LEAVER_EVERY = 3
const LEAVER_PERIOD = 9.4
const LEAVER_CENTRE_OUT = 3.6
const LEAVER_RADIUS_ALONG = 2.0
const LEAVER_RADIUS_OUT = 1.3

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

type PersonRuntime = {
  pose: ReturnType<typeof createPose>
  palette: Palette
}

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
    const figureParts = createFigureParts(FIGURE_BUDGET, {
      cylinders: FIGURE_BUDGET * PROP_CYLINDERS_PER_PERSON,
      spheres: FIGURE_BUDGET * PROP_SPHERES_PER_PERSON,
      boxes: FIGURE_BUDGET * PROP_BOXES_PER_PERSON,
    })
    // Palettes are drawn from a stream of their own so that adding a pitch does
    // not restyle everybody downstream of it.
    const paletteRng = createRng((seed * 7919 + 13) >>> 0)
    const palettes: Palette[] = []
    // Our own palette, not the stage band's: measured through the night grade,
    // humanRig's navy shirt and black trousers resolve to 0.1% and 0.0% display
    // luminance under a tarpaulin. See the note in vendorWork.ts.
    for (let i = 0; i < 64; i++) palettes.push(stallPalette(paletteRng))

    const vendorRuntime: PersonRuntime[] = market.vendors.map((vendor) => ({
      pose: createPose(),
      palette: palettes[vendor.palette % palettes.length],
    }))
    const customerRuntime: PersonRuntime[] = market.customers.map((customer) => ({
      pose: createPose(),
      palette: palettes[customer.palette % palettes.length],
    }))

    // Customers grouped by stall, so a frame can pick the nearest pitches
    // without scanning the whole list. Built once.
    const customersByStall = new Map<number, number[]>()
    market.customers.forEach((customer, i) => {
      const list = customersByStall.get(customer.stall)
      if (list) list.push(i)
      else customersByStall.set(customer.stall, [i])
    })

    // Which vendor belongs to which pitch. The builder pushes exactly one per
    // site, in site order, so this is the identity today -- and an explicit map
    // rather than that assumption, because a pitch that ever pushes two vendors
    // or none would otherwise silently pose the wrong body at the wrong stall.
    const vendorByStall: number[] = []
    market.vendors.forEach((vendor, i) => {
      vendorByStall[vendor.stall] = i
    })

    const order = sites.map((_unused, i) => i)
    const distances = new Float64Array(sites.length)

    return {
      sites,
      market,
      marketMaterial,
      atlas,
      signs,
      lightGeometry,
      glowGeometry,
      balloonGeometry,
      balloons,
      figureParts,
      vendorRuntime,
      customerRuntime,
      customersByStall,
      vendorByStall,
      order,
      distances,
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
    const { sites, order, distances, figureParts } = build
    const camera = state.camera.position
    for (let i = 0; i < sites.length; i++) {
      const dx = sites[i].position.x - camera.x
      const dz = sites[i].position.z - camera.z
      distances[i] = dx * dx + dz * dz
    }
    order.sort((a, b) => distances[a] - distances[b])

    figureParts.begin()
    const cut = PEOPLE_CUT * PEOPLE_CUT
    const vendorLimit = Math.min(VENDOR_STALLS, order.length)
    for (let rank = 0; rank < vendorLimit; rank++) {
      const stall = order[rank]
      if (distances[stall] > cut) break
      poseStallVendor(build, stall, time, vendorFrame)
      if (rank < CUSTOMER_STALLS) poseStallQueue(build, stall, time)
    }
    figureParts.end()
  })

  return (
    <group name="stalls">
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

/** Only the parts of the memoised build the posing functions below touch. */
type Build = {
  sites: StallSite[]
  market: ReturnType<typeof buildStalls>
  figureParts: ReturnType<typeof createFigureParts>
  vendorRuntime: PersonRuntime[]
  customerRuntime: PersonRuntime[]
  customersByStall: Map<number, number[]>
  vendorByStall: number[]
}

/** Pose and draw the vendor behind one counter. */
function poseStallVendor(
  build: Build,
  stall: number,
  time: number,
  frame: ReturnType<typeof createVendorFrame>,
): void {
  const which = build.vendorByStall[stall]
  if (which === undefined) return
  const vendor = build.market.vendors[which]
  const runtime = build.vendorRuntime[which]
  const site = build.sites[vendor.stall]
  build.figureParts.sink.setPlacement(vendor.x, 0, vendor.z, vendor.yaw)
  poseVendor(runtime.pose, site.craft, time, vendor.phase, frame)
  writeFigure(build.figureParts.sink, runtime.pose, runtime.palette)
  drawVendorProps(build.figureParts.sink, runtime.pose, site.craft, frame)
}

/** Pose and draw everybody queueing at one counter. */
function poseStallQueue(build: Build, stall: number, time: number): void {
  const indices = build.customersByStall.get(stall)
  if (!indices) return
  const site = build.sites[stall]
  const forwardX = Math.sin(site.yaw)
  const forwardZ = Math.cos(site.yaw)
  const rightX = forwardZ
  const rightZ = -forwardX

  for (const index of indices) {
    const customer = build.market.customers[index]
    const runtime = build.customerRuntime[index]
    const station = STALL_STATIONS[customer.station]
    let role: CustomerRole = station.role
    // Every third pitch sends the back of its queue away with what they bought,
    // on a slow circuit in front of the counter.
    const leaves = customer.station === 2 && stall % LEAVER_EVERY === 0
    let x = customer.x
    let z = customer.z
    let yaw = customer.yaw
    let walk = 0

    if (leaves) {
      role = 'leaving'
      const t = ((time + customer.phase * (LEAVER_PERIOD / (Math.PI * 2))) % LEAVER_PERIOD) /
        LEAVER_PERIOD
      const angle = t * Math.PI * 2
      const along = Math.sin(angle) * LEAVER_RADIUS_ALONG
      const out = LEAVER_CENTRE_OUT - Math.cos(angle) * LEAVER_RADIUS_OUT
      x = site.position.x + rightX * along + forwardX * out
      z = site.position.z + rightZ * along + forwardZ * out
      // Face the way they are going: the tangent of the circuit.
      const dAlong = Math.cos(angle) * LEAVER_RADIUS_ALONG
      const dOut = Math.sin(angle) * LEAVER_RADIUS_OUT
      yaw = Math.atan2(rightX * dAlong + forwardX * dOut, rightZ * dAlong + forwardZ * dOut)
      // Stride at roughly 1.05 m/s: the circuit is 10.5 m and takes 9.4 s.
      walk = (time * 0.95 + customer.phase) % 1
    }

    const carries = role === 'leaving' || customer.station === 0
    const phone = phoneIsOut(role, time, customer.phase)
    build.figureParts.sink.setPlacement(x, 0, z, yaw)
    poseCustomer(runtime.pose, role, time, customer.phase, walk, carries)
    writeFigure(build.figureParts.sink, runtime.pose, runtime.palette)
    drawCustomerProps(build.figureParts.sink, runtime.pose, role, carries, phone)
  }
}
