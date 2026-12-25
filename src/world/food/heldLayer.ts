/**
 * Everything anybody is holding, drawn in the right hand.
 *
 * One InstancedMesh per item type (models.ts): fifty people holding chai is
 * one draw call, and a type nobody holds is hidden and costs nothing. Each
 * holder keeps a SLOT in their item's mesh for as long as they hold it.
 *
 * Bodies are placed by `realPlayer.ts` / `remotePeople.ts`, which report each
 * one to handBone.ts as they draw it. This layer listens there and moves the
 * item in the SAME call, so it is in the hand on the frame the hand is drawn,
 * whatever order the frame callbacks run in. A holder whose body was not drawn
 * this frame (behind the camera, too far, still loading, the code-built body
 * the visitor falls back to) has their item hidden.
 *
 * No allocation per frame: scratch objects only, and Map.forEach with bound
 * callbacks.
 */

import {
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  MeshLambertMaterial,
} from 'three'
import { FOOD_IDS, type FoodId } from '../../net/protocol'
import {
  LOCAL_BODY,
  onBodyPlaced,
  placedBody,
  rightHandFrame,
  setStandClipResolver,
  type HandFrame,
  type PlacedBody,
} from '../people/handBone'
import { biteAmount, heldFood, heldSeconds, tickHeld } from './held'
import { BITE_EVERY, holdSeconds } from './menu'
import { FLAT, GRIP, buildFoodGeometry } from './models'
import { forEachRemoteFood, remoteFoodSince, remoteFoodVersion } from './foodNet'

/** The clip a body plays standing still with something in hand: the right
 *  hand held up in front at chest height, head looking at it. */
export const HOLD_CLIP = 'phone'
/** A body not drawn for this long has its item hidden, ms. */
const STALE_MS = 120
/** Grow in over this long after taking it, and shrink away at the end, seconds. */
const APPEAR_SECONDS = 0.3

type Holder = {
  key: string
  item: FoodId
  slot: number
  /** When it was taken, ms on the performance clock. */
  since: number
  /** Seconds added to the bite clock, so a crowd does not sip in unison. */
  phase: number
  /** Seen in the latest sync, for removing those who are not. */
  mark: number
}

/** A stable 0..BITE_EVERY offset from a player id. */
function phaseOf(key: string): number {
  let h = 2166136261
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (((h >>> 0) % 1000) / 1000) * BITE_EVERY
}

