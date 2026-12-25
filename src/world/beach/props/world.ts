/**
 * THE BEACH TOYS' SHARED STATE: who holds what, where every toy is, and the
 * rules for applying what the room says happened. No three.js, no React.
 *
 * Each toy is in one of a few modes:
 *
 *   ball, duck   'free'  simulated (`physics.ts`), asleep or awake
 *                'held'  in somebody's hands; the renderer puts it there
 *   balloon      'home'  tied to its post, swaying
 *                'held'  on its string in somebody's hand
 *                'loose' let go: climbs away on the breeze (closed form), and
 *                        is back on its post BALLOON_RESPAWN_MS later
 *   kite         'home'  flying on its stake
 *                'held'  flown by somebody, steered by `steer`
 *
 * OWNERSHIP. The local player's actions apply here at once and go out as one
 * frame each (`wire.ts`). What others did arrives in server order and is
 * applied in that order, with two rules that make every client agree:
 *
 *   - a 's' (set loose) older than the toy's last event is stale and ignored;
 *     the server refuses the same frames and corrects their sender;
 *   - while the LOCAL player holds a toy, others' 's'/'r'/'w' for it are
 *     ignored: they reached the server before our pick did (or the server
 *     would have refused them), so the server's last word is our pick.
 *
 * Corrections (`c`) from the server are applied whatever they say.
 */

import {
  BALLOON_RESPAWN_MS,
  advanceBody,
  balloonFlight,
  effectivePosition,
  keepInside,
  kickBody,
  makeBody,
  restY,
  sleep,
  wake,
  type Body,
  type StepNote,
  type Walker,
} from './physics'
import { isPhysical, type Catalog, type PropDef } from './catalog'
import { quantise, type PropFrame, type Vec3 } from './wire'

/** The local player's key: the same one `people/handBone` notes the body under. */
export const SELF = ':self'

/** A kick's state goes out at most this often per toy, ms. */
export const KICK_SEND_MS = 150
/** A toy just thrown ignores its thrower this long, ms. */
const SELF_IGNORE_MS = 450
/** Kite steering goes out at most this often, ms. */
const STEER_SEND_MS = 350

export type Mode = 'free' | 'held' | 'home' | 'loose'

export type ToyState = {
  def: PropDef
  mode: Mode
  holder: string | null
  /** Ball or duck only. */
  body: Body | null
  /** Server time of the last event applied. */
  lastN: number
  /** A loose balloon: where and how it was let go. */
  loose: { x: number; y: number; z: number; vx: number; vy: number; vz: number; n: number } | null
  /** A kite's steer, -1..1. */
  steer: number
  /** Bumped whenever a remote event moved it: the renderer smooths the jump. */
  jumps: number
  /* local bookkeeping */
  dirty: boolean
  lastSentAt: number
  ignoreSelfUntil: number
  sentSteer: number
  sentSteerAt: number
}

export type Sender = (frame: PropFrame) => void

export type ToyNote = { index: number; bounce: number; splash: number; kick: number }

const scratch = { x: 0, y: 0, z: 0 }
const stepNote: StepNote = { bounce: 0, splash: 0 }

function homeBody(def: PropDef, n: number, catalog: Catalog): Body | null {
  if (!isPhysical(def)) return null
  const b = makeBody(def.home.x, def.home.y, def.home.z, n)
  b.sleptAt = n
  b.afloat = restY(catalog.env, def.spec, def.home.x, def.home.z).afloat
  return b
}

export class ToyWorld {
  readonly catalog: Catalog
  readonly toys: ToyState[]
  private sender: Sender | null = null
  /** The toy the local player holds, or -1. */
  private selfHeld = -1
  private readonly notes: ToyNote[] = []

  constructor(catalog: Catalog) {
    this.catalog = catalog
    this.toys = catalog.props.map((def) => ({
      def,
      mode: isPhysical(def) ? 'free' : 'home',
      holder: null,
      body: homeBody(def, 0, catalog),
      lastN: 0,
      loose: null,
      steer: 0,
      jumps: 0,
      dirty: false,
      lastSentAt: -Infinity,
      ignoreSelfUntil: -Infinity,
      sentSteer: 0,
      sentSteerAt: -Infinity,
    }))
  }

