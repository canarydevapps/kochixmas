/**
 * engine.ts — the firework particle simulation.
 *
 * ## Why there is no three.js in this file
 *
 * Everything here is typed arrays and arithmetic. The component hands the
 * engine's buffers straight to a `BufferAttribute`, so there is no copy, but
 * the engine itself imports nothing from three — which means the whole show
 * can be run headless in Node for ten thousand frames and checked for NaN,
 * for determinism, and for particle counts. A simulation you cannot run
 * without a GPU is a simulation you cannot test, and this one has to work
 * once, on a night with no second chance.
 *
 * ## Structure of arrays, one allocation, no garbage
 *
 * Every particle is a slot in a fixed set of Float32Arrays. Nothing is
 * allocated after construction and nothing is ever deleted — a dead slot is
 * simply available again. Four of the arrays (`position`, `color`, `size`,
 * `alpha`) are exactly the attribute layout the shader wants, so the frame
 * loop writes the final GPU data directly rather than building particles and
 * then marshalling them.
 *
 * ## Roles
 *
 * | role    | what it is                                                     |
 * | ------- | -------------------------------------------------------------- |
 * | SHELL   | the mortar round climbing. Draws a comet tail, then breaks.      |
 * | STAR    | burst debris. The thing you actually look at.                   |
 * | TAIL    | glitter shed by a shell or a trailing star.                     |
 * | SPLIT   | a crossette star, waiting to break again.                       |
 *
 * Smoke is a separate pool with its own buffers, because smoke must NOT be
 * additively blended — additive smoke brightens the sky instead of hiding it,
 * which is the single most common way fireworks are drawn wrong.
 */

import { publishBurst } from './burstBus'
import { burstSpec, type BurstSpec } from './bursts'
import {
  AMBIENT_LOOP,
  FIREWORK_BARGES,
  SKY_GRAVITY,
  SHELL_COLORS,
  TAIL_COLOR,
  planAmbientLoop,
  planMidnightShow,
  type AmbientCue,
  type Cue,
} from './show'
import { createRng } from '../layout'

const ROLE_DEAD = 0
const ROLE_SHELL = 1
const ROLE_STAR = 2
const ROLE_TAIL = 3
const ROLE_SPLIT = 4

/** Linear RGB triples, parsed once from the hex palette. */
function parsePalette(hexes: readonly string[]): Float32Array {
  const out = new Float32Array(hexes.length * 3)
  for (let i = 0; i < hexes.length; i++) {
    const hex = hexes[i].replace('#', '')
    const n = parseInt(hex, 16)
    // sRGB -> linear. three renders in linear space and the night grade's
    // bloom reads luminance, so handing it sRGB values would make every
    // firework a stop too bright and wash the bloom out.
    const srgb = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
    for (let c = 0; c < 3; c++) {
      const v = srgb[c]
      out[i * 3 + c] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
    }
  }
  return out
}

const PALETTE = parsePalette(SHELL_COLORS)
const TAIL_RGB = parsePalette([TAIL_COLOR])

export type FireworksEngineOptions = {
  /** Hard ceiling on live sparks. One Points draw call of this many vertices. */
  maxParticles: number
  /** Hard ceiling on live smoke puffs. A second draw call. */
  maxSmoke: number
  /** Show seed. Same seed, same show. */
  seed?: number
  /** Where the mortars are, in the engine's own local space. */
  barges?: readonly (readonly [number, number])[]
  /** Water surface height in the engine's local space. Mines fire off this. */
  waterLevel?: number
  /**
   * World position, in survey metres, of the group this engine's local space is
   * expressed in — the same `origin` the component subtracted from the barges.
   *
   * The engine works in local space throughout, which is correct for the
   * buffers: they are uploaded straight into a group's geometry. But the audio
   * layer measures every burst against the LISTENER, whose pose is in world
   * survey metres (`fireworkDelay.ts` → `engine.pose`), so the break has to be
   * put back into world coordinates before it is announced. Passed in rather
   * than assumed, because "the origin is the rain tree" is true only of the one
   * mount Scene.tsx currently has, and a burst reported 300 m from where it was
   * drawn is a bang from the wrong side of the bay.
   */
  origin?: readonly [number, number]
}

