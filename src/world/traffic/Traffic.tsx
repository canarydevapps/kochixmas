/**
 * The traffic renderer.
 *
 * DRAW-CALL BUDGET (the whole system, moving and parked together)
 *   10  vehicle bodies     — one instanced mesh per type, bodies pre-merged
 *    4  vehicle paint      — scooter, motorbike, hatchback, sedan (instanceColor)
 *    1  wheels             — every wheel of every vehicle, one unit geometry
 *    1  riders             — two-wheeler riders (parked bikes get none)
 *    1  pillions
 *    3  head / tail / indicator lamps — emissive geometry, NOT three.js lights
 *    1  headlight beams    — additive cones, close range only
 *    3  barricades, cones, no-parking signs
 *   ==
 *   24  draw calls, independent of how many vehicles exist.
 *
 * COUNT BUDGET
 *   110 moving vehicles and 320 parked by default. The moving ones all live
 *   inside the clipped lane graph, so every vehicle simulated is a vehicle that
 *   could be seen; anything that drives out of the area is recycled back in.
 *   Per frame the CPU does: one spatial-hash rebuild, one IDM + pure-pursuit
 *   step per moving vehicle, and a matrix write per visible instance. LOD
 *   distances below cut the matrix writes down hard — beyond 95 m the wheels
 *   stop being written at all, beyond 320 m the vehicle is not written either.
 *
 * `night` and `phase` are props. This component never reads a clock: the time
 * of day belongs to whoever owns the daylight model.
 */

import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AdditiveBlending,
  Color,
  CylinderGeometry,
  DynamicDrawUsage,
  Euler,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  SphereGeometry,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three'
import layoutUrl from '../../../data/marine-drive-layout.json?url'
// The one gravity constant. A two-wheeler's lean angle is the same 9.81 the
// player falls under; see src/world/avatar/physics/gravity.ts.
import { GRAVITY } from '../avatar/physics/gravity'
import Barricades, { buildBarricades } from './barricades'
import { TrafficSim, type StaticObstacle } from './driving'
import { buildParkedVehicles } from './parked'
import {
  buildRoadNetwork,
  createBarricadedZones,
  createFootprintIndex,
  type LayoutRoad,
  type Zone,
} from './roadNetwork'
import {
  createPillionGeometry,
  createRiderGeometry,
  createVehicleModels,
  createWheelGeometry,
  type VehicleKindId,
  type VehicleModel,
} from './vehicleModels'

/* ------------------------------------------------------------------ *
 * LOD
 * ------------------------------------------------------------------ */

/** Past this the vehicle is not drawn at all, metres from the camera. */
const RENDER_DISTANCE = 320
/** Wheels are a third of the triangles; they stop earning their keep here. */
const WHEEL_DISTANCE = 95
/** Riders and pillions. */
const RIDER_DISTANCE = 140
/** Lamps: still readable as points of light well into the distance. */
const LAMP_DISTANCE = 220
/** Headlight beams, the most expensive thing per pixel. */
const BEAM_DISTANCE = 80
/** Lights come on from this night factor upward. */
const LIGHTS_ON = 0.12

/* ------------------------------------------------------------------ *
 * Layout loading
 * ------------------------------------------------------------------ */

type Landmark = { key: string; name: string; x: number; z: number; outline?: number[][] }
type Building = { points?: number[][]; outline?: number[][] }
type LayoutFile = { roads: LayoutRoad[]; landmarks: Landmark[]; buildings?: Building[] }

/**
 * Fetched rather than imported so the megabyte of OSM geometry stays out of the
 * JavaScript bundle — it matters on a phone, and the browser caches it. The
 * promise is module-level, so remounting never refetches.
 */
let layoutPromise: Promise<LayoutFile> | null = null

function loadLayout(): Promise<LayoutFile> {
  if (!layoutPromise) {
    layoutPromise = fetch(layoutUrl).then((response) => response.json() as Promise<LayoutFile>)
  }
  return layoutPromise
}

