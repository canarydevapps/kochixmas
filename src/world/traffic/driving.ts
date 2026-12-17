/**
 * Vehicle agents that follow the lane graph like real drivers: a look-ahead
 * steering target, a bicycle model for the pose (so the wheels can never slide
 * sideways), IDM car-following so nobody drives through anybody, give-way at
 * junctions, and the odd stop to drop a passenger.
 *
 * WHY A BICYCLE MODEL RATHER THAN SNAPPING TO THE PATH
 * Snapping a vehicle to a point on its lane makes it pivot on the spot at every
 * junction and slide crabwise through bends — unmistakably fake. Here the lane
 * is only a steering target: the pose is integrated from a steering angle and a
 * wheelbase, so corners are cut the way a real vehicle cuts them, and the front
 * wheels can be drawn at exactly the angle the body is turning with. Arc length
 * along the route is then recovered by projecting the integrated pose back onto
 * the lane, which keeps the two representations from drifting apart.
 */

import { createRng } from '../layout'
import type { Lane, RoadNetwork } from './roadNetwork'
import { projectOntoLane, sampleLane } from './roadNetwork'
import type { VehicleModel } from './vehicleModels'

export type VehicleAgent = {
  id: number
  /** Index into the model table. */
  model: number
  /** Index into that model's palette; -1 when the livery is fixed. */
  colorIndex: number
  hasPillion: boolean
  /** Lane ids: `route[0]` is the lane being driven. */
  route: number[]
  /** Arc length along `route[0]`. */
  s: number
  x: number
  z: number
  /** Heading, radians. forward = (sin yaw, cos yaw); turning left raises yaw. */
  yaw: number
  /** Front-wheel steering angle, radians; positive steers left. */
  steer: number
  speed: number
  /** Accumulated wheel rotation, radians. */
  wheelSpin: number
  /** -1 right, 0 off, 1 left. */
  indicator: number
  /** Seconds this driver is still standing still on purpose. */
  dwell: number
  /** Seconds until the next unscheduled stop becomes possible. */
  nextDwellIn: number
  /** Seconds spent barely moving — used to break junction deadlocks. */
  stuck: number
  /** Personal pace multiplier, so not everyone drives the same. */
  pace: number
  /**
   * Whether this driver bothers to indicate. Plenty do not, and a street where
   * every single vehicle indicates every turn looks stranger than one where
   * some do not.
   */
  indicates: boolean
  /** Phase offset so indicators across the city blink out of step. */
  blinkOffset: number
}

/** A parked vehicle or other fixed thing moving traffic must not drive into. */
export type StaticObstacle = {
  x: number
  z: number
  yaw: number
  halfLength: number
  halfWidth: number
}

export type SimOptions = {
  network: RoadNetwork
  models: readonly VehicleModel[]
  /** Deterministic seed. */
  seed: number
  /** How many moving vehicles to keep alive. */
  count: number
  /** Where the crowd is thickest; traffic crawls near it. */
  crowdCenter: readonly [number, number]
}

/* ------------------------------------------------------------------ *
 * Tuning
 * ------------------------------------------------------------------ */

/** How many lanes of route to keep queued ahead of the vehicle. */
const ROUTE_DEPTH = 4
/** Time headway drivers accept, seconds. Indian traffic runs tight. */
const HEADWAY = 0.9
/**
 * How far ahead a car-following check looks, metres. Nothing here exceeds
 * 11 m/s, and IDM's braking term needs roughly two seconds of headway plus the
 * minimum gap, so 26 m is already generous — and it keeps the hash scan to a
 * 5x5 block of cells, which is the single biggest cost in this file.
 */
const FOLLOW_RANGE = 26
/** Vehicles start thinking about a junction this far out, metres. */
const JUNCTION_LOOK = 16
/** Spatial hash cell size, metres: FOLLOW_RANGE / 2, so two cells reach. */
const CELL = 13
/** Cells to scan each way. CELL * CELLS_REACH must cover FOLLOW_RANGE. */
const CELLS_REACH = 2
/**
 * A driver eases past a parked vehicle when it overlaps their path by less
 * than this, rather than queueing behind it forever. Fort Kochi's streets would
 * not work at all if anybody waited.
 */
