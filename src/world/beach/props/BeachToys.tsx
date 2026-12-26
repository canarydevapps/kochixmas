/**
 * THE BEACH TOYS, live: beach balls and rubber ducks you can kick, push, pick
 * up and throw; balloons you can untie, carry and let go; kites you can take
 * the line of and fly. Shared with everyone in the room.
 *
 * CONTROLS
 *   walk / run into a ball or duck     it is kicked or pushed aside
 *   E, or tap the pill, near a toy     pick it up / untie a balloon / fly a kite
 *   click (tap) a ball, duck, balloon  the same, from up to CLICK_REACH away
 *   holding: click, tap, E or the pill throw it where the camera looks
 *                                      (a balloon is let go, a kite let go)
 *   holding: G                         put it down gently at your feet
 *   flying a kite: look left / right   steer it across the wind
 *
 * The state is `world.ts` (one module singleton, `net.ts`); this file only
 * reads it, feeds it the local player's body and input, and draws it in six
 * instanced draw calls (`meshes.ts`). Per frame: the awake toys' fixed steps,
 * one capsule test per ball/duck against the player, and the instance
 * matrices -- and nothing at all but a cheap redraw every few frames while the
 * player is far from the beach.
 */

import { useFrame, useThree } from '@react-three/fiber'
import { memo, useEffect, useMemo } from 'react'
import { Euler, Matrix4, Quaternion, Raycaster, Vector2, Vector3, type InstancedMesh } from 'three'

import { serverNow } from '../../../net/serverClock'
import { heldFood, putFoodAway, subscribeHeld } from '../../food/held'
import { localPose } from '../../../player/localPose'
import { registerInteraction, type Interaction } from '../../interact/registry'
import { surfaceHeightAt, waterDatum } from '../../marine/water'
import { LOCAL_BODY, addBodyListener, placedBody, rightHandFrame, type HandFrame, type PlacedBody } from '../../people/handBone'
import { beachHeightAt, inBeachFootprint } from '../plan'
import { isPhysical, type BalloonDef, type BallDef, type DuckDef, type KiteDef, type PropDef } from './catalog'
import { buildToyMeshes, disposeToyMeshes, KITE_LINE_SEGMENTS } from './meshes'
import { beachToys } from './net'
import {
  BALLOON_AWAY_MS,
  DOWNWIND,
  KITE_STEER,
  floatY,
  kiteElevation,
  kitePosition,
  throwVelocity,
  windAt,
  type Walker,
} from './physics'
import { playBonk, playSplash, playSqueak } from './sounds'
import { SELF, type ToyWorld } from './world'

/** Pick up from this far (E / the pill), metres. */
export const TAKE_REACH = 2.2
/** Click a toy from this far, metres. */
export const CLICK_REACH = 3.4
/** A held toy is let go when its holder wanders this far off the beach, metres. */
const LEASH = 14
/** Past this distance from the beach the layer only redraws now and then. */
const FAR = 150
/** A body not drawn for this long has nothing in its hands, ms. */
const STALE_MS = 250
/** Largest swell a floating toy follows, metres either way. */
const MAX_HEAVE = 0.35
/** A held balloon's string, metres. */
const BALLOON_STRING = 1.15
/** Line length while somebody flies a kite, metres (at most). */
const FLOWN_LINE = 26
/** Sounds are heard this close, metres. */
const EARSHOT = 30

type Anchor = {
  /** Right palm. */
  hx: number
  hy: number
  hz: number
  /** Out of the palm. */
  nx: number
  ny: number
  nz: number
  /** In front of the chest. */
  cx: number
  cy: number
  cz: number
  /** Facing, ground plane. */
  fx: number
  fz: number
  /** Feet. */
  y: number
  at: number
}

type View = {
  drawn: Vector3
  has: boolean
  off: Vector3
  jumps: number
  quat: Quaternion
  yaw: number
  vel: Vector3
  /** Held balloon sim. */
  sim: Vector3
  simV: Vector3
  simOn: boolean
  /** Kite: smoothed position and steer. */
  kite: Vector3
  kiteOn: boolean
  steer: number
}

const LABEL_TAKE: Record<PropDef['kind'], string> = {
  ball: 'Pick up the beach ball',
  duck: 'Pick up the rubber duck',
  balloon: 'Untie a balloon',
  kite: 'Fly the kite',
}
const LABEL_HELD: Record<PropDef['kind'], string> = {
  ball: 'Throw the beach ball (click) · G to put it down',
  duck: 'Toss the rubber duck (click) · G to put it down',
  balloon: 'Let the balloon go',
  kite: 'Let go of the kite · look left or right to steer',
}