function useLayout(): LayoutFile | null {
  const [layout, setLayout] = useState<LayoutFile | null>(null)
  useEffect(() => {
    let alive = true
    void loadLayout().then((data) => {
      if (alive) setLayout(data)
    })
    return () => {
      alive = false
    }
  }, [])
  return layout
}

/* ------------------------------------------------------------------ *
 * Public API
 * ------------------------------------------------------------------ */

/**
 * One moving vehicle, as handed to `onVehicleStates`.
 *
 * NOTE FOR THE AUDIO OWNER: the array and the objects inside it are REUSED
 * between frames to keep the render loop allocation-free. Read what you need
 * during the callback, or copy it — do not hold on to the objects. `speed` is
 * in metres per second and `heading` is the yaw in radians, with
 * forward = (sin heading, cos heading), so a Doppler shift can be computed from
 * the listener's position without any extra bookkeeping here.
 */
export type VehicleState = {
  id: number
  kind: VehicleKindId
  x: number
  /** Always 0: the road surface. Present so callers can use it as a 3-vector. */
  y: number
  z: number
  speed: number
  heading: number
}

export type TrafficProps = {
  /** 0 = daylight, 1 = full night. Drives every lamp. Never read the clock. */
  night: number
  /**
   * 0..1, how far into the evening it is. The approach roads fill with parked
   * vehicles as this rises; it does not affect moving traffic.
   */
  phase: number
  /**
   * Centre of the simulated area, world (x, z). Changing it rebuilds the lane
   * graph, so move it rarely — once per scene, not per frame.
   */
  center?: [number, number]
  /** Radius of the simulated area, metres. */
  radius?: number
  /** Deterministic seed. */
  seed?: number
  /** Cap on moving vehicles. */
  maxMoving?: number
  /** Cap on parked vehicles. */
  maxParked?: number
  /** Per-frame hook for the audio system. See `VehicleState`. */
  onVehicleStates?: (states: readonly VehicleState[]) => void
}

export default function Traffic({
  night,
  phase,
  center = [0, 0],
  radius = 420,
  seed = 20270101,
  maxMoving = 110,
  maxParked = 320,
  onVehicleStates,
}: TrafficProps) {
  const layout = useLayout()
  if (!layout) return null
  return (
    <TrafficWorld
      layout={layout}
      night={night}
      phase={phase}
      centerX={center[0]}
      centerZ={center[1]}
      radius={radius}
      seed={seed}
      maxMoving={maxMoving}
      maxParked={maxParked}
      onVehicleStates={onVehicleStates}
    />
  )
}

/* ------------------------------------------------------------------ *
 * Instanced renderer
 * ------------------------------------------------------------------ */

type TypeSlot = {
  trim: InstancedMesh
  paint: InstancedMesh | null
  palette: Color[]
  used: number
}

type Renderer = {
  slots: TypeSlot[]
  shared: InstancedMesh[]
  wheels: InstancedMesh
  riders: InstancedMesh
  pillions: InstancedMesh
  headlights: InstancedMesh
  taillights: InstancedMesh
  indicators: InstancedMesh
  beams: InstancedMesh
  materials: Material[]
  geometries: BufferGeometry[]
  headColor: Color
  tailColor: Color
  indicatorColor: Color
  beamMaterial: MeshBasicMaterial
}

type EmitOptions = {
  modelIndex: number
  x: number
  z: number
  yaw: number
  steer: number
  spin: number
  colorIndex: number
  withRider: boolean
  withPillion: boolean
  lampsOn: boolean
  braking: boolean
  /** -1 right, 0 none, 1 left. */
  indicator: number
  /** Whether the indicator lamp is currently lit in its blink cycle. */
  blinkLit: boolean
  /** Lean into the corner, radians; two-wheelers only. */
  roll: number
  distance: number
}