const SQUEEZE_SLACK = 0.4
/**
 * A vehicle stuck this long has hit a situation the model cannot resolve (a
 * blocked narrow lane, a three-way standoff). Rather than leave a permanent jam
 * in the city it is quietly recycled somewhere else.
 */
const STUCK_GIVE_UP = 12
/**
 * Turns gentler than this count as "going straight on" when deciding whether
 * two vehicles at a junction actually conflict.
 */
const STRAIGHT_ENOUGH = 0.45
/** Indicators come on this far before the turn, metres. */
const INDICATOR_LEAD = 20
/** A turn needs to be at least this sharp to be worth indicating, radians. */
const INDICATOR_MIN_TURN = 0.33

/** Class-by-class speed temperament relative to the lane's nominal speed. */
const CLASS_PACE: Record<VehicleModel['klass'], number> = {
  'two-wheeler': 1.12,
  'three-wheeler': 1.0,
  car: 1.0,
  heavy: 0.85,
  cart: 1.0,
}

/** How often a type stops dead in the road. Autos do it constantly. */
const DWELL_CHANCE: Record<VehicleModel['klass'], number> = {
  'two-wheeler': 0.4,
  'three-wheeler': 1.6,
  car: 0.6,
  heavy: 1.0,
  cart: 2.2,
}

/* ------------------------------------------------------------------ *
 * Simulation
 * ------------------------------------------------------------------ */

export class TrafficSim {
  readonly vehicles: VehicleAgent[] = []

  private readonly network: RoadNetwork
  private readonly models: readonly VehicleModel[]
  private readonly rng: () => number
  private readonly crowdX: number
  private readonly crowdZ: number

  /** Weighted model picker for moving traffic. */
  private readonly modelPicker: number[] = []

  /** Rebuilt each frame: linked lists of vehicle indices per grid cell. */
  private readonly gridCols: number
  private readonly gridRows: number
  private readonly gridMinX: number
  private readonly gridMinZ: number
  private readonly gridHead: Int32Array
  private readonly gridNext: Int32Array

  /** Parked vehicles never move, so their grid is built once. */
  private staticObstacles: readonly StaticObstacle[] = []
  private readonly staticHead: Int32Array
  private staticNext: Int32Array = new Int32Array(0)

  /** Junction arbitration, one slot per graph node. */
  private readonly nodeWinner: Int32Array
  private readonly nodeScore: Float32Array
  /** The winning vehicle's approach lane, heading and turn, for conflict tests. */
  private readonly nodeWinnerLane: Int32Array
  private readonly nodeWinnerDirX: Float32Array
  private readonly nodeWinnerDirZ: Float32Array
  private readonly nodeWinnerTurn: Float32Array

  private readonly sample = { x: 0, z: 0, dirX: 0, dirZ: 0 }
  private readonly target = { x: 0, z: 0, dirX: 0, dirZ: 0 }

  constructor(options: SimOptions) {
    this.network = options.network
    this.models = options.models
    this.rng = createRng(options.seed)
    this.crowdX = options.crowdCenter[0]
    this.crowdZ = options.crowdCenter[1]

    // Model mix: roughly Kochi's, i.e. mostly two-wheelers and autos.
    options.models.forEach((model, index) => {
      const slots = Math.max(0, Math.round(model.trafficShare * 200))
      for (let i = 0; i < slots; i++) this.modelPicker.push(index)
    })
    if (this.modelPicker.length === 0) this.modelPicker.push(0)

    const span = this.network.radius + 60
    this.gridMinX = this.network.center[0] - span
    this.gridMinZ = this.network.center[1] - span
    this.gridCols = Math.ceil((span * 2) / CELL) + 1
    this.gridRows = this.gridCols
    this.gridHead = new Int32Array(this.gridCols * this.gridRows)
    this.gridNext = new Int32Array(Math.max(1, options.count))
    this.staticHead = new Int32Array(this.gridCols * this.gridRows)
    // -1 is "empty cell"; a zero-filled array would point at obstacle 0.
    this.staticHead.fill(-1)

    this.nodeWinner = new Int32Array(this.network.nodes.length)
    this.nodeScore = new Float32Array(this.network.nodes.length)
    this.nodeWinnerLane = new Int32Array(this.network.nodes.length)
    this.nodeWinnerDirX = new Float32Array(this.network.nodes.length)
    this.nodeWinnerDirZ = new Float32Array(this.network.nodes.length)
    this.nodeWinnerTurn = new Float32Array(this.network.nodes.length)

    for (let i = 0; i < options.count; i++) {
      const agent = this.createAgent(i)
      if (agent) this.vehicles.push(agent)
    }
  }