/* ------------------------------------------------------------ scratch --- */

const m4 = new Matrix4()
const q = new Quaternion()
const q2 = new Quaternion()
const e = new Euler(0, 0, 0, 'YXZ')
const v1 = new Vector3()
const v2 = new Vector3()
const v3 = new Vector3()
const axis = new Vector3()
const scale = new Vector3()
const UP = new Vector3(0, 1, 0)
const HIDDEN = new Matrix4().makeScale(0, 0, 0)
const hand: HandFrame = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, fx: 0, fz: 1 }
const pos = { x: 0, y: 0, z: 0 }
const wind = { x: 0, z: 0 }
const basis = new Matrix4()
const v4 = new Vector3()
const v5 = new Vector3()

/** The same angle in [-PI, PI]. Arithmetic, not a loop: its cost must not depend on `a`. */
export function wrapAngle(a: number): number {
  return a - Math.round(a / (Math.PI * 2)) * Math.PI * 2
}

/** Longest step the toys are ever drawn for, seconds. */
const MAX_STEP = 1

/**
 * The step to draw the toys for. Far away they redraw only now and then, so it
 * is the time since the last draw. There is no last draw on the first frame
 * (`lastMs` 0): measuring from 1970 once spun every duck millions of turns.
 */
export function toyStep(near: boolean, dt: number, nowMs: number, lastMs: number): number {
  if (near || lastMs === 0) return dt
  return Math.min(MAX_STEP, Math.max(dt, (nowMs - lastMs) / 1000))
}

/** Body -> world through the crowd group's matrix (column-major). */
function toWorld(el: ArrayLike<number>, x: number, y: number, z: number, out: Vector3): Vector3 {
  return out.set(
    el[0] * x + el[4] * y + el[8] * z + el[12],
    el[1] * x + el[5] * y + el[9] * z + el[13],
    el[2] * x + el[6] * y + el[10] * z + el[14],
  )
}

function anchorFromBody(body: PlacedBody, out: Anchor): void {
  const height = body.scale * body.avatar.height
  const fx = Math.sin(body.yaw)
  const fz = Math.cos(body.yaw)
  const el = body.frame.matrixWorld.elements
  toWorld(el, body.x + fx * 0.3, body.y + height * 0.6, body.z + fz * 0.3, v1)
  out.cx = v1.x
  out.cy = v1.y
  out.cz = v1.z
  toWorld(el, body.x, body.y, body.z, v2)
  out.y = v2.y
  if (rightHandFrame(body, hand)) {
    out.hx = hand.x
    out.hy = hand.y
    out.hz = hand.z
    out.nx = hand.nx
    out.ny = hand.ny
    out.nz = hand.nz
    out.fx = hand.fx
    out.fz = hand.fz
  } else {
    out.hx = v1.x + fz * 0.2
    out.hy = v1.y - 0.15
    out.hz = v1.z - fx * 0.2
    out.nx = fx
    out.ny = 0
    out.nz = fz
    out.fx = fx
    out.fz = fz
  }
  out.at = performance.now()
}

/** The local player with no drawn body (the code-built stand-in). */
function anchorFromPose(out: Anchor): void {
  const fx = -Math.sin(localPose.heading)
  const fz = -Math.cos(localPose.heading)
  const feet = beachHeightAt(localPose.x, localPose.z) ?? 0
  out.y = feet
  out.cx = localPose.x + fx * 0.3
  out.cy = feet + 1.05
  out.cz = localPose.z + fz * 0.3
  out.hx = out.cx + fz * 0.22
  out.hy = out.cy - 0.15
  out.hz = out.cz - fx * 0.22
  out.nx = fx
  out.ny = 0
  out.nz = fz
  out.fx = fx
  out.fz = fz
  out.at = performance.now()
}

function newAnchor(): Anchor {
  return { hx: 0, hy: 0, hz: 0, nx: 0, ny: 0, nz: 1, cx: 0, cy: 0, cz: 0, fx: 0, fz: 1, y: 0, at: -Infinity }
}

/** Instance matrix for a string from `a` to `b`. */
function stringMatrix(a: Vector3, b: Vector3, width: number, out: Matrix4): Matrix4 {
  v3.subVectors(b, a)
  const len = v3.length()
  if (len < 1e-4) return out.copy(HIDDEN)
  q2.setFromUnitVectors(UP, v3.multiplyScalar(1 / len))
  return out.compose(a, q2, scale.set(width, len, width))
}

