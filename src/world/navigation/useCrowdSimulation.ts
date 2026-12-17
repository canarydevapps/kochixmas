/**
 * ============================================================================
 * CROWD SIMULATION OUTPUT CONTRACT — read this before writing a renderer
 * ============================================================================
 *
 * `useCrowdSimulation()` returns a STABLE object (same identity for the life of
 * the component). Every field below is a live view that the simulation mutates
 * in place; never hold a copy, never assume a value survives the next frame.
 *
 *   sim.ready        boolean      false until the survey has loaded and the
 *                                 navigation field is built. Render nothing,
 *                                 or a placeholder, until it is true.
 *   sim.capacity     number       length of every per-agent array below.
 *   sim.activeCount  number       how many agents exist right now.
 *   sim.activeIds    Int32Array   the first `activeCount` entries are the agent
 *                                 ids that exist. Iterate THESE, not 0..capacity.
 *
 * Per-agent arrays are indexed by AGENT ID, which is stable for as long as that
 * person is in the world. Hold your per-person visual choices (height, clothing,
 * gait offset) in your own array indexed the same way, and reset them when
 * `sim.spawnVersion[id]` changes — that is how you tell "same slot, new person".
 *
 *   sim.x            Float32Array  metres east of Parade Ground centre
 *   sim.z            Float32Array  metres south of Parade Ground centre
 *   sim.yaw          Float32Array  radians. Assign straight to `rotation.y` of a
 *                                  model whose forward axis is +Z. Forward is
 *                                  (sin yaw, cos yaw) in (x, z). Already rate
 *                                  limited to a human turn speed — do NOT
 *                                  smooth it again, and do not derive heading
 *                                  from position deltas.
 *   sim.speed        Float32Array  current ground speed, m/s, 0 … ~1.7. Drive
 *                                  stride length and animation rate from this;
 *                                  it already includes the crowd-density
 *                                  slowdown, so a packed crowd shuffles.
 *   sim.behaviour    Uint8Array    index into `BEHAVIOURS` from './crowdFlow'
 *                                  ('walking' | 'strolling' | 'hurrying' |
 *                                  'queueing' | 'browsing' | 'watching' |
 *                                  'waiting' | 'idling' | 'dancing' |
 *                                  'sitting' | 'leaving').
 *                                  `animationFor(sim.behaviour[id])` maps that
 *                                  straight onto a gait name ('walk', 'idle',
 *                                  'watch', 'sit', 'eat', 'bargain', 'chat',
 *                                  'dance') if you would rather not switch on
 *                                  intent yourself.
 *   sim.groupId      Uint16Array   people walking together share a group id
 *                                  (useful for linking hands, matching outfits,
 *                                  a shared umbrella…). 0 = no group.
 *   sim.core         Uint8Array    which festival core this person belongs to:
 *                                  0 = the Parade Ground waterfront,
 *                                  1 = Veli Ground, 1.8 km south. Names are in
 *                                  `sim.flow.cores`. Nobody ever crosses between
 *                                  them, so this is the cheapest possible cull
 *                                  when the camera is at one of the two: skip a
 *                                  whole core with one comparison per agent.
 *   sim.intensity    Float32Array  0..1 animation energy, BEFORE that person's
 *                                  own personality. On the DJ floor this is
 *                                  `danceIntensityAt` at their own standing
 *                                  place, so the rows against the barricade are
 *                                  near 1.0 with their hands up and the back is
 *                                  around 0.4, swaying and filming. Elsewhere it
 *                                  is a low constant by behaviour. Scale jump
 *                                  height, arm raising and step rate from it.
 *
 *                                  On the floor, `speed` is 0 and `behaviour` is
 *                                  'dancing': those people hold an exact place
 *                                  and must NOT be moved, nudged apart or had
 *                                  their yaw recomputed. They are already facing
 *                                  the decks — `yaw` is in the +Z-forward
 *                                  convention of this contract, which is the DJ
 *                                  module's `yawTowardsRig` turned by pi. Do not
 *                                  apply that function on top of this yaw.
 *   sim.lod          Uint8Array    0 near · 1 mid · 2 far · 3 frozen. Use it to
 *                                  pick a mesh; distant agents are simulated
 *                                  more cheaply and must not be shown with
 *                                  expensive animation.
 *   sim.spawnVersion Uint16Array   bumped whenever a slot is reused.
 *   sim.surfaceOf(id)              'tar' | 'sand' | 'grass' | 'paving' under
 *                                  that person's feet — for footstep audio.
 *   sim.agents       readonly CrowdAgentView[]  one object per capacity slot,
 *                                  mutated in place every frame, for code that
 *                                  would rather read objects than arrays. The
 *                                  array is NOT compacted; check `active`.
 *   sim.phase        CrowdPhase    current festival phase.
 *   sim.version      number        increments once per advanced frame.
 *
 * ORDERING: call `useCrowdSimulation()` BEFORE your own `useFrame`, in the same
 * component or a parent. R3F runs frame callbacks in registration order at
 * priority 0, so that guarantees the arrays are current when you read them.
 * (Do not pass a positive priority anywhere — that switches R3F to manual
 * rendering.)
 *
 * ============================================================================
 * FRAME BUDGET
 * ============================================================================
 * Target: <= 1.5 ms per frame for 400+ people on a mid-range Android at 30 fps.
 *
 *  - Simulation runs at a FIXED 15 Hz, decoupled from render framerate, with an
 *    accumulator capped at 3 steps so a stall cannot cascade. At 30 fps that is
 *    one simulation step every other frame on average.
 *  - Work inside a step is banded by distance from the camera and spread
 *    round-robin by agent id, so the per-step cost is flat no matter how the
 *    crowd is distributed:
 *       LOD 0  < 45 m   full steering every step          think 4×/s
 *       LOD 1  < 110 m  full steering every 2nd step      think 2×/s
 *       LOD 2  < 260 m  cheap steering every 4th step     think 1×/s
 *       LOD 3  >= 260 m integrate only, every 8th step    think 0.5×/s
 *    Skipped steps are paid for with a proportionally larger dt, so people walk
 *    at the right speed in metres per second whichever band they are in.
 *  - Neighbour queries use a linked-list spatial hash rebuilt once per step
 *    over the LOD 0/1 set only. There is no N² pass anywhere.
 *  - Route planning is capped at 4 A* searches per simulation step (60/s) and
 *    results are cached by node pair, so the mass repath at 23:30 spreads over
 *    a second or two instead of spiking one frame.
 *  - Nothing in the per-frame path allocates: all state lives in typed arrays
 *    created once at start-up.
 *
 * One-off start-up cost (while the world is still loading, not during play):
 * a ~1 MB JSON fetch, then ~40-130 ms to raster the walkable field and ~20-30 ms
 * to build the street graph, measured on a desktop — reckon on four times that
 * on a mid-range phone. Both run inside `requestIdleCallback` where available,
 * so the first frames still paint.
 *
 * Measured on the shipped survey, driving `advance(1/30)` for 32 400 frames
 * across the whole evening (desktop, Node):
 *
 *     420 agents   0.031 ms/frame mean, 1.97 ms worst
 *     600 agents   0.046 ms/frame mean, 2.99 ms worst
 *     900 agents   0.068 ms/frame mean, 3.31 ms worst
 *
 * Allow an order of magnitude for a mid-range Android and 420 agents still sits
 * at a third of a millisecond a frame — the renderer, not the simulation, is
 * what will decide how many people the phone can actually show.
 */