  /**
   * Hand the sim the parked fleet so moving traffic squeezes past rather than
   * driving through it. Safe to call again when the parked set changes.
   */
  setStaticObstacles(obstacles: readonly StaticObstacle[]): void {
    this.staticObstacles = obstacles
    this.staticNext = new Int32Array(Math.max(1, obstacles.length))
    this.staticHead.fill(-1)
    for (let i = 0; i < obstacles.length; i++) {
      const cell = this.cellIndex(obstacles[i].x, obstacles[i].z)
      if (cell < 0) continue
      this.staticNext[i] = this.staticHead[cell]
      this.staticHead[cell] = i
    }
  }

  /* ---------------- grid ---------------- */

  private cellIndex(x: number, z: number): number {
    const col = Math.floor((x - this.gridMinX) / CELL)
    const row = Math.floor((z - this.gridMinZ) / CELL)
    if (col < 0 || row < 0 || col >= this.gridCols || row >= this.gridRows) return -1
    return row * this.gridCols + col
  }

  private rebuildGrid(): void {
    this.gridHead.fill(-1)
    for (let i = 0; i < this.vehicles.length; i++) {
      const agent = this.vehicles[i]
      const cell = this.cellIndex(agent.x, agent.z)
      if (cell < 0) continue
      this.gridNext[i] = this.gridHead[cell]
      this.gridHead[cell] = i
    }
  }

  /* ---------------- spawning ---------------- */

  private lane(id: number): Lane {
    return this.network.lanes[id]
  }

  private pickModel(): number {
    return this.modelPicker[Math.floor(this.rng() * this.modelPicker.length)]
  }

  /** True when no vehicle is sitting within `clearance` metres of (x, z). */
  private isClear(x: number, z: number, clearance: number, ignore: number): boolean {
    const squared = clearance * clearance
    for (const other of this.vehicles) {
      if (other.id === ignore) continue
      const dx = other.x - x
      const dz = other.z - z
      if (dx * dx + dz * dz < squared) return false
    }
    return true
  }

  private createAgent(id: number): VehicleAgent | null {
    const modelIndex = this.pickModel()
    const model = this.models[modelIndex]
    const agent: VehicleAgent = {
      id,
      model: modelIndex,
      colorIndex: model.palette.length ? Math.floor(this.rng() * model.palette.length) : -1,
      hasPillion: this.rng() < model.pillionChance,
      route: [],
      s: 0,
      x: 0,
      z: 0,
      yaw: 0,
      steer: 0,
      speed: 0,
      wheelSpin: this.rng() * Math.PI * 2,
      indicator: 0,
      dwell: 0,
      nextDwellIn: 10 + this.rng() * 90,
      stuck: 0,
      pace: 0.85 + this.rng() * 0.3,
      indicates: this.rng() < (model.klass === 'two-wheeler' ? 0.55 : 0.78),
      blinkOffset: this.rng() * Math.PI * 2,
    }
    return this.respawn(agent) ? agent : null
  }

  /**
   * Drop an agent onto a random lane with room around it. Used for the initial
   * fleet and whenever a vehicle drives out of the simulated area, which keeps
   * the population constant without any vehicle ever popping into view.
   */
  private respawn(agent: VehicleAgent): boolean {
    const spawn = this.network.spawnLanes
    if (spawn.length === 0) return false
    const model = this.models[agent.model]
    for (let attempt = 0; attempt < 12; attempt++) {
      const lane = this.lane(spawn[Math.floor(this.rng() * spawn.length)])
      // A bus cannot be conjured onto a 3.5 m service lane.
      if (model.width > lane.width * 0.5) continue
      if (lane.length < model.length + 4) continue
      const s = 2 + this.rng() * Math.max(1, lane.length - 4)
      sampleLane(lane, s, this.sample)
      if (!this.isClear(this.sample.x, this.sample.z, model.length + 3, agent.id)) continue
      agent.route = [lane.id]
      agent.s = s
      agent.x = this.sample.x
      agent.z = this.sample.z
      agent.yaw = Math.atan2(this.sample.dirX, this.sample.dirZ)
      agent.steer = 0
      agent.speed = lane.speed * 0.5
      agent.indicator = 0
      agent.dwell = 0
      agent.stuck = 0
      this.extendRoute(agent)
      return true
    }
    return false
  }