/* ---------------------------------------------------------- the layer --- */

export class ToyLayer {
  readonly world: ToyWorld
  readonly meshes = buildToyMeshes(beachToys().catalog)
  readonly views: View[]
  private readonly physical: (BallDef | DuckDef)[]
  readonly anchors = new Map<string, Anchor>()
  readonly holders = new Set<string>()
  readonly spot: Interaction
  private spotTarget = -1
  private readonly walker: Walker = { x: 0, y: 0, z: 0, vx: 0, vz: 0, r: 0.32, h: 1.75 }
  private prevX = NaN
  private prevZ = NaN
  private frameNo = 0
  private lastNow = 0
  private lastT = 0
  /** Camera aim, for throws and kite steering. */
  readonly aim = new Vector3(0, 0, -1)
  private readonly raycaster = new Raycaster()

  constructor(world: ToyWorld) {
    this.world = world
    this.physical = [...world.catalog.balls, ...world.catalog.ducks]
    this.views = world.toys.map((toy) => ({
      drawn: new Vector3(),
      has: false,
      off: new Vector3(),
      jumps: toy.jumps,
      quat: new Quaternion().setFromEuler(
        e.set(0.3, toy.def.kind === 'ball' ? toy.def.spin : 0, 0.2),
      ),
      yaw: toy.def.kind === 'duck' ? toy.def.yaw : 0,
      vel: new Vector3(),
      sim: new Vector3(),
      simV: new Vector3(),
      simOn: false,
      kite: new Vector3(),
      kiteOn: false,
      steer: 0,
    }))
    this.spot = {
      id: 'beach-toys',
      x: 0,
      z: 0,
      radius: 0,
      label: '',
      enabled: false,
      priority: 1,
      onUse: () => this.use(),
    }
  }

  /* --------------------------------------------------------- anchors --- */

  /** Called for every body drawn (handBone). Cheap for those holding nothing. */
  readonly onBody = (key: string, body: PlacedBody): void => {
    if (!this.holders.has(key)) return
    let a = this.anchors.get(key)
    if (a === undefined) {
      a = newAnchor()
      this.anchors.set(key, a)
    }
    anchorFromBody(body, a)
    // Move whatever is in these hands in the same frame the hands are drawn.
    for (const toy of this.world.toys) {
      if (toy.holder === key && isPhysical(toy.def)) this.drawHeldPhysical(toy.def, a)
    }
  }

  anchorFor(key: string): Anchor | null {
    const a = this.anchors.get(key)
    const now = performance.now()
    if (a !== undefined && now - a.at < STALE_MS) return a
    if (key === SELF) {
      const body = placedBody(LOCAL_BODY)
      const fresh = this.anchors.get(SELF) ?? newAnchor()
      if (body !== undefined && now - body.at < STALE_MS) anchorFromBody(body, fresh)
      else anchorFromPose(fresh)
      this.anchors.set(SELF, fresh)
      return fresh
    }
    return null
  }

  /* --------------------------------------------------------- actions --- */

  use(): void {
    if (this.world.held() !== -1) this.throwHeld()
    else if (this.spotTarget !== -1) this.take(this.spotTarget)
  }

  take(index: number): boolean {
    const ok = this.world.take(index, serverNow())
    if (ok) {
      // One thing in hand: a toy picked up puts away any food (food/held.ts).
      putFoodAway()
      const kind = this.world.toys[index].def.kind
      if (kind === 'duck') playSqueak(0.8)
      else if (kind === 'ball') playBonk(0.4)
      this.views[index].simOn = false
    }
    return ok
  }

  throwHeld(): void {
    const index = this.world.held()
    if (index === -1) return
    const toy = this.world.toys[index]
    const view = this.views[index]
    const now = serverNow()
    const def = toy.def
    if (isPhysical(def)) {
      const from = view.has ? view.drawn : this.holdPoint(def, this.anchorFor(SELF), v1)
      const v = throwVelocity(this.aim.x, this.aim.y, this.aim.z, def.spec.throwSpeed, this.walker.vx * 0.6, this.walker.vz * 0.6, {
        vx: 0,
        vy: 0,
        vz: 0,
      })
      this.world.letGo(from, v, now)
      if (def.kind === 'duck') playSqueak(1)
      else playBonk(0.7)
    } else if (def.kind === 'balloon') {
      const from = view.simOn ? view.sim : view.drawn
      this.world.letGo(from, { vx: view.simV.x, vy: Math.max(0.3, view.simV.y + 0.3), vz: view.simV.z }, now)
    } else {
      this.world.letGo(pos, { vx: 0, vy: 0, vz: 0 }, now)
    }
  }