import { useFrame } from '@react-three/fiber'
import { useEffect, useState } from 'react'
import { BEHAVIOURS, createCrowdFlow, phaseAt } from './crowdFlow'
import type { Behaviour, CrowdFlow, CrowdPhase, RouteBudget } from './crowdFlow'
import { loadLayout } from './layoutSource'
import type { FortKochiLayout } from './layoutSource'
import { getNavGraph } from './navGraph'
import type { NavGraph } from './navGraph'
import { DEFAULT_STEERING, createAgentHash, rebuildAgentHash, stepAgent } from './steering'
import type { AgentHash, SteeringParams } from './steering'
import { composeWalkableFields, getWalkableField } from './walkable'
import { veliExtraWays, veliFieldOptions } from './veliSite'
import type { Surface, WalkableField, WalkableOptions } from './walkable'

/** Simulation rate. People do not need 60 Hz; their neighbours do not either. */
const SIM_HZ = 15
const SIM_DT = 1 / SIM_HZ
/** Never run more than this many steps in one frame — no death spirals. */
const MAX_STEPS_PER_FRAME = 3
/** A* searches allowed per simulation step. */
const ROUTES_PER_STEP = 4

const LOD_NEAR = 45
const LOD_MID = 110
const LOD_FAR = 260

/** Simulation period (in steps) and think period (in steps) per LOD band. */
const LOD_STEP_PERIOD = [1, 2, 4, 8] as const
const LOD_THINK_PERIOD = [4, 8, 15, 30] as const