/** Allocates one instanced mesh per type plus the shared ones. */
function createRenderer(
  models: readonly VehicleModel[],
  movingByModel: readonly number[],
  parkedByModel: readonly number[],
  movingTotals: { wheels: number; riders: number; pillions: number; head: number; tail: number; indicators: number },
  staticTotals: { wheels: number; riders: number },
): Renderer {
  const geometries: BufferGeometry[] = []
  const materials: Material[] = []

  const bodyMaterial = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.55,
    metalness: 0.08,
    flatShading: true,
  })
  const paintMaterial = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.42,
    metalness: 0.2,
    flatShading: true,
  })
  materials.push(bodyMaterial, paintMaterial)

  const slots: TypeSlot[] = models.map((model, index) => {
    const capacity = Math.max(1, movingByModel[index] + parkedByModel[index])
    const trim = new InstancedMesh(model.trim, bodyMaterial, capacity)
    trim.instanceMatrix.setUsage(DynamicDrawUsage)
    // Instances are spread across the whole peninsula, so one bounding sphere
    // would never cull usefully — the per-frame LOD compaction does that job.
    trim.frustumCulled = false
    let paint: InstancedMesh | null = null
    if (model.paint) {
      paint = new InstancedMesh(model.paint, paintMaterial, capacity)
      paint.instanceMatrix.setUsage(DynamicDrawUsage)
      paint.frustumCulled = false
      // Allocate instanceColor up front; every paint instance writes one.
      paint.setColorAt(0, new Color(1, 1, 1))
      if (paint.instanceColor) paint.instanceColor.setUsage(DynamicDrawUsage)
    }
    return {
      trim,
      paint,
      palette: model.palette.map((hex) => new Color(hex)),
      used: 0,
    }
  })

  const makeShared = (
    geometry: BufferGeometry,
    material: Material,
    capacity: number,
  ): InstancedMesh => {
    const mesh = new InstancedMesh(geometry, material, Math.max(1, capacity))
    mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    mesh.frustumCulled = false
    return mesh
  }

  const wheelGeo = createWheelGeometry()
  const riderGeo = createRiderGeometry()
  const pillionGeo = createPillionGeometry()
  const lampGeo = new SphereGeometry(1, 6, 4)
  // Beam: a cone with its apex at the origin pointing down +z.
  const beamGeo = new CylinderGeometry(1, 0.06, 1, 8, 1, true)
  beamGeo.rotateX(Math.PI / 2)
  beamGeo.translate(0, 0, 0.5)
  geometries.push(wheelGeo, riderGeo, pillionGeo, lampGeo, beamGeo)

  const headMaterial = new MeshBasicMaterial({ color: new Color('#fff1cf'), toneMapped: false })
  const tailMaterial = new MeshBasicMaterial({ color: new Color('#ff2a1c'), toneMapped: false })
  const indicatorMaterial = new MeshBasicMaterial({ color: new Color('#ffa21a'), toneMapped: false })
  const beamMaterial = new MeshBasicMaterial({
    color: new Color('#ffe3b0'),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  })
  materials.push(headMaterial, tailMaterial, indicatorMaterial, beamMaterial)

  // NOTE ON SHADOWS: nothing here casts or receives them. Turning castShadow on
  // would add one draw call per mesh to the shadow pass — 14 more on top of 24,
  // for shadows that barely register in a night scene whose shadow camera only
  // covers +/-130 m. The 30 fps mobile budget is worth more.
  const wheels = makeShared(wheelGeo, bodyMaterial, movingTotals.wheels + staticTotals.wheels)
  const riders = makeShared(riderGeo, bodyMaterial, movingTotals.riders + staticTotals.riders)
  const pillions = makeShared(pillionGeo, bodyMaterial, movingTotals.pillions)
  const headlights = makeShared(lampGeo, headMaterial, movingTotals.head)
  const taillights = makeShared(lampGeo, tailMaterial, movingTotals.tail)
  const indicators = makeShared(lampGeo, indicatorMaterial, movingTotals.indicators)
  const beams = makeShared(beamGeo, beamMaterial, movingTotals.head)

  return {
    slots,
    shared: [wheels, riders, pillions, headlights, taillights, indicators, beams],
    wheels,
    riders,
    pillions,
    headlights,
    taillights,
    indicators,
    beams,
    materials,
    geometries,
    headColor: new Color('#fff1cf'),
    tailColor: new Color('#ff2a1c'),
    indicatorColor: new Color('#ffa21a'),
    beamMaterial,
  }
}