  /** G: put it down gently at your feet (a balloon or kite is just let go). */
  putDown(): void {
    const index = this.world.held()
    if (index === -1) return
    const def = this.world.toys[index].def
    if (!isPhysical(def)) {
      this.throwHeld()
      return
    }
    const a = this.anchorFor(SELF)
    if (a === null) return
    const from = { x: localPose.x + a.fx * 0.6, y: a.y + def.spec.r + 0.35, z: localPose.z + a.fz * 0.6 }
    this.world.letGo(from, { vx: a.fx * 0.5, vy: 0.4, vz: a.fz * 0.5 }, serverNow())
    if (def.kind === 'duck') playSqueak(0.5)
  }

  /** A click or tap on the canvas. */
  tap(clientX: number, clientY: number, rect: DOMRect, camera: THREE_Camera): void {
    if (this.world.held() !== -1) {
      this.throwHeld()
      return
    }
    const ndc = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
    this.raycaster.setFromCamera(ndc, camera)
    const m = this.meshes
    const targets: InstancedMesh[] = [m.balls, m.ducks, m.balloons]
    for (const mesh of targets) mesh.boundingSphere = null
    const hits = this.raycaster.intersectObjects(targets, false)
    const cat = this.world.catalog
    for (const hit of hits) {
      if (hit.instanceId === undefined) continue
      let def: PropDef | undefined
      if (hit.object === m.balls) def = cat.balls[hit.instanceId]
      else if (hit.object === m.ducks) def = cat.ducks[hit.instanceId]
      else def = cat.balloons[hit.instanceId]
      if (def === undefined || !this.world.canTake(def.index)) continue
      const view = this.views[def.index]
      const ref = def.kind === 'balloon' && this.world.toys[def.index].mode === 'home' ? def.tie : view.drawn
      if (Math.hypot(ref.x - localPose.x, ref.z - localPose.z) > CLICK_REACH) continue
      this.take(def.index)
      return
    }
  }

  /* ----------------------------------------------------------- frame --- */

  frame(dt: number, t: number, cameraDir: Vector3): void {
    const world = this.world
    const now = serverNow()
    this.lastNow = now
    this.frameNo++
    this.aim.copy(cameraDir)

    const px = localPose.x
    const pz = localPose.z
    const self = world.held()
    const near = inBeachFootprint(px, pz, FAR)
    // Far away: keep the clock, redraw now and then.
    if (!near && self === -1 && this.frameNo % 20 !== 0) return
    const step = toyStep(near, dt, now, this.lastT)
    this.lastT = now

    // Who holds anything, for the body listener.
    this.holders.clear()
    for (const toy of world.toys) if (toy.holder !== null) this.holders.add(toy.holder)

    // The world forward.
    const notes = world.advance(now)
    for (const n of notes) this.sound(n.index, n.bounce, n.splash, 0)

    // The local player's body against the toys.
    const body = placedBody(LOCAL_BODY)
    const fresh = body !== undefined && performance.now() - body.at < STALE_MS
    const w = this.walker
    if (Number.isFinite(this.prevX) && dt > 0) {
      let vx = (px - this.prevX) / dt
      let vz = (pz - this.prevZ) / dt
      // A teleport is not a kick.
      if (Math.hypot(vx, vz) > 14) {
        vx = 0
        vz = 0
      }
      const k = 1 - Math.exp(-dt * 25)
      w.vx += (vx - w.vx) * k
      w.vz += (vz - w.vz) * k
    }
    this.prevX = px
    this.prevZ = pz
    w.x = px
    w.z = pz
    w.y = fresh ? body.y : (beachHeightAt(px, pz) ?? 0)
    if (inBeachFootprint(px, pz, 2)) {
      const kicks = world.touch(w, now)
      for (const n of kicks) this.sound(n.index, 0, 0, n.kick)
    }
    world.flush(now)

    // Holding: steer a kite by looking; too far off the beach lets go.
    if (self !== -1) {
      const kind = world.toys[self].def.kind
      if (kind === 'kite') {
        const look = Math.atan2(cameraDir.z, cameraDir.x)
        world.steer(wrapAngle(look - DOWNWIND) / KITE_STEER, now)
      }
      if (!inBeachFootprint(px, pz, LEASH)) this.throwHeld()
    }

    this.updateSpot(px, w.y, pz, now)
    this.draw(step, t, now)
  }