/** What the component needs from the engine each frame, beyond the buffers. */
export type FireworksFrame = {
  /** 0..n — how hard the sky flashed this frame. Drives the one point light. */
  flash: number
  /** Where that flash came from, in local space. */
  flashX: number
  flashY: number
  flashZ: number
  /** Linear RGB of the flash. */
  flashR: number
  flashG: number
  flashB: number
  /** Live counts, for the dev overlay and the tests. */
  liveParticles: number
  liveSmoke: number
  /** Cues fired this frame — the audio layer wants this for shell reports. */
  breaks: number
  /**
   * Stars a break asked for and the pool could not give it, cumulative since
   * the last reset.
   *
   * This is the number that says whether the budget is honest. `breaks` only
   * counts cues that went off; a break whose last forty stars found no free
   * slot still counts as a break but is visibly thin. On the desktop budget
   * this must stay at zero through the whole show — the wall at T-0 is the one
   * moment of the year that cannot be short of stars. On the mobile budget it
   * is expected to be non-zero in the finale, and that is the graceful
   * degradation: fewer stars per break, never fewer breaks.
   */
  starved: number
}

export class FireworksEngine {
  readonly maxParticles: number
  readonly maxSmoke: number
  readonly waterLevel: number

  /* ---- GPU-facing buffers: spark pool ---- */
  readonly position: Float32Array
  readonly color: Float32Array
  readonly size: Float32Array
  readonly alpha: Float32Array

  /* ---- simulation-only: spark pool ---- */
  readonly #vel: Float32Array
  readonly #life: Float32Array
  readonly #maxLife: Float32Array
  readonly #role: Uint8Array
  readonly #drag: Float32Array
  readonly #weight: Float32Array
  readonly #baseSize: Float32Array
  readonly #tailRate: Float32Array
  readonly #tailTimer: Float32Array
  readonly #flicker: Uint8Array
  /**
   * Shell slots only: the cue that put this shell in the air, so the break can
   * be rebuilt when the fuse runs out. A plain array of references, allocated
   * once and written in place — the pool is otherwise all numbers, but a shell
   * genuinely needs to remember which of 900 planned breaks it is.
   */
  readonly #cueSlot: (Cue | null)[]
  /** Split slots only: how many children and at what speed. */
  readonly #splitInto: Uint8Array
  readonly #splitSpeed: Float32Array
  readonly #seedOf: Float32Array

  /* ---- GPU-facing buffers: smoke pool ---- */
  readonly smokePosition: Float32Array
  readonly smokeSize: Float32Array
  readonly smokeAlpha: Float32Array
  readonly #smokeVel: Float32Array
  readonly #smokeLife: Float32Array
  readonly #smokeMaxLife: Float32Array
  readonly #smokeSeed: Float32Array

  /** World position of this engine's local origin. See the option's comment. */
  readonly originX: number
  readonly originZ: number

  readonly #barges: readonly (readonly [number, number])[]
  readonly #midnight: readonly Cue[]
  readonly #ambient: readonly AmbientCue[]
  readonly #rng: () => number

  #cursor = 0
  #smokeCursor = 0
  #live = 0
  #liveSmoke = 0

  /** Index of the next midnight cue to consider. Rewound on a replay. */
  #nextCue = 0
  #nextAmbient = 0
  /** Last `showTime` the engine was advanced to, so it can detect a rewind. */
  #lastShowTime = Number.NEGATIVE_INFINITY
  #lastAmbientTime = 0