  /* ---------------- routing ---------------- */

  /**
   * Choose the lane to take out of a junction. Straight on is strongly
   * preferred, staying on the same named road more so, and a U-turn is only
   * taken when there is genuinely nowhere else to go.
   */
  private pickNext(from: Lane): number {
    const node = this.network.nodes[from.to];
    const options = node.out
    if (options.length === 0) return from.reverse

    let totalWeight = 0
    const weights: number[] = []
    for (const id of options) {
      const candidate = this.lane(id)
      if (candidate.id === from.reverse && options.length > 1) {
        weights.push(0)
        continue
      }
      const dot = from.endDirX * candidate.startDirX + from.endDirZ * candidate.startDirZ
      // exp() makes straight-on dominate without ever ruling a turn out.
      let weight = Math.exp(dot * 1.9) * (0.4 + candidate.rank * 0.25)
      if (from.name !== '' && candidate.name === from.name) weight *= 2.4
      weights.push(weight)
      totalWeight += weight
    }
    if (totalWeight <= 0) return from.reverse

    let roll = this.rng() * totalWeight
    for (let i = 0; i < options.length; i++) {
      roll -= weights[i]
      if (roll <= 0) return options[i]
    }
    return options[options.length - 1]
  }

  private extendRoute(agent: VehicleAgent): void {
    while (agent.route.length < ROUTE_DEPTH) {
      const last = this.lane(agent.route[agent.route.length - 1])
      agent.route.push(this.pickNext(last))
    }
  }

  /** Point `distance` metres further along the route than `s`. */
  private sampleRoute(agent: VehicleAgent, distance: number): void {
    let remaining = agent.s + distance
    for (let i = 0; i < agent.route.length; i++) {
      const lane = this.lane(agent.route[i])
      if (remaining <= lane.length || i === agent.route.length - 1) {
        sampleLane(lane, remaining, this.target)
        return
      }
      remaining -= lane.length
    }
  }

  /**
   * Signed turn at the end of the current lane. Positive means a left turn,
   * which in a left-hand-drive country is the tight one that has to be taken
   * slowly; a right turn crosses oncoming traffic instead.
   */
  private turnAhead(agent: VehicleAgent): number {
    if (agent.route.length < 2) return 0
    const a = this.lane(agent.route[0])
    const b = this.lane(agent.route[1])
    const dot = Math.max(-1, Math.min(1, a.endDirX * b.startDirX + a.endDirZ * b.startDirZ))
    // left = (dirZ, -dirX), so b's component along a's left tells the direction.
    const leftness = b.startDirX * a.endDirZ - b.startDirZ * a.endDirX
    const magnitude = Math.acos(dot)
    return leftness >= 0 ? magnitude : -magnitude
  }

  /* ---------------- perception ---------------- */