  private updateSpot(px: number, py: number, pz: number, now: number): void {
    const spot = this.spot
    const self = this.world.held()
    if (self !== -1) {
      spot.x = px
      spot.z = pz
      spot.radius = 4
      spot.priority = 10
      spot.enabled = true
      spot.label = LABEL_HELD[this.world.toys[self].def.kind]
      this.spotTarget = -1
      return
    }
    const near = inBeachFootprint(px, pz, 3) ? this.world.nearest(px, py, pz, TAKE_REACH, now) : null
    if (near === null || near.index === -1) {
      spot.enabled = false
      this.spotTarget = -1
      return
    }
    const toy = this.world.toys[near.index]
    // At the toy itself, so a swim ring or lounger nearer to hand wins fairly.
    spot.x = near.x
    spot.z = near.z
    spot.radius = TAKE_REACH + 0.1
    spot.priority = 0
    spot.enabled = true
    spot.label = toy.def.kind === 'balloon' && toy.mode === 'loose' ? 'Catch the balloon' : LABEL_TAKE[toy.def.kind]
    this.spotTarget = near.index
  }

  private sound(index: number, bounce: number, splash: number, kick: number): void {
    const view = this.views[index]
    if (!view.has) return
    const d = Math.hypot(view.drawn.x - localPose.x, view.drawn.z - localPose.z)
    if (d > EARSHOT) return
    // Proximity: full within 3 m, quieter with distance, silent at EARSHOT.
    const t = Math.min(1, Math.max(0, (d - 3) / (EARSHOT - 3)))
    const near = d <= 3 ? 1 : (3 / d) * (1 - t * t)
    const kind = this.world.toys[index].def.kind
    if (splash > 0) playSplash(Math.min(1, splash / 6) * near)
    if (kind === 'ball' && (kick > 0 || bounce > 0)) playBonk(Math.min(1, (kick + bounce) / 6) * near)
    if (kind === 'duck' && kick > 1.2) playSqueak(Math.min(1, kick / 4) * near)
  }

  /* ------------------------------------------------------------ draw --- */

  private swell(x: number, z: number, t: number): number {
    const s = surfaceHeightAt(x, z, t) - waterDatum().level
    return Number.isFinite(s) ? Math.min(MAX_HEAVE, Math.max(-MAX_HEAVE, s)) : 0
  }

  /** Where a held ball or duck sits in its holder's hands. */
  holdPoint(def: BallDef | DuckDef, a: Anchor | null, out: Vector3): Vector3 {
    if (a === null) return out.set(localPose.x, 1, localPose.z)
    if (def.kind === 'ball') return out.set(a.cx + a.fx * def.spec.r * 0.85, a.cy, a.cz + a.fz * def.spec.r * 0.85)
    const r = def.spec.r * 0.7
    return out.set(a.hx + a.nx * r, a.hy + a.ny * r + 0.04, a.hz + a.nz * r)
  }

  drawHeldPhysical(def: BallDef | DuckDef, a: Anchor): void {
    const view = this.views[def.index]
    const p = this.holdPoint(def, a, v2)
    view.drawn.copy(p)
    view.has = true
    view.off.set(0, 0, 0)
    view.vel.set(0, 0, 0)
    if (def.kind === 'ball') {
      m4.compose(p, view.quat, scale.setScalar(def.spec.r))
      this.meshes.balls.setMatrixAt(def.slot, m4)
      this.meshes.balls.instanceMatrix.needsUpdate = true
    } else {
      view.yaw = Math.atan2(-a.fz, a.fx)
      q.setFromEuler(e.set(0, view.yaw, 0))
      m4.compose(p, q, scale.setScalar(def.scale))
      this.meshes.ducks.setMatrixAt(def.slot, m4)
      this.meshes.ducks.instanceMatrix.needsUpdate = true
    }
  }