export class HeldFoodLayer {
  readonly group = new Group()
  readonly capacity: number
  private readonly material: MeshLambertMaterial
  private readonly meshes = new Map<FoodId, InstancedMesh>()
  private readonly free = new Map<FoodId, number[]>()
  private readonly used = new Map<FoodId, number>()
  private readonly holders = new Map<string, Holder>()
  private readonly hand: HandFrame = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, fx: 0, fz: 1 }
  private localItem: FoodId | null = null
  private localSince = 0
  private remoteVersion = -1
  private syncMark = 0
  private now = 0
  private readonly unsubscribe: (() => void)[] = []

  constructor(capacity: number) {
    this.capacity = Math.max(1, capacity)
    this.group.name = 'food:held'
    this.material = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide })
    for (const id of FOOD_IDS) {
      const mesh = new InstancedMesh(buildFoodGeometry(id), this.material, this.capacity)
      mesh.name = `food:${id}`
      mesh.instanceMatrix.setUsage(DynamicDrawUsage)
      mesh.instanceMatrix.array.fill(0)
      mesh.count = 0
      mesh.visible = false
      // Instances are placed far from the mesh origin, in hands all over the map.
      mesh.frustumCulled = false
      mesh.matrixAutoUpdate = false
      this.group.add(mesh)
      this.meshes.set(id, mesh)
      this.free.set(id, [])
      this.used.set(id, 0)
    }
  }

  /** Start listening for bodies and answering the stand clip. */
  attach(): void {
    this.unsubscribe.push(onBodyPlaced(this.onPlaced))
    this.unsubscribe.push(setStandClipResolver(this.standClip))
  }

  /** A little glow after dark so a glass is not a black blot under the bulbs. */
  setNight(night: number): void {
    const fill = 0.1 * Math.min(1, Math.max(0, night))
    this.material.emissive.setRGB(fill, fill * 0.85, fill * 0.7)
  }

  /** Who holds what. Cheap when nothing changed; call every frame. */
  sync(now: number): void {
    this.now = now
    tickHeld(now)
    const held = heldFood()
    const version = remoteFoodVersion()
    if (held.item === this.localItem && held.startedAt === this.localSince && version === this.remoteVersion) {
      return
    }
    this.localItem = held.item
    this.localSince = held.startedAt
    this.remoteVersion = version

    const mark = ++this.syncMark
    if (held.item !== null) this.hold(LOCAL_BODY, held.item, held.startedAt, mark, 0)
    forEachRemoteFood((item, id) => this.hold(id, item, remoteFoodSince(id), mark, phaseOf(id)))
    this.holders.forEach(this.dropUnmarked)
  }

  /** Hide the items of anybody whose body was not drawn just now. */
  frame(now: number): void {
    this.now = now
    this.holders.forEach(this.hideIfStale)
  }

  /** Who is holding what, for tests and the debug handle. */
  holding(key: string): FoodId | null {
    return this.holders.get(key)?.item ?? null
  }

  dispose(): void {
    for (const off of this.unsubscribe) off()
    this.unsubscribe.length = 0
    for (const mesh of this.meshes.values()) mesh.geometry.dispose()
    this.material.dispose()
    this.holders.clear()
  }

  /* ------------------------------------------------------------ private */

  private readonly standClip = (key: string): string | null =>
    this.holders.has(key) ? HOLD_CLIP : null

  private hold(key: string, item: FoodId, since: number, mark: number, phase: number): void {
    const known = this.holders.get(key)
    if (known !== undefined && known.item === item && known.since === since) {
      known.mark = mark
      return
    }
    if (known !== undefined) this.release(known)
    const slot = this.acquire(item)
    if (slot < 0) return
    this.holders.set(key, { key, item, slot, since, phase, mark })
  }

  private readonly dropUnmarked = (holder: Holder): void => {
    if (holder.mark === this.syncMark) return
    this.release(holder)
    this.holders.delete(holder.key)
  }

  private readonly hideIfStale = (holder: Holder): void => {
    const body = placedBody(holder.key)
    if (body !== undefined && this.now - body.at <= STALE_MS) return
    this.writeZero(holder.item, holder.slot)
  }

  private acquire(item: FoodId): number {
    const free = this.free.get(item) as number[]
    const used = this.used.get(item) as number
    let slot: number
    if (free.length > 0) slot = free.pop() as number
    else if (used < this.capacity) {
      slot = used
      this.used.set(item, used + 1)
    } else return -1
    const mesh = this.meshes.get(item) as InstancedMesh
    mesh.count = this.used.get(item) as number
    mesh.visible = true
    this.writeZero(item, slot)
    return slot
  }

  private release(holder: Holder): void {
    this.writeZero(holder.item, holder.slot)
    const free = this.free.get(holder.item) as number[]
    free.push(holder.slot)
    // Everyone gone from this type: shrink it back to nothing so it is skipped.
    if (free.length === this.used.get(holder.item)) {
      free.length = 0
      this.used.set(holder.item, 0)
      const mesh = this.meshes.get(holder.item) as InstancedMesh
      mesh.count = 0
      mesh.visible = false
    }
  }

  private writeZero(item: FoodId, slot: number): void {
    const mesh = this.meshes.get(item) as InstancedMesh
    const m = mesh.instanceMatrix.array as Float32Array
    const o = slot * 16
    if (m[o] === 0 && m[o + 5] === 0 && m[o + 10] === 0) return
    m.fill(0, o, o + 16)
    mesh.instanceMatrix.needsUpdate = true
  }

  /** A body was just drawn: if it holds something, put it in the hand. */
  private readonly onPlaced = (key: string, body: PlacedBody): void => {
    const holder = this.holders.get(key)
    if (holder === undefined) return
    const hand = this.hand
    if (!rightHandFrame(body, hand)) {
      this.writeZero(holder.item, holder.slot)
      return
    }
    const seconds =
      key === LOCAL_BODY ? heldSeconds(body.at) : Math.max(0, (body.at - holder.since) / 1000)
    this.place(holder, hand, seconds + holder.phase, seconds)
  }

  private place(holder: Holder, hand: HandFrame, biteClock: number, seconds: number): void {
    const item = holder.item
    // Up, and how much the palm faces it (1 palm up, 0 arm hanging).
    const palmUp = Math.max(0, hand.ny)
    let ox = hand.nx * GRIP[item]
    let oy = hand.ny * GRIP[item]
    let oz = hand.nz * GRIP[item]
    const reach = FLAT[item]
    if (reach !== undefined) {
      // On the palm when it faces up; out to the side, pinched, when it hangs.
      const hl = Math.hypot(hand.nx, hand.nz) || 1
      const side = 1 - Math.min(1, palmUp * 1.6)
      ox = ox * (1 - side) - (hand.nx / hl) * reach * side
      oy = oy * (1 - side)
      oz = oz * (1 - side) - (hand.nz / hl) * reach * side
    }

    // A sip or a bite: the item lifts a little and tips towards the face.
    const bite = biteAmount(biteClock)
    const tilt = -0.45 * bite
    const lift = 0.035 * bite
    const fx = hand.fx
    const fz = hand.fz

    // Grow in, shrink away at the end.
    const grow = Math.min(1, seconds / APPEAR_SECONDS)
    const fade = Math.min(1, Math.max(0, (holdSeconds(item) - seconds) / APPEAR_SECONDS))
    const s = Math.max(0.001, Math.min(grow, fade))

    // Basis: X = up x forward (the holder's left), Y = up tipped by tilt about
    // X, Z = forward tipped the same way.
    const c = Math.cos(tilt)
    const n = Math.sin(tilt)
    const xx = fz
    const xz = -fx
    const yx = fx * n
    const yy = c
    const yz = fz * n
    const zx = fx * c
    const zy = -n
    const zz = fz * c

    const mesh = this.meshes.get(item) as InstancedMesh
    const m = mesh.instanceMatrix.array as Float32Array
    const o = holder.slot * 16
    m[o] = xx * s
    m[o + 1] = 0
    m[o + 2] = xz * s
    m[o + 3] = 0
    m[o + 4] = yx * s
    m[o + 5] = yy * s
    m[o + 6] = yz * s
    m[o + 7] = 0
    m[o + 8] = zx * s
    m[o + 9] = zy * s
    m[o + 10] = zz * s
    m[o + 11] = 0
    m[o + 12] = hand.x + ox - fx * 0.02 * bite
    m[o + 13] = hand.y + oy + lift
    m[o + 14] = hand.z + oz - fz * 0.02 * bite
    m[o + 15] = 1
    mesh.instanceMatrix.needsUpdate = true
  }
}