/* ------------------------------------------------------------------ *
 * World
 * ------------------------------------------------------------------ */

type WorldProps = {
  layout: LayoutFile
  night: number
  phase: number
  centerX: number
  centerZ: number
  radius: number
  seed: number
  maxMoving: number
  maxParked: number
  onVehicleStates?: (states: readonly VehicleState[]) => void
}

function TrafficWorld({
  layout,
  night,
  phase,
  centerX,
  centerZ,
  radius,
  seed,
  maxMoving,
  maxParked,
  onVehicleStates,
}: WorldProps) {
  const models = useMemo(() => createVehicleModels(), [])

  // The merged body geometries are built once and owned here.
  useEffect(
    () => () => {
      for (const model of models) {
        model.trim.dispose()
        model.paint?.dispose()
      }
    },
    [models],
  )

  const zones: Zone[] = useMemo(
    () => createBarricadedZones(layout.landmarks),
    [layout],
  )

  const network = useMemo(
    () =>
      buildRoadNetwork(layout.roads, {
        zones,
        center: [centerX, centerZ],
        radius,
      }),
    [layout, zones, centerX, centerZ, radius],
  )

  /**
   * Building footprints, so no parked vehicle is left standing in a wall. Only
   * the ones near the simulated area are indexed.
   */
  const blocked = useMemo(() => {
    const reach = radius + 60
    const footprints: number[][][] = []
    for (const building of layout.buildings ?? []) {
      const points = building.points ?? building.outline
      if (!points || points.length < 3) continue
      if (
        points.every(
          (point) =>
            Math.abs(point[0] - centerX) > reach || Math.abs(point[1] - centerZ) > reach,
        )
      ) {
        continue
      }
      footprints.push(points)
    }
    return createFootprintIndex(footprints)
  }, [layout, centerX, centerZ, radius])

  /** Parked, sorted by arrival time so `phase` is a simple prefix. */
  const parked = useMemo(() => {
    const list = buildParkedVehicles({ network, models, seed: seed + 7, max: maxParked, blocked })
    list.sort((a, b) => a.appearAt - b.appearAt)
    return list
  }, [network, models, seed, maxParked, blocked])

  const barricades = useMemo(
    () => buildBarricades(layout.roads, zones, seed + 13),
    [layout, zones, seed],
  )

  const sim = useMemo(
    () =>
      new TrafficSim({
        network,
        models,
        seed,
        count: maxMoving,
        crowdCenter: [centerX, centerZ],
      }),
    [network, models, seed, maxMoving, centerX, centerZ],
  )

  const renderer = useMemo(() => {
    // Exact capacities: a slot per instance that will ever exist.
    const movingByModel = models.map(() => 0)
    const parkedByModel = models.map(() => 0)
    const movingTotals = { wheels: 0, riders: 0, pillions: 0, head: 0, tail: 0, indicators: 0 }
    const staticTotals = { wheels: 0, riders: 0 }

    for (const agent of sim.vehicles) {
      const model = models[agent.model]
      movingByModel[agent.model]++
      movingTotals.wheels += model.wheels.length
      if (model.rider) movingTotals.riders++
      if (agent.hasPillion && model.rider) movingTotals.pillions++
      movingTotals.head += model.headlights.length
      movingTotals.tail += model.taillights.length
      movingTotals.indicators += Math.max(model.indicatorsLeft.length, model.indicatorsRight.length)
    }
    for (const item of parked) {
      const model = models[item.model]
      parkedByModel[item.model]++
      staticTotals.wheels += model.wheels.length
    }

    return createRenderer(models, movingByModel, parkedByModel, movingTotals, staticTotals)
  }, [models, sim, parked])

  useEffect(
    () => () => {
      for (const material of renderer.materials) material.dispose()
      for (const geometry of renderer.geometries) geometry.dispose()
      for (const slot of renderer.slots) {
        slot.trim.dispose()
        slot.paint?.dispose()
      }
      for (const mesh of renderer.shared) mesh.dispose()
    },
    [renderer],
  )

  /* --- static obstacles: rebuilt only when the parked set really changes --- */
  const arrivedRef = useRef(-1)
  const obstaclesRef = useRef<StaticObstacle[]>([])

  /* --- reusable scratch, so the frame loop allocates nothing --- */
  const scratch = useMemo(
    () => ({
      dummy: new Object3D(),
      body: new Matrix4(),
      local: new Matrix4(),
      world: new Matrix4(),
      position: new Vector3(),
      quaternion: new Quaternion(),
      euler: new Euler(),
      scale: new Vector3(),
      color: new Color(),
      cameraPosition: new Vector3(),
    }),
    [],
  )

  /** Reused between frames — documented on `VehicleState`. */
  const states = useMemo<VehicleState[]>(
    () =>
      sim.vehicles.map((agent) => ({
        id: agent.id,
        kind: models[agent.model].id,
        x: 0,
        y: 0,
        z: 0,
        speed: 0,
        heading: 0,
      })),
    [sim, models],
  )

  useFrame((state, delta) => {
    sim.update(delta)

    const camera = state.camera
    scratch.cameraPosition.setFromMatrixPosition(camera.matrixWorld)
    const camX = scratch.cameraPosition.x
    const camZ = scratch.cameraPosition.z
    const lampsLit = night > LIGHTS_ON
    const time = state.clock.elapsedTime

    /* --- how much of the parked fleet has arrived --- */
    let arrived = 0
    while (arrived < parked.length && parked[arrived].appearAt <= phase) arrived++
    // Rebuilding the obstacle grid is O(n); only do it when it would matter.
    if (arrivedRef.current < 0 || Math.abs(arrived - arrivedRef.current) >= 6) {
      arrivedRef.current = arrived
      const obstacles: StaticObstacle[] = []
      for (let i = 0; i < arrived; i++) {
        const item = parked[i]
        obstacles.push({
          x: item.x,
          z: item.z,
          yaw: item.yaw,
          halfLength: item.halfLength,
          halfWidth: item.halfWidth,
        })
      }
      obstaclesRef.current = obstacles
      sim.setStaticObstacles(obstacles)
    }

    /* --- reset the instance counters --- */
    for (const slot of renderer.slots) slot.used = 0
    let wheelCount = 0
    let riderCount = 0
    let pillionCount = 0
    let headCount = 0
    let tailCount = 0
    let indicatorCount = 0
    let beamCount = 0

    const { dummy, body, local, world, position, quaternion, euler, scale, color } = scratch

    const emit = (options: EmitOptions): void => {
      const model = models[options.modelIndex]
      const slot = renderer.slots[options.modelIndex]

      // Body: yaw about Y, then roll about the already-turned local Z, which is
      // how a two-wheeler leans into a corner.
      dummy.position.set(options.x, 0, options.z)
      dummy.rotation.set(0, options.yaw, options.roll, 'YZX')
      dummy.scale.set(1, 1, 1)
      dummy.updateMatrix()
      body.copy(dummy.matrix)

      const index = slot.used++
      slot.trim.setMatrixAt(index, body)
      if (slot.paint) {
        slot.paint.setMatrixAt(index, body)
        const palette = slot.palette
        color.copy(palette.length > 0 && options.colorIndex >= 0 ? palette[options.colorIndex] : WHITE)
        slot.paint.setColorAt(index, color)
      }

      /* --- wheels --- */
      if (options.distance < WHEEL_DISTANCE) {
        for (const spec of model.wheels) {
          position.set(spec.x, spec.y, spec.z)
          // Steer about Y, spin about X — the order a real hub works in.
          euler.set(options.spin, spec.steer ? options.steer : 0, 0, 'YXZ')
          quaternion.setFromEuler(euler)
          scale.set(spec.width, spec.radius, spec.radius)
          local.compose(position, quaternion, scale)
          world.multiplyMatrices(body, local)
          renderer.wheels.setMatrixAt(wheelCount++, world)
        }
      }

      /* --- rider and pillion --- */
      if (model.rider && options.distance < RIDER_DISTANCE) {
        if (options.withRider) {
          position.set(model.rider.x, model.rider.y, model.rider.z)
          euler.set(model.rider.lean, 0, 0, 'XYZ')
          quaternion.setFromEuler(euler)
          scale.set(1, 1, 1)
          local.compose(position, quaternion, scale)
          world.multiplyMatrices(body, local)
          renderer.riders.setMatrixAt(riderCount++, world)
        }
        if (options.withPillion) {
          position.set(model.rider.x, model.rider.y + 0.04, model.rider.z - 0.5)
          euler.set(-0.05, 0, 0, 'XYZ')
          quaternion.setFromEuler(euler)
          scale.set(1, 1, 1)
          local.compose(position, quaternion, scale)
          world.multiplyMatrices(body, local)
          renderer.pillions.setMatrixAt(pillionCount++, world)
        }
      }

      /* --- lamps --- */
      if (options.lampsOn && options.distance < LAMP_DISTANCE) {
        quaternion.identity()
        for (const lamp of model.headlights) {
          position.set(lamp.x, lamp.y, lamp.z)
          scale.setScalar(lamp.size)
          local.compose(position, quaternion, scale)
          world.multiplyMatrices(body, local)
          renderer.headlights.setMatrixAt(headCount++, world)
        }
        for (const lamp of model.taillights) {
          position.set(lamp.x, lamp.y, lamp.z)
          // Brake lights: the same lamp, bigger, which reads correctly at range.
          scale.setScalar(lamp.size * (options.braking ? 1.55 : 1))
          local.compose(position, quaternion, scale)
          world.multiplyMatrices(body, local)
          renderer.taillights.setMatrixAt(tailCount++, world)
        }
        if (options.indicator !== 0 && options.blinkLit) {
          const lamps = options.indicator > 0 ? model.indicatorsLeft : model.indicatorsRight
          for (const lamp of lamps) {
            position.set(lamp.x, lamp.y, lamp.z)
            scale.setScalar(lamp.size * 1.3)
            local.compose(position, quaternion, scale)
            world.multiplyMatrices(body, local)
            renderer.indicators.setMatrixAt(indicatorCount++, world)
          }
        }
        if (options.distance < BEAM_DISTANCE && model.headlights.length > 0) {
          // One beam per vehicle, from between the headlamps.
          let sumX = 0
          let sumY = 0
          let sumZ = 0
          for (const lamp of model.headlights) {
            sumX += lamp.x
            sumY += lamp.y
            sumZ += lamp.z
          }
          const count = model.headlights.length
          position.set(sumX / count, sumY / count, sumZ / count)
          euler.set(0.06, 0, 0, 'XYZ')
          quaternion.setFromEuler(euler)
          scale.set(1.7, 1.2, 15)
          local.compose(position, quaternion, scale)
          world.multiplyMatrices(body, local)
          renderer.beams.setMatrixAt(beamCount++, world)
        }
      }
    }

    /* --- moving traffic --- */
    for (let i = 0; i < sim.vehicles.length; i++) {
      const agent = sim.vehicles[i]
      const model = models[agent.model]
      const distance = Math.hypot(agent.x - camX, agent.z - camZ)

      const entry = states[i]
      entry.x = agent.x
      entry.z = agent.z
      entry.speed = agent.speed
      entry.heading = agent.yaw

      if (distance > RENDER_DISTANCE) continue

      // Two-wheelers lean into the corner: tan(lean) = v^2 / (R g), and
      // R = wheelbase / tan(steer) for a bicycle model.
      let roll = 0
      if (model.klass === 'two-wheeler') {
        const lateral = (agent.speed * agent.speed * Math.tan(agent.steer)) / model.wheelbase
        // Positive steer is left, and leaning left means rolling about -z.
        roll = -Math.atan2(lateral, GRAVITY)
        roll = Math.max(-0.55, Math.min(0.55, roll))
      }

      emit({
        modelIndex: agent.model,
        x: agent.x,
        z: agent.z,
        yaw: agent.yaw,
        steer: agent.steer,
        spin: agent.wheelSpin,
        colorIndex: agent.colorIndex,
        withRider: true,
        withPillion: agent.hasPillion,
        lampsOn: lampsLit,
        braking: agent.speed < 1.1 || agent.dwell > 0,
        indicator: agent.indicator,
        // Real indicators run at about 1.5 Hz and never in step with each other.
        blinkLit: Math.sin(time * 9.4 + agent.blinkOffset) > 0,
        roll,
        distance,
      })
    }

    /* --- parked traffic --- */
    for (let i = 0; i < arrived; i++) {
      const item = parked[i]
      const distance = Math.hypot(item.x - camX, item.z - camZ)
      if (distance > RENDER_DISTANCE) continue
      emit({
        modelIndex: item.model,
        x: item.x,
        z: item.z,
        yaw: item.yaw,
        steer: 0,
        spin: 0,
        colorIndex: item.colorIndex,
        // A parked bike stands empty; its rider is off in the crowd.
        withRider: false,
        withPillion: false,
        lampsOn: false,
        braking: false,
        indicator: 0,
        blinkLit: false,
        roll: 0,
        distance,
      })
    }

    /* --- publish the counts and upload only what was written --- */
    for (const slot of renderer.slots) {
      commit(slot.trim, slot.used)
      if (slot.paint) {
        commit(slot.paint, slot.used)
        if (slot.paint.instanceColor) {
          slot.paint.instanceColor.clearUpdateRanges()
          slot.paint.instanceColor.addUpdateRange(0, slot.used * 3)
          slot.paint.instanceColor.needsUpdate = true
        }
      }
    }
    commit(renderer.wheels, wheelCount)
    commit(renderer.riders, riderCount)
    commit(renderer.pillions, pillionCount)
    commit(renderer.headlights, headCount)
    commit(renderer.taillights, tailCount)
    commit(renderer.indicators, indicatorCount)
    commit(renderer.beams, beamCount)

    /* --- night dressing --- */
    const lampBrightness = Math.min(1, night * 1.25)
    ;(renderer.headlights.material as MeshBasicMaterial).color
      .copy(renderer.headColor)
      .multiplyScalar(0.35 + 0.65 * lampBrightness)
    ;(renderer.taillights.material as MeshBasicMaterial).color
      .copy(renderer.tailColor)
      .multiplyScalar(0.4 + 0.6 * lampBrightness)
    ;(renderer.indicators.material as MeshBasicMaterial).color
      .copy(renderer.indicatorColor)
      .multiplyScalar(0.5 + 0.5 * lampBrightness)
    renderer.beamMaterial.opacity = 0.09 * lampBrightness

    onVehicleStates?.(states)
  })

  return (
    <group>
      {renderer.slots.map((slot, index) => (
        <group key={models[index].id}>
          <primitive object={slot.trim} />
          {slot.paint ? <primitive object={slot.paint} /> : null}
        </group>
      ))}
      {renderer.shared.map((mesh, index) => (
        <primitive key={index} object={mesh} />
      ))}
      <Barricades items={barricades} night={night} />
    </group>
  )
}

const WHITE = new Color(1, 1, 1)

/** Set the live instance count and upload only the slice that was written. */
function commit(mesh: InstancedMesh, used: number): void {
  mesh.count = used
  mesh.instanceMatrix.clearUpdateRanges()
  mesh.instanceMatrix.addUpdateRange(0, used * 16)
  mesh.instanceMatrix.needsUpdate = true
}