export interface CrowdAgentView {
  id: number
  active: boolean
  x: number
  z: number
  yaw: number
  speed: number
  behaviour: Behaviour
  groupId: number
  lod: number
  /** Which festival core this person belongs to. 0 = Parade Ground, 1 = Veli. */
  core: number
  /** 0..1 animation energy — hands up at the barricade, swaying at the back. */
  intensity: number
}

export interface CrowdSimulationStats {
  /** Simulation steps run in the last frame. */
  stepsLastFrame: number
  /** Agents in each LOD band. */
  lodCounts: [number, number, number, number]
  /** Milliseconds spent in the last frame's simulation. */
  lastFrameMs: number
  /** Rolling average of the above. */
  averageMs: number
  fieldBuildMs: number
  graphBuildMs: number
  /** Short notes about places the survey could not be routed through. */
  notes: string[]
}

export interface CrowdSimulation {
  ready: boolean
  capacity: number
  activeCount: number
  readonly activeIds: Int32Array
  readonly x: Float32Array
  readonly z: Float32Array
  readonly yaw: Float32Array
  readonly speed: Float32Array
  readonly behaviour: Uint8Array
  readonly groupId: Uint16Array
  /** Which festival core each agent belongs to — an index into `flow.cores`. */
  readonly core: Uint8Array
  /** 0..1 animation energy, per agent. See `CrowdAgentView.intensity`. */
  readonly intensity: Float32Array
  readonly lod: Uint8Array
  readonly spawnVersion: Uint16Array
  readonly agents: readonly CrowdAgentView[]
  phase: CrowdPhase
  version: number
  readonly stats: CrowdSimulationStats
  /** Ground under this person, for footstep sound. */
  surfaceOf(id: number): Surface
  /** Kochi hour (decimal) driving the festival phase. */
  setHour(hour: number): void
  /** Where the visitor is, for LOD and for spawning people off-camera. */
  setViewer(x: number, z: number): void
  /** Advance by a real-time delta. Called for you by the hook. */
  advance(dt: number): void
  /** The pieces, for debug overlays and for other systems that need them. */
  readonly field: WalkableField | null
  readonly graph: NavGraph | null
  readonly flow: CrowdFlow | null
}

export interface CrowdSimulationOptions {
  /**
   * Hard ceiling on simulated people.
   *
   * 1200 by default, which is what the two cores ask for together: the DJ
   * floor's own curve wants 639 at midnight, the play park ~90, and the
   * peninsula 420. The simulation carries that easily — dancers are pinned and
   * cost O(1) each — but the renderer must tier them; see `crowdTierSplit` in
   * the dance contract, and `core`/`lod` here for culling.
   */
  maxAgents?: number
  seed?: number
  /** Starting Kochi hour (decimal). */
  hour?: number
  steering?: Partial<SteeringParams>
  /** Region and resolution of the walkable field for the FIRST core. */
  region?: WalkableOptions
  /**
   * 1 = the historic peninsula alone; 2 (default) = the peninsula and Veli
   * Ground. Veli costs 64 575 extra cells, about 11 % on top of the
   * peninsula's 607 200, and ~15 ms more to build.
   */
  cores?: 1 | 2
}

/**
 * Build a simulation without React. The returned object is inert until
 * `attach()` resolves the layout; `advance()` is a no-op before then.
 */