  /**
   * Nearest thing in this vehicle's own path: returns the bumper-to-bumper gap
   * and the obstacle's speed, or null when the road ahead is clear. Oncoming
   * traffic is ignored because it is in the other lane — this is car-following,
   * not collision avoidance.
   */
  private findLeader(
    agent: VehicleAgent,
    model: VehicleModel,
    out: { gap: number; speed: number },
  ): boolean {
    const forwardX = Math.sin(agent.yaw)
    const forwardZ = Math.cos(agent.yaw)
    const leftX = forwardZ
    const leftZ = -forwardX
    let bestGap = Infinity
    let bestSpeed = 0
    let found = false

    const halfWidth = model.width * 0.5
    const halfLength = model.length * 0.5
    // A driver who has been stuck for ages stops respecting the parked rank and
    // edges past; without this one badly placed scooter can freeze a whole road.
    const squeeze = agent.stuck > 4 ? SQUEEZE_SLACK * 2.5 : SQUEEZE_SLACK

    const col = Math.floor((agent.x - this.gridMinX) / CELL)
    const row = Math.floor((agent.z - this.gridMinZ) / CELL)
    for (let dr = -CELLS_REACH; dr <= CELLS_REACH; dr++) {
      const r = row + dr
      if (r < 0 || r >= this.gridRows) continue
      for (let dc = -CELLS_REACH; dc <= CELLS_REACH; dc++) {
        const c = col + dc
        if (c < 0 || c >= this.gridCols) continue
        const cell = r * this.gridCols + c

        // Moving traffic. Inlined rather than funnelled through a helper: this
        // is the hot loop of the whole system.
        for (let i = this.gridHead[cell]; i !== -1; i = this.gridNext[i]) {
          const other = this.vehicles[i]
          if (other.id === agent.id) continue
          const relX = other.x - agent.x
          const relZ = other.z - agent.z
          const ahead = relX * forwardX + relZ * forwardZ
          if (ahead <= 0 || ahead > FOLLOW_RANGE) continue
          const lateral = relX * leftX + relZ * leftZ
          const otherModel = this.models[other.model]
          // Two half-widths plus a hand's breadth: in Kochi a scooter alongside
          // a car is not a car-following conflict, it is Tuesday.
          if (Math.abs(lateral) > halfWidth + otherModel.width * 0.5 + 0.18) continue
          // Only vehicles going the same way can be followed; oncoming traffic
          // is in the other lane by construction.
          if (Math.sin(other.yaw) * forwardX + Math.cos(other.yaw) * forwardZ < 0.2) continue
          const gap = ahead - halfLength - otherModel.length * 0.5
          if (gap < bestGap) {
            bestGap = gap
            bestSpeed = other.speed
            found = true
          }
        }

        // Parked vehicles. These block whichever way they point, but a small
        // overlap is squeezed past rather than queued behind.
        for (let i = this.staticHead[cell]; i !== -1; i = this.staticNext[i]) {
          const parked = this.staticObstacles[i]
          const relX = parked.x - agent.x
          const relZ = parked.z - agent.z
          const ahead = relX * forwardX + relZ * forwardZ
          if (ahead <= 0 || ahead > FOLLOW_RANGE) continue
          const lateral = relX * leftX + relZ * leftZ
          const overlap = halfWidth + parked.halfWidth - Math.abs(lateral)
          if (overlap < squeeze) continue
          const gap = ahead - halfLength - parked.halfLength
          if (gap < bestGap) {
            bestGap = gap
            bestSpeed = 0
            found = true
          }
        }
      }
    }

    out.gap = bestGap
    out.speed = bestSpeed
    return found
  }

  /**
   * Decide who takes each junction first. Priority is the road's class, then
   * who got there first, with a growing bonus for anyone who has been sitting
   * still — without that, two low-priority arms can deadlock forever.
   */
  private arbitrateJunctions(): void {
    this.nodeWinner.fill(-1)
    this.nodeScore.fill(-Infinity)
    for (let i = 0; i < this.vehicles.length; i++) {
      const agent = this.vehicles[i]
      const lane = this.lane(agent.route[0])
      const node = this.network.nodes[lane.to]
      if (!node.junction) continue
      const distance = lane.length - agent.s
      if (distance > JUNCTION_LOOK) continue
      const score = lane.rank * 40 - distance + agent.stuck * 60
      if (score > this.nodeScore[lane.to]) {
        this.nodeScore[lane.to] = score
        this.nodeWinner[lane.to] = i
        this.nodeWinnerLane[lane.to] = lane.id
        this.nodeWinnerDirX[lane.to] = lane.endDirX
        this.nodeWinnerDirZ[lane.to] = lane.endDirZ
        this.nodeWinnerTurn[lane.to] = this.turnAhead(agent)
      }
    }
  }