  private draw(dt: number, t: number, now: number): void {
    const world = this.world
    const env = world.catalog.env
    const m = this.meshes
    const decay = Math.exp(-dt * 9)

    /* balls and ducks */
    for (const def of this.physical) {
      const toy = world.toys[def.index]
      const view = this.views[def.index]
      const mesh = def.kind === 'ball' ? m.balls : m.ducks
      if (toy.mode === 'held') {
        const a = toy.holder !== null ? this.anchorFor(toy.holder) : null
        if (a === null) mesh.setMatrixAt(def.slot, HIDDEN)
        else this.drawHeldPhysical(def, a)
        view.jumps = toy.jumps
        continue
      }
      world.position(def.index, now, pos)
      v1.set(pos.x, pos.y, pos.z)
      if (toy.jumps !== view.jumps) {
        view.jumps = toy.jumps
        if (view.has) {
          view.off.subVectors(view.drawn, v1)
          if (view.off.lengthSq() > 16) view.off.set(0, 0, 0)
        }
      }
      view.off.multiplyScalar(decay)
      v1.add(view.off)
      // Afloat: ride the local swell, and rock.
      const fy = floatY(env, def.spec)
      const wet = Math.max(0, 1 - Math.abs(v1.y - fy) / (def.spec.r * 0.9))
      if (wet > 0) v1.y += this.swell(v1.x, v1.z, t) * wet
      if (view.has && dt > 0) view.vel.subVectors(v1, view.drawn).multiplyScalar(1 / dt)
      if (view.vel.lengthSq() > 400) view.vel.set(0, 0, 0)
      view.drawn.copy(v1)
      view.has = true
      const hs = Math.hypot(view.vel.x, view.vel.z)
      if (def.kind === 'ball') {
        // Roll: about up x velocity, by distance over radius.
        if (hs > 0.02) {
          axis.set(view.vel.z, 0, -view.vel.x).multiplyScalar(1 / hs)
          q2.setFromAxisAngle(axis, (hs * dt) / def.spec.r)
          view.quat.premultiply(q2)
        }
        m4.compose(v1, view.quat, scale.setScalar(def.spec.r))
        mesh.setMatrixAt(def.slot, m4)
      } else {
        // A duck turns to where it is going, and rocks on the water.
        if (hs > 0.2) {
          const target = Math.atan2(-view.vel.z, view.vel.x)
          view.yaw += wrapAngle(target - view.yaw) * (1 - Math.exp(-dt * 4))
        } else view.yaw += Math.sin(t * 0.23 + def.phase) * 0.05 * dt * wet
        const airborne = v1.y - (env.floorY(v1.x, v1.z) + def.spec.r) > 0.15 && wet === 0
        const pitch = airborne ? Math.atan2(view.vel.y, Math.max(0.5, hs)) * 0.6 : 0
        e.set(
          Math.sin(t * 1.3 + def.phase) * 0.07 * wet,
          view.yaw,
          pitch + Math.cos(t * 1.1 + def.phase * 1.3) * 0.07 * wet,
        )
        q.setFromEuler(e)
        m4.compose(v1, q, scale.setScalar(def.scale))
        mesh.setMatrixAt(def.slot, m4)
      }
    }
    m.balls.instanceMatrix.needsUpdate = true
    m.ducks.instanceMatrix.needsUpdate = true

    /* strings: stakes first, then lines and balloon strings */
    let si = 0
    const cat = world.catalog
    for (const k of cat.kites) {
      v1.set(k.anchor.x, k.anchor.y - 0.5, k.anchor.z)
      v2.set(k.anchor.x, k.anchor.y + 0.03, k.anchor.z)
      m.strings.setMatrixAt(si++, stringMatrix(v1, v2, 0.06, m4))
    }

    /* balloons */
    windAt(now, wind)
    for (const def of cat.balloons) {
      si = this.drawBalloon(def, dt, t, now, si)
    }
    m.balloons.instanceMatrix.needsUpdate = true

    /* kites */
    for (const def of cat.kites) si = this.drawKite(def, dt, t, si)
    m.kitesA.instanceMatrix.needsUpdate = true
    m.kitesB.instanceMatrix.needsUpdate = true

    m.strings.count = Math.max(1, si)
    m.strings.instanceMatrix.needsUpdate = true
  }