  setSender(sender: Sender | null): void {
    this.sender = sender
  }

  private send(frame: PropFrame): void {
    if (this.sender !== null) this.sender(frame)
  }

  /** The toy the local player holds, or -1. */
  held(): number {
    return this.selfHeld
  }

  /* ------------------------------------------------------------ time --- */

  /**
   * Run the world forward to server time `now` (ms). Returns the impacts
   * worth a sound (shared array, valid until the next call).
   */
  advance(now: number): readonly ToyNote[] {
    this.notes.length = 0
    for (const toy of this.toys) {
      if (toy.mode === 'free' && toy.body !== null && toy.body.awake && isPhysical(toy.def)) {
        advanceBody(toy.body, toy.def.spec, this.catalog.env, now, stepNote)
        if (stepNote.bounce > 1.5 || stepNote.splash > 1.2) {
          this.notes.push({ index: toy.def.index, bounce: stepNote.bounce, splash: stepNote.splash, kick: 0 })
        }
      } else if (toy.mode === 'loose' && toy.loose !== null && now - toy.loose.n >= BALLOON_RESPAWN_MS) {
        toy.mode = 'home'
        toy.loose = null
        toy.jumps++
      }
    }
    return this.notes
  }

  /** A ball or duck's position at `now`, drift included. */
  position(index: number, now: number, out: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
    const toy = this.toys[index]
    const def = toy.def
    if (toy.body === null || !isPhysical(def)) return out
    effectivePosition(toy.body, def.spec, this.catalog.env, def.phase, now, out)
    if (toy.body.awake) {
      // Between steps: run the last step's velocity on to `now`.
      const ahead = Math.max(0, Math.min(40, now - toy.body.t)) / 1000
      out.x += toy.body.vx * ahead
      out.y += toy.body.vy * ahead
      out.z += toy.body.vz * ahead
      const floor = this.catalog.env.floorY(out.x, out.z) + def.spec.r
      if (out.y < floor) out.y = floor
    }
    return out
  }

  /** A loose balloon's centre at `now`. */
  loosePosition(index: number, now: number, out: { x: number; y: number; z: number }): { x: number; y: number; z: number } | null {
    const l = this.toys[index].loose
    if (l === null) return null
    return balloonFlight(l.x, l.y, l.z, l.vx, l.vy, l.vz, l.n, now - l.n, out)
  }

  /* ---------------------------------------------------- remote events --- */

  /** Apply one frame from the room. Returns true if it changed anything. */
  receive(frame: PropFrame): boolean {
    const toy = this.toys[frame.i]
    if (toy === undefined) return false
    if (!frame.c) {
      if (toy.holder === SELF && frame.k !== 'h') return false
      if (frame.k === 's' && frame.n < toy.lastN) return false
    }
    this.apply(toy, frame, frame.b ?? 'someone')
    toy.jumps++
    return true
  }

  /** Everything `id` held goes home (they left the room). */
  playerLeft(id: string, now: number): void {
    const n = Math.round(now)
    for (const toy of this.toys) {
      if (toy.holder === id) this.apply(toy, { k: 'r', i: toy.def.index, n }, id)
    }
  }