  /**
   * Does this vehicle's path through `node` actually cross the winner's?
   *
   * Serialising every junction one vehicle at a time halves the throughput of
   * a straight road wherever a side street joins it, and that is what gridlocks
   * the city. Two cases genuinely do not conflict: traffic queued behind the
   * winner on the same approach (ordinary car-following already handles that),
   * and traffic arriving head-on and going straight through, which in left-hand
   * driving passes the winner on its own side of the road. A turn across the
   * junction still gives way — including a right turn, which is the one that
   * crosses the oncoming stream here.
   */
  private conflictsWithWinner(node: number, lane: Lane, turn: number): boolean {
    if (this.nodeWinnerLane[node] === lane.id) return false
    const dot =
      this.nodeWinnerDirX[node] * lane.endDirX + this.nodeWinnerDirZ[node] * lane.endDirZ
    const headOn = dot < -0.75
    const bothStraight =
      Math.abs(turn) < STRAIGHT_ENOUGH && Math.abs(this.nodeWinnerTurn[node]) < STRAIGHT_ENOUGH
    return !(headOn && bothStraight)
  }

  /* ---------------- step ---------------- */

  update(rawDelta: number): void {
    // A long frame (tab wake-up) must not teleport anybody through a wall.
    const dt = Math.min(rawDelta, 0.05)
    if (dt <= 0) return

    this.rebuildGrid()
    this.arbitrateJunctions()

    const leader = { gap: Infinity, speed: 0 }

    for (let index = 0; index < this.vehicles.length; index++) {
      const agent = this.vehicles[index]
      const model = this.models[agent.model]
      const lane = this.lane(agent.route[0])

      /* --- desired speed --- */
      const distanceFromCrowd = Math.hypot(agent.x - this.crowdX, agent.z - this.crowdZ)
      // Everything crawls near the grounds: pedestrians spill off the kerb and
      // the road is half-blocked by people crossing.
      const crowdFactor = 1 - 0.42 * Math.exp(-distanceFromCrowd / 160)
      let desired =
        Math.min(lane.speed * CLASS_PACE[model.klass], model.topSpeed) * agent.pace * crowdFactor

      // Slow for the corner coming up, by how sharp it is and how close it is.
      const distanceToEnd = lane.length - agent.s
      const turn = this.turnAhead(agent)
      const severity = Math.abs(turn)
      if (severity > 0.25 && distanceToEnd < 18) {
        const cornerSpeed = Math.max(1.6, 5.4 / (0.35 + severity))
        const blend = 1 - distanceToEnd / 18
        desired = Math.min(desired, desired * (1 - blend) + cornerSpeed * blend)
      }

      /* --- unscheduled stops --- */
      agent.nextDwellIn -= dt
      if (
        agent.dwell <= 0 &&
        agent.nextDwellIn <= 0 &&
        distanceToEnd > 12 &&
        agent.speed < 7 &&
        this.rng() < 0.02
      ) {
        agent.dwell = 1.4 + this.rng() * 4.6
        agent.nextDwellIn = 50 + this.rng() * 140 / Math.max(0.2, DWELL_CHANCE[model.klass])
      }
      if (agent.dwell > 0) {
        agent.dwell -= dt
        desired = 0
      }

      /* --- longitudinal: IDM --- */
      const accelMax = model.accel
      const brakeMax = model.brake
      let accel: number
      if (desired <= 0.01) {
        accel = -brakeMax
      } else {
        accel = accelMax * (1 - Math.pow(agent.speed / desired, 4))
      }

      const applyObstacle = (gap: number, obstacleSpeed: number): void => {
        const safeGap = Math.max(gap, 0.25)
        const closing = agent.speed - obstacleSpeed
        const dynamic =
          agent.speed * HEADWAY + (agent.speed * closing) / (2 * Math.sqrt(accelMax * brakeMax))
        const wanted = model.minGap + Math.max(0, dynamic)
        accel -= accelMax * Math.pow(wanted / safeGap, 2)
      }

      if (this.findLeader(agent, model, leader)) applyObstacle(leader.gap, leader.speed)

      // Give way: an unclaimed junction is a wall at the stop line.
      const node = this.network.nodes[lane.to]
      if (
        node.junction &&
        distanceToEnd < JUNCTION_LOOK &&
        this.nodeWinner[lane.to] !== index &&
        this.conflictsWithWinner(lane.to, lane, turn)
      ) {
        applyObstacle(Math.max(0.3, distanceToEnd - model.length * 0.5 - 1.2), 0)
      }

      accel = Math.max(-brakeMax * 1.6, Math.min(accelMax, accel))
      agent.speed = Math.max(0, agent.speed + accel * dt)
      // Nothing in this world is allowed to reverse.
      if (agent.speed < 0.02) agent.speed = 0

      agent.stuck = agent.speed < 0.3 && agent.dwell <= 0 ? agent.stuck + dt : 0
      if (agent.stuck > STUCK_GIVE_UP) {
        // Give up on this situation rather than leave a permanent jam on a real
        // street. See STUCK_GIVE_UP.
        this.respawn(agent)
        continue
      }

      /* --- lateral: pure pursuit on a bicycle model --- */
      const lookAhead = Math.max(3.2, Math.min(16, 3.2 + agent.speed * 1.05))
      this.sampleRoute(agent, lookAhead)
      const relX = this.target.x - agent.x
      const relZ = this.target.z - agent.z
      const forwardX = Math.sin(agent.yaw)
      const forwardZ = Math.cos(agent.yaw)
      const ahead = relX * forwardX + relZ * forwardZ
      const lateral = relX * forwardZ - relZ * forwardX
      const alpha = Math.atan2(lateral, ahead)
      const chord = Math.max(1, Math.hypot(relX, relZ))
      const wanted = Math.atan2(2 * model.wheelbase * Math.sin(alpha), chord)
      const clampedSteer = Math.max(-model.maxSteer, Math.min(model.maxSteer, wanted))
      // Steering is rate-limited; a real wheel cannot snap to a new angle.
      const steerBlend = 1 - Math.exp(-dt * 7)
      agent.steer += (clampedSteer - agent.steer) * steerBlend

      // A stationary vehicle cannot change heading, which is exactly why cars
      // swing wide out of a junction instead of pivoting.
      if (agent.speed > 0.02) {
        agent.yaw += (agent.speed / model.wheelbase) * Math.tan(agent.steer) * dt
      }
      agent.x += Math.sin(agent.yaw) * agent.speed * dt
      agent.z += Math.cos(agent.yaw) * agent.speed * dt
      agent.wheelSpin += (agent.speed / Math.max(0.05, model.wheels[0].radius)) * dt

      /* --- keep arc length in step with the integrated pose --- */
      agent.s += agent.speed * dt
      let crossedGate = false
      while (agent.s > this.lane(agent.route[0]).length && agent.route.length > 1) {
        const finished = this.lane(agent.route[0])
        agent.s -= finished.length
        if (this.network.nodes[finished.to].gate) crossedGate = true
        agent.route.shift()
        this.extendRoute(agent)
      }
      if (crossedGate) {
        // The vehicle has left the simulated area; recycle it somewhere else so
        // the population stays constant and nothing pops in where you can see.
        this.respawn(agent)
        continue
      }

      const current = this.lane(agent.route[0])
      const projection = projectOntoLane(current, agent.x, agent.z, agent.s, 9)
      agent.s = projection.s
      // 9 m is well past any legitimate corner-cut: measured over two simulated
      // minutes the 99th percentile is 5 m, and every sample beyond 3.5 m is
      // within 12 m of a junction, i.e. a vehicle swinging through a turn.
      if (projection.distance > 9) {
        // Safety net: a vehicle that has somehow lost its lane is put back on
        // it rather than left to drive through the buildings.
        sampleLane(current, agent.s, this.sample)
        agent.x = this.sample.x
        agent.z = this.sample.z
        agent.yaw = Math.atan2(this.sample.dirX, this.sample.dirZ)
        agent.steer = 0
      }

      /* --- indicators --- */
      // Recomputed, because the route may have advanced to a new lane above.
      const nextTurn = this.turnAhead(agent)
      const endDistance = current.length - agent.s
      if (agent.indicates && Math.abs(nextTurn) > INDICATOR_MIN_TURN && endDistance < INDICATOR_LEAD) {
        agent.indicator = nextTurn > 0 ? 1 : -1
      } else {
        agent.indicator = 0
      }
    }
  }
}