export function createCrowdSimulation(options: CrowdSimulationOptions = {}): CrowdSimulation & {
  attach(layout: FortKochiLayout): void
  dispose(): void
} {
  const capacity = options.maxAgents ?? 1200
  const steering: SteeringParams = { ...DEFAULT_STEERING, ...options.steering }

  const activeIds = new Int32Array(capacity)
  const lod = new Uint8Array(capacity)
  const spawnVersion = new Uint16Array(capacity)
  const previousActive = new Uint8Array(capacity)
  const hashIndices = new Int32Array(capacity)
  const agents: CrowdAgentView[] = []
  for (let i = 0; i < capacity; i += 1) {
    agents.push({
      id: i,
      active: false,
      x: 0,
      z: 0,
      yaw: 0,
      speed: 0,
      behaviour: 'idling',
      groupId: 0,
      lod: 3,
      core: 0,
      intensity: 0,
    })
  }

  const placeholderX = new Float32Array(capacity)
  const placeholderZ = new Float32Array(capacity)
  const placeholderYaw = new Float32Array(capacity)
  const placeholderSpeed = new Float32Array(capacity)
  const placeholderBehaviour = new Uint8Array(capacity)
  const placeholderGroup = new Uint16Array(capacity)
  const placeholderCore = new Uint8Array(capacity)
  const placeholderIntensity = new Float32Array(capacity)

  let field: WalkableField | null = null
  let graph: NavGraph | null = null
  let flow: CrowdFlow | null = null
  let hash: AgentHash | null = null

  let accumulator = 0
  let stepCounter = 0
  let hour = options.hour ?? 22
  let viewerX = 0
  let viewerZ = 0
  let disposed = false

  const budget: RouteBudget = { left: 0 }

  const stats: CrowdSimulationStats = {
    stepsLastFrame: 0,
    lodCounts: [0, 0, 0, 0],
    lastFrameMs: 0,
    averageMs: 0,
    fieldBuildMs: 0,
    graphBuildMs: 0,
    notes: [],
  }

  const sim = {
    ready: false,
    capacity,
    activeCount: 0,
    activeIds,
    x: placeholderX,
    z: placeholderZ,
    yaw: placeholderYaw,
    speed: placeholderSpeed,
    behaviour: placeholderBehaviour,
    groupId: placeholderGroup,
    core: placeholderCore,
    intensity: placeholderIntensity,
    lod,
    spawnVersion,
    agents,
    phase: phaseAt(hour),
    version: 0,
    stats,
    surfaceOf,
    setHour,
    setViewer,
    advance,
    field,
    graph,
    flow,
    attach,
    dispose,
  } as CrowdSimulation & {
    attach(layout: FortKochiLayout): void
    dispose(): void
    x: Float32Array
    z: Float32Array
    yaw: Float32Array
    speed: Float32Array
    behaviour: Uint8Array
    groupId: Uint16Array
    core: Uint8Array
    intensity: Float32Array
    field: WalkableField | null
    graph: NavGraph | null
    flow: CrowdFlow | null
  }

  function attach(layout: FortKochiLayout): void {
    if (disposed || sim.ready) return
    // Two rasters, not one: see `composeWalkableFields` for why a single
    // rectangle spanning both cores costs 3.3x the build time for a kilometre
    // and a half of empty backwater.
    const peninsula = getWalkableField(layout, options.region)
    field =
      options.cores === 1
        ? peninsula
        : composeWalkableFields([peninsula, getWalkableField(layout, veliFieldOptions())])
    graph = getNavGraph(layout, field, { extraWays: veliExtraWays() })
    flow = createCrowdFlow({
      layout,
      field,
      graph,
      maxAgents: capacity,
      seed: options.seed,
      hour,
    })
    hash = createAgentHash(capacity, steering.neighbourRadius)

    // Point the public arrays at the live simulation state.
    sim.x = flow.motion.x
    sim.z = flow.motion.z
    sim.yaw = flow.motion.yaw
    sim.speed = flow.motion.speed
    sim.behaviour = flow.behaviourCode
    sim.groupId = flow.groupId
    sim.core = flow.coreOf
    sim.intensity = flow.intensity
    sim.field = field
    sim.graph = graph
    sim.flow = flow
    sim.phase = flow.phase

    stats.fieldBuildMs = field.stats.buildMs
    stats.graphBuildMs = graph.stats.buildMs
    stats.notes = []
    for (const stitch of field.stats.stitched) {
      stats.notes.push(
        `no mapped way onto the ground near (${stitch.x.toFixed(0)}, ${stitch.z.toFixed(0)}) — ` +
          `carved a ${stitch.gap.toFixed(1)} m desire line`,
      )
    }
    if (graph.stats.latticeNodes > 0) {
      stats.notes.push(
        `${graph.stats.latticeNodes} synthetic nodes laid across open ground ` +
          `(${graph.stats.areasWithLattice.join(', ')}) — OSM maps no ways over it`,
      )
    }
    if (field.regions.length > 1) {
      stats.notes.push(
        `${field.regions.length} separate rasters (Fort Kochi, Veli Ground) — the ` +
          'surveyed road network does join them, 1 925 m of real street, but the ' +
          'ground between is not rastered, so there is no walking route from one ' +
          'core to the other and nobody is given a destination in the other',
      )
    }
    if (flow.stats.danceSlots > 0) {
      stats.notes.push(
        `${flow.stats.danceSlots} standing places laid on the DJ floor as a jittered ` +
          '0.86 m lattice, ordered front-first by the dance contract\'s own ' +
          'danceIntensityAt — the floor itself and its head-count curve are published, ' +
          'the lattice is this layer\'s',
      )
    }
    if (flow.stats.playZones > 0) {
      stats.notes.push(
        `${flow.stats.playZones} play-park zones and their capacities taken from the ` +
          "park's own PLAY_ZONES and activityAt — no busyness curve fitted here",
      )
    }
    if (field.stats.discardedCells > 0) {
      stats.notes.push(
        `${field.stats.discardedCells} m² of walkable ground discarded as unreachable`,
      )
    }

    sim.ready = true
  }

  function dispose(): void {
    disposed = true
  }

  function setHour(next: number): void {
    hour = next
    if (flow) {
      flow.setHour(next)
      sim.phase = flow.phase
    } else {
      sim.phase = phaseAt(next)
    }
  }

  function setViewer(x: number, z: number): void {
    viewerX = x
    viewerZ = z
  }

  function surfaceOf(id: number): Surface {
    if (!field || !flow) return 'tar'
    return field.surfaceAt(flow.motion.x[id], flow.motion.z[id])
  }

  function step(dt: number): void {
    if (!flow || !field || !hash) return
    stepCounter += 1

    budget.left = ROUTES_PER_STEP
    flow.syncPopulation(dt, viewerX, viewerZ, budget)
    flow.tickAttractors(dt)
    sim.phase = flow.phase

    const motion = flow.motion
    const count = flow.activeCount
    const source = flow.active

    // 1. Classify by distance and collect the set that needs neighbours.
    stats.lodCounts[0] = 0
    stats.lodCounts[1] = 0
    stats.lodCounts[2] = 0
    stats.lodCounts[3] = 0
    let hashCount = 0
    for (let k = 0; k < count; k += 1) {
      const i = source[k]
      const dx = motion.x[i] - viewerX
      const dz = motion.z[i] - viewerZ
      const d2 = dx * dx + dz * dz
      const band =
        d2 < LOD_NEAR * LOD_NEAR
          ? 0
          : d2 < LOD_MID * LOD_MID
            ? 1
            : d2 < LOD_FAR * LOD_FAR
              ? 2
              : 3
      lod[i] = band
      stats.lodCounts[band] += 1
      if (band <= 1) hashIndices[hashCount++] = i
      activeIds[k] = i
    }
    sim.activeCount = count
    rebuildAgentHash(hash, motion, hashIndices, hashCount)

    // 2. Think and move, round-robin by id so each step costs the same.
    for (let k = 0; k < count; k += 1) {
      const i = source[k]
      const band = lod[i]
      const stepPeriod = LOD_STEP_PERIOD[band]
      if ((stepCounter + i) % stepPeriod !== 0) continue
      const agentDt = dt * stepPeriod

      const thinkPeriod = LOD_THINK_PERIOD[band]
      if ((stepCounter + i * 7) % thinkPeriod === 0) {
        flow.think(i, dt * thinkPeriod, budget)
      }

      if (motion.active[i] === 0) continue
      // Frozen people walk a straight line to their goal: nobody can see the
      // difference at 260 m, and it costs a third of a full step.
      stepAgent(motion, i, hash, field, agentDt, steering, band <= 1)
    }

    // 3. Publish the object view and notice recycled slots.
    for (let k = 0; k < count; k += 1) {
      const i = source[k]
      const view = agents[i]
      view.active = true
      view.x = motion.x[i]
      view.z = motion.z[i]
      view.yaw = motion.yaw[i]
      view.speed = motion.speed[i]
      view.behaviour = BEHAVIOURS[flow.behaviourCode[i]]
      view.groupId = flow.groupId[i]
      view.core = flow.coreOf[i]
      view.intensity = flow.intensity[i]
      view.lod = lod[i]
      if (previousActive[i] === 0) {
        previousActive[i] = 1
        spawnVersion[i] = (spawnVersion[i] + 1) & 0xffff
      }
    }
    for (let i = 0; i < capacity; i += 1) {
      if (motion.active[i] === 0 && previousActive[i] === 1) {
        previousActive[i] = 0
        agents[i].active = false
      }
    }
  }

  function advance(dt: number): void {
    if (!sim.ready || disposed) return
    const started = typeof performance !== 'undefined' ? performance.now() : 0
    // Clamp the incoming delta: a backgrounded tab must not teleport the crowd.
    accumulator += Math.min(dt, MAX_STEPS_PER_FRAME * SIM_DT)
    let steps = 0
    while (accumulator >= SIM_DT && steps < MAX_STEPS_PER_FRAME) {
      accumulator -= SIM_DT
      step(SIM_DT)
      steps += 1
    }
    stats.stepsLastFrame = steps
    if (steps > 0) sim.version += 1
    const elapsed = (typeof performance !== 'undefined' ? performance.now() : 0) - started
    stats.lastFrameMs = elapsed
    stats.averageMs += (elapsed - stats.averageMs) * 0.05
  }

  return sim
}