  private apply(toy: ToyState, f: PropFrame, by: string): void {
    const def = toy.def
    const wasSelf = toy.holder === SELF
    toy.lastN = Math.max(toy.lastN, f.n)
    switch (f.k) {
      case 'h':
        toy.mode = 'held'
        toy.holder = by
        toy.dirty = false
        if (def.kind === 'kite') toy.steer = 0
        break
      case 's': {
        toy.holder = null
        const p = f.p ?? [0, 0, 0]
        const v = f.v ?? [0, 0, 0]
        if (toy.body !== null) {
          toy.mode = 'free'
          const b = toy.body
          b.x = p[0]
          b.y = p[1]
          b.z = p[2]
          b.vx = v[0]
          b.vy = v[1]
          b.vz = v[2]
          wake(b, f.n)
        } else if (def.kind === 'balloon') {
          toy.mode = 'loose'
          toy.loose = { x: p[0], y: p[1], z: p[2], vx: v[0], vy: v[1], vz: v[2], n: f.n }
        } else {
          toy.mode = 'home'
        }
        break
      }
      case 'r':
        toy.holder = null
        toy.loose = null
        toy.dirty = false
        if (isPhysical(def)) {
          toy.mode = 'free'
          toy.body = homeBody(def, f.n, this.catalog)
        } else toy.mode = 'home'
        break
      case 'w':
        if (toy.mode === 'held') toy.steer = Math.max(-1, Math.min(1, (f.a ?? 0) / 100))
        break
    }
    if (wasSelf && toy.holder !== SELF && this.selfHeld === def.index) this.selfHeld = -1
  }

  /* ----------------------------------------------------- local actions --- */

  /** Can the local player take toy `index` now? */
  canTake(index: number): boolean {
    const toy = this.toys[index]
    if (toy === undefined || this.selfHeld !== -1) return false
    if (toy.mode === 'held') return false
    return true
  }

  /** The local player picks up / unties / takes the line of toy `index`. */
  take(index: number, now: number): boolean {
    if (!this.canTake(index)) return false
    const toy = this.toys[index]
    const n = Math.round(now)
    this.apply(toy, { k: 'h', i: index, n }, SELF)
    this.selfHeld = index
    this.send({ k: 'h', i: index, n })
    return true
  }

  /**
   * Let go of what the local player holds, at `from` with velocity `v`: a
   * throw, a gentle put-down, or a balloon released. A kite goes home.
   */
  letGo(from: { x: number; y: number; z: number }, v: { vx: number; vy: number; vz: number }, now: number): number {
    const index = this.selfHeld
    if (index === -1) return -1
    const toy = this.toys[index]
    const n = Math.round(now)
    if (toy.def.kind === 'kite') {
      this.apply(toy, { k: 'r', i: index, n }, SELF)
      this.send({ k: 'r', i: index, n })
    } else {
      let p: Vec3 = [quantise(from.x), quantise(from.y), quantise(from.z)]
      const vel: Vec3 = [quantise(v.vx), quantise(v.vy), quantise(v.vz)]
      if (toy.def.kind !== 'balloon') {
        // Never let go inside a wall (a throw from beside the rope).
        scratch.x = p[0]
        scratch.y = p[1]
        scratch.z = p[2]
        keepInsideQuantised(scratch, isPhysical(toy.def) ? toy.def.spec.r : 0.2, this)
        p = [scratch.x, scratch.y, scratch.z]
      }
      const frame: PropFrame = { k: 's', i: index, n, p, v: vel }
      this.apply(toy, frame, SELF)
      toy.ignoreSelfUntil = now + SELF_IGNORE_MS
      this.send(frame)
    }
    this.selfHeld = -1
    toy.jumps++
    return index
  }

  /** Steer the kite the local player flies, -1..1. Sent now and then. */
  steer(value: number, now: number): void {
    const index = this.selfHeld
    if (index === -1) return
    const toy = this.toys[index]
    if (toy.def.kind !== 'kite') return
    toy.steer = Math.max(-1, Math.min(1, value))
    if (Math.abs(toy.steer - toy.sentSteer) > 0.06 && now - toy.sentSteerAt >= STEER_SEND_MS) {
      toy.sentSteer = toy.steer
      toy.sentSteerAt = now
      this.send({ k: 'w', i: index, n: Math.round(now), a: toy.steer * 100 })
    }
  }