  private drawBalloon(def: BalloonDef, dt: number, t: number, now: number, si: number): number {
    const toy = this.world.toys[def.index]
    const view = this.views[def.index]
    const m = this.meshes
    const from = v2
    let hide = false
    if (toy.mode === 'held') {
      const a = toy.holder !== null ? this.anchorFor(toy.holder) : null
      if (a === null) hide = true
      else {
        from.set(a.hx, a.hy, a.hz)
        const L = BALLOON_STRING + def.r
        if (!view.simOn) {
          if (view.has) view.sim.copy(view.drawn)
          else view.sim.set(a.hx, a.hy + L, a.hz)
          view.simV.set(0, 0, 0)
          view.simOn = true
        }
        // Lift, the breeze, drag; then the string holds it.
        const s = view.sim
        const sv = view.simV
        const h = Math.min(dt, 1 / 30)
        sv.x += ((wind.x * 0.5 - sv.x) * 1.4 + Math.sin(t * 1.7 + def.phase) * 0.6) * h
        sv.z += ((wind.z * 0.5 - sv.z) * 1.4 + Math.cos(t * 1.3 + def.phase) * 0.6) * h
        sv.y += (4.5 - sv.y * 1.6) * h
        s.addScaledVector(sv, h)
        v3.subVectors(s, from)
        const d = v3.length()
        if (d > L) {
          v3.multiplyScalar(1 / d)
          s.copy(from).addScaledVector(v3, L)
          const out = sv.dot(v3)
          if (out > 0) sv.addScaledVector(v3, -out)
        }
        v1.copy(s)
      }
    } else {
      view.simOn = false
      if (toy.mode === 'loose') {
        const p = this.world.loosePosition(def.index, now, pos)
        if (p === null || (toy.loose !== null && now - toy.loose.n > BALLOON_AWAY_MS)) hide = true
        else {
          v1.set(p.x, p.y, p.z)
          // The string trails below, blown back a little.
          from.set(p.x + 0.35, p.y - def.r * 1.2 - BALLOON_STRING, p.z)
        }
      } else {
        // Tied: sway about the knot, leaning down-wind.
        e.set(Math.sin(t * 0.8 + def.phase) * 0.1, 0, 0.12 + Math.sin(t * 0.6 + def.phase * 1.3) * 0.1)
        q.setFromEuler(e)
        v1.set(def.offset.x, def.offset.y, def.offset.z).applyQuaternion(q)
        v1.y += Math.sin(t * 1.1 + def.phase) * 0.04
        v1.add(v3.set(def.tie.x, def.tie.y, def.tie.z))
        from.set(def.tie.x, def.tie.y, def.tie.z)
      }
    }
    if (hide) {
      m.balloons.setMatrixAt(def.slot, HIDDEN)
      view.has = false
      return si
    }
    view.drawn.copy(v1)
    view.has = true
    // Tilt along the string.
    v3.subVectors(v1, from).normalize()
    q.setFromUnitVectors(UP, v3)
    m4.compose(v1, q, scale.setScalar(def.r))
    m.balloons.setMatrixAt(def.slot, m4)
    // String from the knot to the hand / post.
    v3.copy(v1).addScaledVector(v4.copy(UP).applyQuaternion(q), -def.r * 1.3)
    m.strings.setMatrixAt(si++, stringMatrix(from, v3, 0.012, m4))
    return si
  }

  private drawKite(def: KiteDef, dt: number, t: number, si: number): number {
    const toy = this.world.toys[def.index]
    const view = this.views[def.index]
    const m = this.meshes
    const anchor = v2
    let length = def.length
    let az = def.az
    let el = def.el
    if (toy.mode === 'held') {
      const a = toy.holder !== null ? this.anchorFor(toy.holder) : null
      if (a === null) {
        m.kitesA.setMatrixAt(def.slot, HIDDEN)
        m.kitesB.setMatrixAt(def.slot, HIDDEN)
        view.kiteOn = false
        return si
      }
      anchor.set(a.hx, a.hy, a.hz)
      view.steer += (toy.steer - view.steer) * (1 - Math.exp(-dt * 2.5))
      length = Math.min(def.length, FLOWN_LINE)
      az = DOWNWIND + view.steer * KITE_STEER
      el = kiteElevation(view.steer)
    } else {
      anchor.set(def.anchor.x, def.anchor.y, def.anchor.z)
      view.steer += (0 - view.steer) * (1 - Math.exp(-dt * 2.5))
    }
    kitePosition(anchor.x, anchor.y, anchor.z, length, az, el, t, def.phase, pos)
    if (!view.kiteOn) {
      view.kite.set(pos.x, pos.y, pos.z)
      view.kiteOn = true
    } else view.kite.lerp(v1.set(pos.x, pos.y, pos.z), 1 - Math.exp(-dt * 2))
    const k = view.kite
    // The sail faces its flyer, top up, rolled by the steer and the gusts.
    const f = v3.subVectors(anchor, k).normalize()
    const y = v1.copy(UP).addScaledVector(f, -UP.dot(f)).normalize()
    const x = axis.crossVectors(y, f).normalize()
    basis.makeBasis(x, y, f)
    q.setFromRotationMatrix(basis)
    q2.setFromAxisAngle(f, view.steer * 0.5 + Math.sin(t * 0.9 + def.phase) * 0.15)
    q.premultiply(q2)
    m4.compose(k, q, scale.setScalar(def.size))
    m.kitesA.setMatrixAt(def.slot, m4)
    m.kitesB.setMatrixAt(def.slot, m4)
    // The line, sagging, in segments.
    const L = anchor.distanceTo(k)
    const sag = 0.04 * L
    const prev = v1.copy(anchor)
    const next = v5
    for (let i = 1; i <= KITE_LINE_SEGMENTS; i++) {
      const s = i / KITE_LINE_SEGMENTS
      next.lerpVectors(anchor, k, s)
      next.y -= sag * Math.sin(Math.PI * s)
      m.strings.setMatrixAt(si++, stringMatrix(prev, next, 0.02, m4))
      prev.copy(next)
    }
    return si
  }