/** Run a one-off build off the critical path where the browser lets us. */
function whenIdle(task: () => void): () => void {
  if (typeof requestIdleCallback === 'function') {
    const handle = requestIdleCallback(task, { timeout: 1200 })
    return () => cancelIdleCallback(handle)
  }
  const handle = setTimeout(task, 0)
  return () => clearTimeout(handle)
}

export interface UseCrowdSimulationOptions extends CrowdSimulationOptions {
  /** Pause the simulation (e.g. while the intro panel is up). */
  enabled?: boolean
  /**
   * Kochi hour (decimal) — pass the same clock the daylight model uses. Changing
   * it re-weights destinations; it never rebuilds the world.
   */
  hour?: number
}

/**
 * The hook the crowd renderer calls. Builds the navigation once, advances the
 * simulation on every frame, and hands back the live buffers described at the
 * top of this file.
 */
export function useCrowdSimulation(options: UseCrowdSimulationOptions = {}): CrowdSimulation {
  const { enabled = true, hour, maxAgents, seed, steering, region } = options
  const [, setReady] = useState(false)

  // The simulation is created once and never re-created: changing the hour or
  // pausing must not rebuild 600 000 raster cells. A lazy initial state is the
  // React-sanctioned way to say that — the initialiser runs exactly once.
  const [sim] = useState(() =>
    createCrowdSimulation({ maxAgents, seed, hour, steering, region }),
  )

  useEffect(() => {
    let cancelled = false
    let cancelIdle: (() => void) | null = null
    const controller = new AbortController()

    loadLayout(controller.signal)
      .then((layout) => {
        if (cancelled) return
        cancelIdle = whenIdle(() => {
          if (cancelled) return
          sim.attach(layout)
          setReady(true)
        })
      })
      .catch((error: unknown) => {
        if (!cancelled) console.error('[navigation] layout load failed', error)
      })

    return () => {
      cancelled = true
      controller.abort()
      if (cancelIdle) cancelIdle()
      sim.dispose()
    }
  }, [sim])

  useEffect(() => {
    if (hour !== undefined) sim.setHour(hour)
  }, [sim, hour])

  // The viewer is read from the live camera every frame, before anything is
  // simulated, so nobody is ever spawned or culled against a stale position.
  useFrame((state, delta) => {
    if (!enabled) return
    sim.setViewer(state.camera.position.x, state.camera.position.z)
    sim.advance(delta)
  })

  return sim
}