  /**
   * The local player's body against every free ball and duck. Kicked toys
   * wake, and go out (throttled) through `flush`. Returns impacts worth a sound.
   */
  touch(w: Walker, now: number): readonly ToyNote[] {
    this.notes.length = 0
    for (const toy of this.toys) {
      if (toy.mode !== 'free' || toy.body === null || !isPhysical(toy.def)) continue
      if (now < toy.ignoreSelfUntil) continue
      const def = toy.def
      const b = toy.body
      effectivePosition(b, def.spec, this.catalog.env, def.phase, now, scratch)
      const reach = w.r + def.spec.r
      const dx = scratch.x - w.x
      const dz = scratch.z - w.z
      if (dx * dx + dz * dz >= reach * reach) continue
      if (scratch.y + def.spec.r < w.y || scratch.y - def.spec.r > w.y + w.h) continue
      if (!b.awake) {
        b.x = scratch.x
        b.y = scratch.y
        b.z = scratch.z
        wake(b, Math.floor(now))
      }
      const closing = kickBody(b, def.spec, this.catalog.env, w)
      // Pushed out but not struck: still a change the room must see.
      b.wokeAt = b.t
      b.still = 0
      toy.dirty = true
      if (closing > 0.8) this.notes.push({ index: def.index, bounce: 0, splash: 0, kick: closing })
    }
    return this.notes
  }

  /** Send the state of toys kicked since their last send. Call every frame. */
  flush(now: number): void {
    for (const toy of this.toys) {
      if (!toy.dirty || toy.body === null) continue
      if (now - toy.lastSentAt < KICK_SEND_MS) continue
      const b = toy.body
      // Quantise our own state first: the room replays exactly these numbers.
      b.x = quantise(b.x)
      b.y = quantise(b.y)
      b.z = quantise(b.z)
      b.vx = quantise(b.vx)
      b.vy = quantise(b.vy)
      b.vz = quantise(b.vz)
      if (!b.awake) wake(b, b.t)
      const n = b.t
      toy.lastN = Math.max(toy.lastN, n)
      toy.dirty = false
      toy.lastSentAt = now
      this.send({ k: 's', i: toy.def.index, n, p: [b.x, b.y, b.z], v: [b.vx, b.vy, b.vz] })
    }
  }

  /**
   * The nearest toy the local player could take from (x, y, z) feet, within
   * `reach` metres, or -1. Balloons are taken at their post; kites at their
   * stake.
   */
  nearest(x: number, y: number, z: number, reach: number, now: number): { index: number; distance: number; x: number; z: number } {
    let best = -1
    let bestD = Infinity
    let bestX = 0
    let bestZ = 0
    for (const toy of this.toys) {
      if (toy.mode === 'held') continue
      const def = toy.def
      let px: number
      let pz: number
      if (isPhysical(def)) {
        this.position(def.index, now, scratch)
        if (scratch.y < y - 1.2 || scratch.y > y + 2.4) continue
        px = scratch.x
        pz = scratch.z
      } else if (def.kind === 'balloon') {
        if (toy.mode === 'loose') {
          const p = this.loosePosition(def.index, now, scratch)
          if (p === null || p.y > y + 2.8) continue
          px = p.x
          pz = p.z
        } else {
          px = def.tie.x
          pz = def.tie.z
        }
      } else {
        px = def.anchor.x
        pz = def.anchor.z
      }
      const d = Math.hypot(px - x, pz - z)
      if (d <= reach && d < bestD) {
        bestD = d
        best = def.index
        bestX = px
        bestZ = pz
      }
    }
    return { index: best, distance: bestD, x: bestX, z: bestZ }
  }

  /** For tests and the debug handle: send a toy home now, locally only. */
  resetToy(index: number, n: number): void {
    const toy = this.toys[index]
    if (toy !== undefined) this.apply(toy, { k: 'r', i: index, n }, 'reset')
  }

  /** Put a ball or duck to sleep where it is (tests). */
  settle(index: number): void {
    const toy = this.toys[index]
    if (toy?.body && isPhysical(toy.def)) sleep(toy.body, toy.def.spec, this.catalog.env)
  }

  /** The environment, for the walls check on a let-go. */
  get env() {
    return this.catalog.env
  }
}

function keepInsideQuantised(p: { x: number; y: number; z: number }, r: number, world: ToyWorld): void {
  keepInside(p, r, world.env, null)
  const floor = world.env.floorY(p.x, p.z) + r
  if (p.y < floor) p.y = floor
  p.x = quantise(p.x)
  p.y = quantise(p.y)
  p.z = quantise(p.z)
}