  readonly #frame: FireworksFrame = {
    flash: 0,
    flashX: 0,
    flashY: 60,
    flashZ: -90,
    flashR: 1,
    flashG: 0.82,
    flashB: 0.6,
    liveParticles: 0,
    liveSmoke: 0,
    breaks: 0,
    starved: 0,
  }

  constructor(options: FireworksEngineOptions) {
    const seed = options.seed ?? 31122026
    this.maxParticles = Math.max(256, Math.floor(options.maxParticles))
    this.maxSmoke = Math.max(16, Math.floor(options.maxSmoke))
    this.waterLevel = options.waterLevel ?? 0
    this.#barges = options.barges ?? FIREWORK_BARGES
    // Defaults to zero, i.e. "local space IS world space" — true for a test
    // that passes the surveyed barges straight in, and the only honest default
    // for a caller that has not said otherwise.
    this.originX = options.origin?.[0] ?? 0
    this.originZ = options.origin?.[1] ?? 0

    const n = this.maxParticles
    this.position = new Float32Array(n * 3)
    this.color = new Float32Array(n * 3)
    this.size = new Float32Array(n)
    this.alpha = new Float32Array(n)
    this.#vel = new Float32Array(n * 3)
    this.#life = new Float32Array(n)
    this.#maxLife = new Float32Array(n)
    this.#role = new Uint8Array(n)
    this.#drag = new Float32Array(n)
    this.#weight = new Float32Array(n)
    this.#baseSize = new Float32Array(n)
    this.#tailRate = new Float32Array(n)
    this.#tailTimer = new Float32Array(n)
    this.#flicker = new Uint8Array(n)
    this.#cueSlot = new Array<Cue | null>(n).fill(null)
    this.#splitInto = new Uint8Array(n)
    this.#splitSpeed = new Float32Array(n)
    this.#seedOf = new Float32Array(n)

    const s = this.maxSmoke
    this.smokePosition = new Float32Array(s * 3)
    this.smokeSize = new Float32Array(s)
    this.smokeAlpha = new Float32Array(s)
    this.#smokeVel = new Float32Array(s * 3)
    this.#smokeLife = new Float32Array(s)
    this.#smokeMaxLife = new Float32Array(s)
    this.#smokeSeed = new Float32Array(s)

    // Everything starts parked far below the water, where nothing can see it,
    // rather than at the origin where a stray alpha would put a dot on the
    // ground under the tree.
    for (let i = 0; i < n; i++) this.position[i * 3 + 1] = PARKED_Y
    for (let i = 0; i < s; i++) this.smokePosition[i * 3 + 1] = PARKED_Y

    this.#midnight = planMidnightShow(seed)
    this.#ambient = planAmbientLoop(seed)
    this.#rng = createRng(seed ^ 0x7f3a)
  }

  get liveParticles(): number {
    return this.#live
  }

  get liveSmoke(): number {
    return this.#liveSmoke
  }

  /** The planned show, for tests and for the audio layer's shell reports. */
  get cues(): readonly Cue[] {
    return this.#midnight
  }

  /**
   * Advance one frame.
   *
   * @param delta  seconds since the last frame. Clamped internally — a
   *               backgrounded tab must not fast-forward the whole finale into
   *               one frame and then drop every cue for want of pool space.
   * @param showTime  seconds relative to the moment when the midnight show is
   *               running, or `null` for the ordinary festival sky.
   * @param intensity  density of the ordinary sky, 0..3. Ignored during the
   *               midnight show, which has its own running order.
   */
  advance(delta: number, showTime: number | null, intensity: number): FireworksFrame {
    const dt = delta > 0.05 ? 0.05 : delta < 0 ? 0 : delta
    const frame = this.#frame
    frame.breaks = 0
    // The flash decays fast — a burst lights the crowd for about a third of a
    // second, which is roughly what a 6" shell actually does.
    frame.flash = Math.max(0, frame.flash - dt * 3.4)

    if (showTime === null) {
      this.#fireAmbient(dt, intensity)
    } else {
      this.#fireMidnight(showTime)
    }

    this.#step(dt)
    this.#stepSmoke(dt)

    frame.liveParticles = this.#live
    frame.liveSmoke = this.#liveSmoke
    return frame
  }

  /**
   * Put the engine back to an empty sky. Called when the sequence rewinds for
   * an hourly replay — the pool must not carry last hour's willows into the
   * new countdown.
   */
  reset(): void {
    for (let i = 0; i < this.maxParticles; i++) {
      this.#role[i] = ROLE_DEAD
      this.#cueSlot[i] = null
      this.alpha[i] = 0
      this.position[i * 3 + 1] = PARKED_Y
    }
    for (let i = 0; i < this.maxSmoke; i++) {
      this.#smokeLife[i] = 0
      this.smokeAlpha[i] = 0
      this.smokePosition[i * 3 + 1] = PARKED_Y
    }
    this.#live = 0
    this.#liveSmoke = 0
    this.#frame.starved = 0
    this.#nextCue = 0
    this.#nextAmbient = 0
    this.#lastShowTime = Number.NEGATIVE_INFINITY
    this.#frame.flash = 0
  }

  /* ------------------------------------------------------------------ cues */

  #fireMidnight(showTime: number): void {
    // A jump backwards means a replay started, or somebody scrubbed. Rewind the
    // cue pointer by binary search rather than resetting to zero, so starting
    // the engine mid-show (a rehearsal at t = +480) does not replay the first
    // eight minutes in one frame.
    if (showTime < this.#lastShowTime - 0.5 || this.#lastShowTime === Number.NEGATIVE_INFINITY) {
      this.#nextCue = lowerBound(this.#midnight, showTime)
    }
    this.#lastShowTime = showTime

    const cues = this.#midnight
    let fired = 0
    while (this.#nextCue < cues.length && cues[this.#nextCue].launchAt <= showTime) {
      const cue = cues[this.#nextCue++]
      // Don't resurrect a cue whose break is already in the past: after a scrub
      // the shell would appear halfway up with the wrong fuse left.
      if (cue.at > showTime - 0.25) this.#launch(cue, showTime - cue.launchAt)
      // Admission control: a frame that tries to fire forty cues (a tab coming
      // back from the background) would empty the pool. Cap it.
      if (++fired >= 12) break
    }
  }

  #fireAmbient(dt: number, intensity: number): void {
    if (intensity <= 0.01) return
    const previous = this.#lastAmbientTime
    let now = previous + dt
    if (now >= AMBIENT_LOOP) {
      now -= AMBIENT_LOOP
      this.#nextAmbient = 0
    }
    this.#lastAmbientTime = now

    const cues = this.#ambient
    let fired = 0
    while (this.#nextAmbient < cues.length && cues[this.#nextAmbient].launchAt <= now) {
      const cue = cues[this.#nextAmbient++]
      if (cue.minIntensity <= intensity) this.#launch(cue, 0)
      if (++fired >= 6) break
    }
  }

  /**
   * Put a shell in the air (or fire a mine on the spot).
   *
   * @param lateBy seconds the cue is already overdue, so a shell fired on a
   *        long frame starts partway up its climb instead of jumping.
   */
  #launch(cue: Cue, lateBy: number): void {
    const spec = burstSpec(cue.kind)
    const [bx, bz] = this.#barges[cue.barge % this.#barges.length]

    if (spec.shape === 'fan') {
      // A mine has no flight: it IS the break, at the barge deck.
      this.#break(cue, spec, bx, this.waterLevel + cue.altitude, bz, 0, 0, 0)
      return
    }

    const index = this.#claim()
    if (index < 0) return

    const flight = Math.max(cue.at - cue.launchAt, 0.05)
    // Lean: the shell covers (driftX, driftZ) over its whole climb.
    const vx = cue.driftX / flight
    const vz = cue.driftZ / flight
    const vy = cue.speed

    this.#role[index] = ROLE_SHELL
    this.#cueSlot[index] = cue
    this.#setPos(index, bx, this.waterLevel + 1.2, bz)
    this.#setVel(index, vx, vy, vz)
    this.#life[index] = 0
    // The fuse. Not a lifetime: the shell breaks when `life` reaches this.
    this.#maxLife[index] = flight
    this.#drag[index] = 1
    this.#weight[index] = 1
    this.#baseSize[index] = 3.4
    this.#tailRate[index] = 42
    this.#tailTimer[index] = 0
    this.#flicker[index] = 0
    this.#seedOf[index] = this.#rng()
    this.#writeColor(index, TAIL_RGB, 0, 1)

    // Catch the shell up if the frame was long. Integrating here rather than
    // waiting for the next step keeps the climb smooth across a hitch.
    if (lateBy > 0.001) {
      const catchUp = Math.min(lateBy, flight * 0.95)
      this.#integrate(index, catchUp)
      this.#life[index] = catchUp
    }
  }

  /* ---------------------------------------------------------------- breaks */

  #break(
    cue: Cue,
    spec: BurstSpec,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
  ): void {
    const rng = this.#rng
    const count = Math.max(4, Math.round(spec.stars * cue.size))
    const colorA = cue.color % SHELL_COLORS.length
    const colorB = cue.altColor < 0 ? colorA : cue.altColor % SHELL_COLORS.length

    // A ring needs a plane. Build an orthonormal basis once per break.
    let ax = 1
    let ay = 0
    let az = 0
    let bx = 0
    let by = 1
    let bz = 0
    if (spec.shape === 'ring') {
      const tilt = rng() * Math.PI
      const spin = rng() * Math.PI * 2
      // Normal of the ring plane.
      const nx = Math.sin(tilt) * Math.cos(spin)
      const ny = Math.cos(tilt)
      const nz = Math.sin(tilt) * Math.sin(spin)
      // Any vector not parallel to n, then Gram-Schmidt.
      const hx = Math.abs(ny) < 0.9 ? 0 : 1
      const hy = Math.abs(ny) < 0.9 ? 1 : 0
      const dot = hx * nx + hy * ny
      ax = hx - nx * dot
      ay = hy - ny * dot
      az = -nz * dot
      const al = Math.hypot(ax, ay, az) || 1
      ax /= al
      ay /= al
      az /= al
      bx = ny * az - nz * ay
      by = nz * ax - nx * az
      bz = nx * ay - ny * ax
    }

    // `arms` throws a few thick directions rather than a cloud: pick them once
    // and put several stars down each one, which is what makes a palm read as
    // arms instead of a sparse peony.
    const armCount = spec.shape === 'arms' ? Math.max(5, Math.round(7 * cue.size)) : 0
    const armDirs = armCount > 0 ? new Float32Array(armCount * 3) : null
    if (armDirs) {
      for (let a = 0; a < armCount; a++) {
        const theta = (a / armCount) * Math.PI * 2 + rng() * 0.3
        // Palms rise: bias the arms upward rather than spherically.
        const lift = 0.45 + rng() * 0.5
        const flat = Math.sqrt(Math.max(0, 1 - lift * lift))
        armDirs[a * 3] = Math.cos(theta) * flat
        armDirs[a * 3 + 1] = lift
        armDirs[a * 3 + 2] = Math.sin(theta) * flat
      }
    }

    for (let i = 0; i < count; i++) {
      const index = this.#claim()
      if (index < 0) {
        this.#frame.starved += count - i
        break
      }

      let dx: number
      let dy: number
      let dz: number

      if (spec.shape === 'ring') {
        const angle = (i / count) * Math.PI * 2
        const wobble = 0.94 + rng() * 0.12
        dx = (ax * Math.cos(angle) + bx * Math.sin(angle)) * wobble
        dy = (ay * Math.cos(angle) + by * Math.sin(angle)) * wobble
        dz = (az * Math.cos(angle) + bz * Math.sin(angle)) * wobble
      } else if (spec.shape === 'fan') {
        // A cone pointing up: mines go up, not out.
        const theta = rng() * Math.PI * 2
        const spread = 0.1 + rng() * 0.42
        dx = Math.cos(theta) * spread
        dy = 1 - spread * 0.35
        dz = Math.sin(theta) * spread
      } else if (armDirs) {
        const arm = i % armCount
        dx = armDirs[arm * 3] + (rng() - 0.5) * 0.12
        dy = armDirs[arm * 3 + 1] + (rng() - 0.5) * 0.1
        dz = armDirs[arm * 3 + 2] + (rng() - 0.5) * 0.12
      } else {
        // Even over the sphere. acos(2u-1) and not u*PI, or the stars pile up
        // at the poles and the break looks like a pair of tufts.
        const theta = rng() * Math.PI * 2
        const phi = Math.acos(2 * rng() - 1)
        const sp = Math.sin(phi)
        dx = sp * Math.cos(theta)
        dy = Math.cos(phi)
        dz = sp * Math.sin(theta)
      }

      const spread = spec.speedSpread[0] + rng() * (spec.speedSpread[1] - spec.speedSpread[0])
      const speed = spec.speed * spread * (0.82 + cue.size * 0.2)

      this.#role[index] = spec.split > 0 ? ROLE_SPLIT : ROLE_STAR
      this.#setPos(index, x, y, z)
      // Inherit the shell's remaining momentum: a break lifts with the round.
      this.#setVel(index, vx + dx * speed, vy * 0.45 + dy * speed, vz + dz * speed)
      this.#life[index] = 0
      this.#maxLife[index] =
        spec.life[0] + rng() * (spec.life[1] - spec.life[0])
      this.#drag[index] = spec.drag
      this.#weight[index] = spec.weight
      this.#baseSize[index] = spec.starSize * (0.78 + cue.size * 0.28)
      this.#tailRate[index] = spec.tailRate
      this.#tailTimer[index] = rng() * 0.05
      this.#flicker[index] = spec.flicker ? 1 : 0
      this.#splitInto[index] = spec.split
      this.#splitSpeed[index] = spec.speed * 0.55
      this.#seedOf[index] = rng()
      // Alternate colours star by star where a second colour was asked for.
      this.#writeColor(index, PALETTE, i % 2 === 0 ? colorA : colorB, 1)
    }

    // The hard core of a double break: slower, tighter, a different colour.
    if (spec.core) {
      const coreCount = Math.max(4, Math.round(spec.core.stars * cue.size))
      for (let i = 0; i < coreCount; i++) {
        const index = this.#claim()
        if (index < 0) {
          this.#frame.starved += coreCount - i
          break
        }
        const theta = rng() * Math.PI * 2
        const phi = Math.acos(2 * rng() - 1)
        const sp = Math.sin(phi)
        const speed = spec.core.speed * (0.7 + rng() * 0.5)
        this.#role[index] = ROLE_STAR
        this.#setPos(index, x, y, z)
        this.#setVel(
          index,
          vx + sp * Math.cos(theta) * speed,
          vy * 0.45 + Math.cos(phi) * speed,
          vz + sp * Math.sin(theta) * speed,
        )
        this.#life[index] = 0
        this.#maxLife[index] =
          spec.core.life[0] + rng() * (spec.core.life[1] - spec.core.life[0])
        this.#drag[index] = 0.97
        this.#weight[index] = 0.92
        this.#baseSize[index] = spec.starSize * 0.85
        this.#tailRate[index] = 0
        this.#tailTimer[index] = 0
        this.#flicker[index] = 0
        this.#splitInto[index] = 0
        this.#seedOf[index] = rng()
        this.#writeColor(index, PALETTE, colorB, 1)
      }
    }

    // Smoke. A real break leaves a ball of it that hangs and drifts for the
    // rest of the show; the finale ends with the whole sky grey, which is why
    // crews fire the biggest shells first.
    const puffs = Math.min(6, Math.max(2, Math.round(count / 26)))
    for (let i = 0; i < puffs; i++) this.#puff(x, y, z, spec.flash * cue.size)

    // The flash this break throws on the crowd and the water. Only the
    // brightest break in a frame wins the light: adding them makes a barrage
    // clip to white and hides the burn.
    const frame = this.#frame
    const strength = spec.flash * (0.7 + cue.size * 0.5)
    if (strength > frame.flash) {
      frame.flash = Math.min(strength, 3)
      frame.flashX = x
      frame.flashY = y
      frame.flashZ = z
      frame.flashR = PALETTE[colorA * 3]
      frame.flashG = PALETTE[colorA * 3 + 1]
      frame.flashB = PALETTE[colorA * 3 + 2]
    }
    frame.breaks++

    /*
     * THE BANG. This is the only place in the project that knows a shell has
     * visibly broken, which makes it the only honest place to announce it.
     *
     * Converted back to world survey metres: the audio layer measures against
     * the listener's world pose and schedules the report for `distance / 343`
     * seconds later, so a break announced in local space would be heard from
     * wherever the mounting group happens to sit.
     *
     * No delay, no rate limit and no merging here on purpose — all three are
     * `audio/fireworkDelay.ts`'s job and are already written there. The sky's
     * job is to say what happened and when it was SEEN.
     *
     * If you delete this line the fireworks go silent again and
     * `tests/unit/burstWiring.test.ts` fails. That is what it is for.
     */
    publishBurst({ x: x + this.originX, z: z + this.originZ, size: cue.size })
  }

  /* ----------------------------------------------------------------- steps */

  #step(dt: number): void {
    const role = this.#role
    let live = 0

    for (let i = 0; i < this.maxParticles; i++) {
      if (role[i] === ROLE_DEAD) {
        this.alpha[i] = 0
        continue
      }

      this.#life[i] += dt
      const life = this.#life[i]
      const maxLife = this.#maxLife[i]

      if (life >= maxLife) {
        if (role[i] === ROLE_SHELL) {
          this.#breakShell(i)
        } else if (role[i] === ROLE_SPLIT && this.#splitInto[i] > 0) {
          this.#splitStar(i)
        }
        this.#kill(i)
        continue
      }

      this.#integrate(i, dt)

      // Tails. Shells shed a dense comet trail; chrysanthemum and willow stars
      // shed a sparse glitter one.
      const rate = this.#tailRate[i]
      if (rate > 0) {
        this.#tailTimer[i] += dt
        const interval = 1 / rate
        if (this.#tailTimer[i] >= interval) {
          this.#tailTimer[i] -= interval
          this.#shedTail(i)
        }
      }

      const progress = life / maxLife
      let alpha: number
      let size = this.#baseSize[i]

      if (role[i] === ROLE_SHELL) {
        // The round itself is a dim ember; its tail does the work.
        alpha = 0.55
        size *= 1 - progress * 0.25
      } else if (role[i] === ROLE_TAIL) {
        alpha = (1 - progress) * (1 - progress) * 0.85
        size *= 1 - progress * 0.55
      } else if (this.#flicker[i] === 1) {
        // Strobe and crackle stars flash rather than fade: a hard square wave
        // at an irrational-ish rate per star, so a cloud of them twinkles.
        const rate2 = 13 + this.#seedOf[i] * 11
        alpha = Math.sin(life * rate2) > 0.1 ? 1 : 0.05
        alpha *= 1 - progress * progress * progress
      } else {
        // Stars burn steadily, then go out quickly. A linear fade reads as a
        // dimmer being turned down; this reads as a star burning out.
        alpha = 1 - progress * progress * progress
        size *= 1 - progress * 0.42
      }

      this.size[i] = size
      this.alpha[i] = alpha < 0 ? 0 : alpha

      // Stars cool as they burn: the colour walks toward ember red over life.
      if (role[i] === ROLE_STAR || role[i] === ROLE_SPLIT) {
        const cool = progress * progress * 0.55
        const co = i * 3
        this.color[co + 1] *= 1 - cool * 0.5 * dt * 6
        this.color[co + 2] *= 1 - cool * 0.8 * dt * 6
      }

      live++
    }

    this.#live = live
  }

  #integrate(i: number, dt: number): void {
    const o = i * 3
    const vel = this.#vel
    const pos = this.position

    vel[o + 1] -= SKY_GRAVITY * this.#weight[i] * dt
    if (this.#drag[i] < 1) {
      // Per-second retention raised to dt, so the drag is frame-rate
      // independent. `d ** dt`, not `1 - (1 - d) * dt`, which diverges at 15 fps.
      const k = Math.pow(this.#drag[i], dt * 60)
      vel[o] *= k
      vel[o + 1] *= k
      vel[o + 2] *= k
    }
    pos[o] += vel[o] * dt
    pos[o + 1] += vel[o + 1] * dt
    pos[o + 2] += vel[o + 2] * dt
  }

  /**
   * A shell reaching its fuse. The cue it was launched from says what shape
   * the break is; a shell with no cue (which should be impossible) breaks as a
   * plain peony, because a round that silently vanishes at the top of its climb
   * is a far worse artefact than the wrong shape.
   */
  #breakShell(i: number): void {
    const cue = this.#cueSlot[i] ?? FALLBACK_CUE
    this.#cueSlot[i] = null
    const o = i * 3
    this.#break(
      cue,
      burstSpec(cue.kind),
      this.position[o], this.position[o + 1], this.position[o + 2],
      this.#vel[o], this.#vel[o + 1], this.#vel[o + 2],
    )
  }

  #splitStar(i: number): void {
    const o = i * 3
    const n = this.#splitInto[i]
    const speed = this.#splitSpeed[i]
    const rng = this.#rng
    // Right angles in a random plane: that is what draws the crossette's grid.
    const spin = rng() * Math.PI * 2
    for (let k = 0; k < n; k++) {
      const index = this.#claim()
      if (index < 0) return
      const angle = spin + (k / n) * Math.PI * 2
      this.#role[index] = ROLE_STAR
      this.#setPos(index, this.position[o], this.position[o + 1], this.position[o + 2])
      this.#setVel(
        index,
        this.#vel[o] * 0.4 + Math.cos(angle) * speed,
        this.#vel[o + 1] * 0.4 + (rng() - 0.5) * speed * 0.3,
        this.#vel[o + 2] * 0.4 + Math.sin(angle) * speed,
      )
      this.#life[index] = 0
      this.#maxLife[index] = 0.9 + rng() * 0.6
      this.#drag[index] = 0.972
      this.#weight[index] = 1
      this.#baseSize[index] = this.#baseSize[i] * 0.72
      this.#tailRate[index] = 11
      this.#tailTimer[index] = 0
      this.#flicker[index] = 0
      this.#splitInto[index] = 0
      this.#seedOf[index] = rng()
      const co = index * 3
      this.color[co] = this.color[o]
      this.color[co + 1] = this.color[o + 1]
      this.color[co + 2] = this.color[o + 2]
    }
  }

  #shedTail(i: number): void {
    const index = this.#claim()
    if (index < 0) return
    const o = i * 3
    const rng = this.#rng
    this.#role[index] = ROLE_TAIL
    this.#setPos(index, this.position[o], this.position[o + 1], this.position[o + 2])
    this.#setVel(
      index,
      this.#vel[o] * 0.12 + (rng() - 0.5) * 1.4,
      this.#vel[o + 1] * 0.08 - rng() * 1.2,
      this.#vel[o + 2] * 0.12 + (rng() - 0.5) * 1.4,
    )
    this.#life[index] = 0
    // Short. A 0.45 s tail on a 15 m/s star is already a 7 m streak, and tails
    // outnumber stars eight to one — this number sets the pool's peak more
    // than anything else in the engine does.
    this.#maxLife[index] = 0.3 + rng() * 0.3
    this.#drag[index] = 0.955
    this.#weight[index] = 0.62
    this.#baseSize[index] = 1.15
    this.#tailRate[index] = 0
    this.#tailTimer[index] = 0
    this.#flicker[index] = 0
    this.#splitInto[index] = 0
    this.#seedOf[index] = rng()
    this.#writeColor(index, TAIL_RGB, 0, 1)
  }

  /* ----------------------------------------------------------------- smoke */

  #puff(x: number, y: number, z: number, strength: number): void {
    const index = this.#claimSmoke()
    if (index < 0) return
    const rng = this.#rng
    const o = index * 3
    this.smokePosition[o] = x + (rng() - 0.5) * 7
    this.smokePosition[o + 1] = y + (rng() - 0.5) * 6
    this.smokePosition[o + 2] = z + (rng() - 0.5) * 7
    // The ball of smoke keeps a little of the break's outward push, then the
    // wind takes it.
    this.#smokeVel[o] = (rng() - 0.5) * 2.4
    this.#smokeVel[o + 1] = 0.5 + rng() * 1.1
    this.#smokeVel[o + 2] = (rng() - 0.5) * 2.4
    this.#smokeLife[index] = 0
    this.#smokeMaxLife[index] = 13 + rng() * 11
    this.#smokeSeed[index] = rng()
    this.smokeSize[index] = (6.5 + rng() * 5.5) * (0.7 + strength * 0.3)
    this.smokeAlpha[index] = 0
  }

  #stepSmoke(dt: number): void {
    let live = 0
    for (let i = 0; i < this.maxSmoke; i++) {
      if (this.#smokeMaxLife[i] <= 0) {
        this.smokeAlpha[i] = 0
        continue
      }
      this.#smokeLife[i] += dt
      const progress = this.#smokeLife[i] / this.#smokeMaxLife[i]
      if (progress >= 1) {
        this.#smokeMaxLife[i] = 0
        this.smokeAlpha[i] = 0
        this.smokePosition[i * 3 + 1] = PARKED_Y
        continue
      }

      const o = i * 3
      // Wind at altitude, plus the puff's own buoyancy dying away.
      this.#smokeVel[o] += (SKY_WIND[0] - this.#smokeVel[o]) * dt * 0.42
      this.#smokeVel[o + 1] *= Math.pow(0.86, dt * 60)
      this.#smokeVel[o + 2] += (SKY_WIND[2] - this.#smokeVel[o + 2]) * dt * 0.42
      this.smokePosition[o] += this.#smokeVel[o] * dt
      this.smokePosition[o + 1] += this.#smokeVel[o + 1] * dt
      this.smokePosition[o + 2] += this.#smokeVel[o + 2] * dt

      // Expands as it dissipates, fades in over a second and out over the rest.
      this.smokeSize[i] += dt * 2.6
      const fadeIn = progress < 0.07 ? progress / 0.07 : 1
      this.smokeAlpha[i] = fadeIn * (1 - progress) * (1 - progress) * 0.21
      live++
    }
    this.#liveSmoke = live
  }

  /* ----------------------------------------------------------- pool access */

  #claim(): number {
    const role = this.#role
    const n = this.maxParticles
    for (let k = 0; k < n; k++) {
      const i = (this.#cursor + k) % n
      if (role[i] === ROLE_DEAD) {
        this.#cursor = (i + 1) % n
        return i
      }
    }
    return -1
  }

  #claimSmoke(): number {
    const n = this.maxSmoke
    for (let k = 0; k < n; k++) {
      const i = (this.#smokeCursor + k) % n
      if (this.#smokeMaxLife[i] <= 0) {
        this.#smokeCursor = (i + 1) % n
        return i
      }
    }
    return -1
  }

  #kill(i: number): void {
    this.#role[i] = ROLE_DEAD
    this.#cueSlot[i] = null
    this.alpha[i] = 0
    this.position[i * 3 + 1] = PARKED_Y
    this.#tailRate[i] = 0
    this.#splitInto[i] = 0
  }

  #setPos(i: number, x: number, y: number, z: number): void {
    const o = i * 3
    this.position[o] = x
    this.position[o + 1] = y
    this.position[o + 2] = z
  }

  #setVel(i: number, x: number, y: number, z: number): void {
    const o = i * 3
    this.#vel[o] = x
    this.#vel[o + 1] = y
    this.#vel[o + 2] = z
  }

  #writeColor(i: number, palette: Float32Array, index: number, gain: number): void {
    const o = i * 3
    const p = index * 3
    this.color[o] = palette[p] * gain
    this.color[o + 1] = palette[p + 1] * gain
    this.color[o + 2] = palette[p + 2] * gain
  }
}