  setNight(night: number): void {
    const n = Math.min(1, Math.max(0, night)) * 0.22
    this.meshes.materials.painted.emissive.setRGB(n, n, n)
    this.meshes.materials.tinted.emissive.setRGB(n, n, n)
  }

  dispose(): void {
    disposeToyMeshes(this.meshes)
  }

  /** For the debug handle and tests. */
  get serverTime(): number {
    return this.lastNow
  }
}

type THREE_Camera = Parameters<Raycaster['setFromCamera']>[1]

/* ------------------------------------------------------- the component --- */

export type BeachToysProps = {
  /** 0 by day, 1 at full night. */
  night?: number
}

function BeachToys({ night = 0 }: BeachToysProps) {
  const camera = useThree((s) => s.camera)
  const gl = useThree((s) => s.gl)
  const layer = useMemo(() => new ToyLayer(beachToys()), [])

  useEffect(() => () => layer.dispose(), [layer])
  useEffect(() => layer.setNight(night), [layer, night])
  useEffect(() => addBodyListener(layer.onBody), [layer])
  useEffect(() => registerInteraction(layer.spot), [layer])
  // One thing in hand: food taken while carrying a toy puts the toy down.
  useEffect(
    () =>
      subscribeHeld(() => {
        if (heldFood().item !== null && layer.world.held() !== -1) layer.putDown()
      }),
    [layer],
  )

  // Debug handle, dev only: window.__beachToys.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const w = window as unknown as Record<string, unknown>
    w.__beachToys = layer
    return () => {
      if (w.__beachToys === layer) delete w.__beachToys
    }
  }, [layer])

  // Clicks and taps on the canvas (a short press that did not drag the camera).
  useEffect(() => {
    const canvas = gl.domElement
    let downId: number | null = null
    let downX = 0
    let downY = 0
    let downAt = 0
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || downId !== null) return
      downId = event.pointerId
      downX = event.clientX
      downY = event.clientY
      downAt = performance.now()
    }
    const onUp = (event: PointerEvent) => {
      if (event.pointerId !== downId) return
      downId = null
      if (performance.now() - downAt > 350) return
      if (Math.hypot(event.clientX - downX, event.clientY - downY) > 8) return
      if (!inBeachFootprint(localPose.x, localPose.z, 4) && layer.world.held() === -1) return
      layer.tap(event.clientX, event.clientY, canvas.getBoundingClientRect(), camera)
    }
    const onCancel = (event: PointerEvent) => {
      if (event.pointerId === downId) downId = null
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'KeyG' || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target
      if (target instanceof HTMLElement) {
        const tag = target.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return
      }
      if (layer.world.held() === -1) return
      layer.putDown()
      event.preventDefault()
    }
    canvas.addEventListener('pointerdown', onDown)
    canvas.addEventListener('pointerup', onUp)
    canvas.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKey)
    return () => {
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointerup', onUp)
      canvas.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKey)
    }
  }, [gl, camera, layer])

  const dir = useMemo(() => new Vector3(), [])
  useFrame(({ clock }, delta) => {
    camera.getWorldDirection(dir)
    layer.frame(Math.min(0.1, delta), clock.elapsedTime, dir)
  })

  return (
    <group name="beach-toys">
      {layer.meshes.all.map((mesh) => (
        <primitive key={mesh.name} object={mesh} />
      ))}
    </group>
  )
}

export default memo(BeachToys)