/**
 * Where a dead particle is parked. Far below the water, so a stray non-zero
 * alpha puts a dot under the seabed rather than on the promenade. Finite on
 * purpose — `-Infinity` in a position attribute makes the bounding sphere NaN
 * and three then culls the whole Points object every frame.
 */
const PARKED_Y = -4000

/**
 * Wind at shell altitude, metres per second. Stronger and more easterly than
 * the ground wind in `pappanji/Smoke.tsx`, which is how it actually is over a
 * backwater at night: the sea breeze aloft runs ahead of the surface flow.
 * Smoke drifting the same way as the effigy's smoke is what ties the two
 * together as one night rather than two effects.
 */
const SKY_WIND: readonly [number, number, number] = [3.4, 0, 1.6]

/** Only reached if a shell outlives its cue table. See `#breakShell`. */
const FALLBACK_CUE: Cue = {
  at: 0,
  launchAt: 0,
  kind: 'peony',
  barge: 0,
  altitude: 80,
  speed: 39,
  size: 1,
  color: 2,
  altColor: -1,
  driftX: 0,
  driftZ: 0,
}

/** First index whose `launchAt` is >= t. The cue list is sorted by `launchAt`. */
function lowerBound(cues: readonly Cue[], t: number): number {
  let lo = 0
  let hi = cues.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (cues[mid].launchAt < t) lo = mid + 1
    else hi = mid
  }
  return lo
}
