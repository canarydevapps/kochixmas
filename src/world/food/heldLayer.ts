/**
 * Everything anybody is holding, drawn in the right hand.
 *
 * Each HELD MODEL (models.ts) is two InstancedMeshes sharing ONE material: its
 * base (the cone, the glass) and its food (the scoop, the tea). Fifty people
 * holding ice cream cones is two draw calls; a model nobody holds is hidden and
 * costs nothing. Each holder keeps a SLOT in their model's pair for as long as
 * they hold it, and the food instance is tinted with the item's flavour.
 *
 * Over the two minutes an item lasts, its food part shrinks a step with every
 * bite (held.ts `remainingShare`), about its anchor: the scoop sinks into the
 * cone, the tea goes down the glass. Everyone computes that from the same "taken
 * this long ago" (foodNet.ts), so a remote cone is as eaten as its owner's.
 *
 * The arm: this layer answers `carryFor` (people/carryClips.ts) for every body,
 * so a holder walks, runs, stands and sits with the right arm up holding the
 * item, and raises it to the mouth for each bite.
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
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  MeshLambertMaterial,
} from 'three'
import type { FoodId } from '../../net/protocol'
import {
  LOCAL_BODY,
  onBodyPlaced,
  placedBody,
  rightHandFrame,
  type HandFrame,
  type PlacedBody,
} from '../people/handBone'
import { HOLD_SOURCE, NOT_CARRYING, setCarryResolver } from '../people/carryClips'
import { biteAmount, heldFood, heldSeconds, remainingShare, tickHeld } from './held'
import { BITE_EVERY, FOOD, HELD_MODELS, holdSeconds, type HeldModel } from './menu'
import { MODELS, buildModelGeometry } from './models'
import { forEachRemoteFood, remoteFoodSince, remoteFoodVersion } from './foodNet'

/** The clip whose arm a holder carries with (people/carryClips.ts). */
export const HOLD_CLIP = HOLD_SOURCE.clip
/** A body not drawn for this long has its item hidden, ms. */
const STALE_MS = 120
/** Grow in over this long after taking it, and fade away at the end, seconds. */
const APPEAR_SECONDS = 0.3
/** How far the item tips towards the face at the top of a bite, radians. */
const BITE_TILT = 0.35

type Pair = { base: InstancedMesh; food: InstancedMesh }

type Holder = {
  key: string
  item: FoodId
  model: HeldModel
  slot: number
  /** When it was taken, ms on the performance clock. */
  since: number
  /** Seconds added to the bite clock, so a crowd does not bite in unison. */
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

const tint = new Color()

export class HeldFoodLayer {
  readonly group = new Group()
  readonly capacity: number
  private readonly material: MeshLambertMaterial
  private readonly pairs = new Map<HeldModel, Pair>()
  private readonly free = new Map<HeldModel, number[]>()
  private readonly used = new Map<HeldModel, number>()
  private readonly holders = new Map<string, Holder>()
  private readonly hand: HandFrame = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, fx: 0, fz: 1 }
  /** The one mesh kept visible while nobody holds anything (see constructor). */
  private readonly warm: InstancedMesh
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
    for (const model of HELD_MODELS) {
      const geometry = buildModelGeometry(model)
      const pair: Pair = {
        base: this.makeMesh(geometry.base, `food:${model}:base`),
        food: this.makeMesh(geometry.food, `food:${model}:food`),
      }
      this.pairs.set(model, pair)
      this.free.set(model, [])
      this.used.set(model, 0)
    }
    // Every mesh has the same material AND an instance colour from the start,
    // so they all share one program. Keeping ONE of them visible (with nothing
    // to draw) lets the shader warm-up compile that program with the world,
    // instead of the first ice cream anyone takes compiling it mid-frame.
    this.warm = (this.pairs.get(HELD_MODELS[0]) as Pair).base
    this.warm.visible = true
  }

  private makeMesh(geometry: InstancedMesh['geometry'], name: string): InstancedMesh {
    const mesh = new InstancedMesh(geometry, this.material, this.capacity)
    mesh.name = name
    mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    mesh.instanceMatrix.array.fill(0)
    mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(this.capacity * 3).fill(1), 3)
    mesh.count = 0
    mesh.visible = false
    // Instances are placed far from the mesh origin, in hands all over the map.
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    this.group.add(mesh)
    return mesh
  }

  /** Start listening for bodies and answering what each hand is doing. */
  attach(): void {
    this.unsubscribe.push(onBodyPlaced(this.onPlaced))
    this.unsubscribe.push(setCarryResolver(this.carry))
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

  /** Seconds since `key` took what they hold, or -1. */
  heldFor(key: string, now: number): number {
    const holder = this.holders.get(key)
    if (holder === undefined) return -1
    return key === LOCAL_BODY ? heldSeconds(now) : Math.max(0, (now - holder.since) / 1000)
  }

  dispose(): void {
    for (const off of this.unsubscribe) off()
    this.unsubscribe.length = 0
    for (const pair of this.pairs.values()) {
      pair.base.geometry.dispose()
      pair.food.geometry.dispose()
      pair.base.dispose()
      pair.food.dispose()
    }
    this.material.dispose()
    this.holders.clear()
  }

  /* ------------------------------------------------------------ private */

  /** NOT_CARRYING, or how far up for a bite the hand is (0..1). */
  private readonly carry = (key: string): number => {
    const holder = this.holders.get(key)
    if (holder === undefined) return NOT_CARRYING
    const now = typeof performance !== 'undefined' ? performance.now() : this.now
    const seconds = this.heldFor(key, now)
    // Nothing raised in the last moments, as it fades away.
    if (seconds > holdSeconds(holder.item) - 0.5) return 0
    return biteAmount(seconds + holder.phase)
  }

  private hold(key: string, item: FoodId, since: number, mark: number, phase: number): void {
    const known = this.holders.get(key)
    if (known !== undefined && known.item === item && known.since === since) {
      known.mark = mark
      return
    }
    const model = FOOD[item].model
    if (known !== undefined && known.model === model) {
      // Same model, another flavour or taken afresh: keep the slot, retint.
      known.item = item
      known.since = since
      known.mark = mark
      this.tintSlot(model, known.slot, item)
      return
    }
    if (known !== undefined) {
      this.release(known)
      this.holders.delete(key)
    }
    const slot = this.acquire(model)
    if (slot < 0) return
    this.tintSlot(model, slot, item)
    this.holders.set(key, { key, item, model, slot, since, phase, mark })
  }

  private tintSlot(model: HeldModel, slot: number, item: FoodId): void {
    const food = (this.pairs.get(model) as Pair).food
    tint.set(FOOD[item].flavour)
    const color = food.instanceColor as InstancedBufferAttribute
    color.setXYZ(slot, tint.r, tint.g, tint.b)
    color.needsUpdate = true
  }

  private readonly dropUnmarked = (holder: Holder): void => {
    if (holder.mark === this.syncMark) return
    this.release(holder)
    this.holders.delete(holder.key)
  }

  private readonly hideIfStale = (holder: Holder): void => {
    const body = placedBody(holder.key)
    if (body !== undefined && this.now - body.at <= STALE_MS) return
    this.writeZero(holder.model, holder.slot)
  }

  private acquire(model: HeldModel): number {
    const free = this.free.get(model) as number[]
    const used = this.used.get(model) as number
    let slot: number
    if (free.length > 0) slot = free.pop() as number
    else if (used < this.capacity) {
      slot = used
      this.used.set(model, used + 1)
    } else return -1
    const pair = this.pairs.get(model) as Pair
    const count = this.used.get(model) as number
    pair.base.count = count
    pair.food.count = count
    pair.base.visible = true
    pair.food.visible = true
    this.writeZero(model, slot)
    return slot
  }

  private release(holder: Holder): void {
    this.writeZero(holder.model, holder.slot)
    const free = this.free.get(holder.model) as number[]
    free.push(holder.slot)
    // Everyone gone from this model: shrink it back to nothing so it is skipped.
    if (free.length === this.used.get(holder.model)) {
      free.length = 0
      this.used.set(holder.model, 0)
      const pair = this.pairs.get(holder.model) as Pair
      pair.base.count = 0
      pair.food.count = 0
      pair.base.visible = pair.base === this.warm
      pair.food.visible = false
    }
  }

  private writeZero(model: HeldModel, slot: number): void {
    const pair = this.pairs.get(model) as Pair
    zeroSlot(pair.base, slot)
    zeroSlot(pair.food, slot)
  }

  /** A body was just drawn: if it holds something, put it in the hand. */
  private readonly onPlaced = (key: string, body: PlacedBody): void => {
    const holder = this.holders.get(key)
    if (holder === undefined) return
    const hand = this.hand
    if (!rightHandFrame(body, hand)) {
      this.writeZero(holder.model, holder.slot)
      return
    }
    const seconds = key === LOCAL_BODY ? heldSeconds(body.at) : Math.max(0, (body.at - holder.since) / 1000)
    this.place(holder, hand, seconds + holder.phase, seconds)
  }

  private place(holder: Holder, hand: HandFrame, biteClock: number, seconds: number): void {
    const spec = MODELS[holder.model]
    const grip = spec.grip
    // Up, and how much the palm faces it (1 palm up, 0 arm hanging).
    const palmUp = Math.max(0, hand.ny)
    let ox = hand.nx * grip
    let oy = hand.ny * grip
    let oz = hand.nz * grip
    const reach = spec.flat
    if (reach !== undefined) {
      // On the palm when it faces up; out to the side, pinched, when it hangs.
      const hl = Math.hypot(hand.nx, hand.nz) || 1
      const side = 1 - Math.min(1, palmUp * 1.6)
      ox = ox * (1 - side) - (hand.nx / hl) * reach * side
      oy = oy * (1 - side)
      oz = oz * (1 - side) - (hand.nz / hl) * reach * side
    }

    // A sip or a bite: the arm brings it up (carryClips.ts); the item itself
    // only tips towards the face.
    const total = holdSeconds(holder.item)
    const bite = seconds > total - 0.5 ? 0 : biteAmount(biteClock)
    const tilt = -BITE_TILT * bite
    const fx = hand.fx
    const fz = hand.fz

    // Grow in, fade away at the end.
    const grow = Math.min(1, seconds / APPEAR_SECONDS)
    const fade = Math.min(1, Math.max(0, (total - seconds) / APPEAR_SECONDS))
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
    const tx = hand.x + ox
    const ty = hand.y + oy
    const tz = hand.z + oz

    const pair = this.pairs.get(holder.model) as Pair
    writeMatrix(pair.base, holder.slot, xx * s, 0, xz * s, yx * s, yy * s, yz * s, zx * s, zy * s, zz * s, tx, ty, tz)

    // The food part: at its anchor, shrunk by how much has been eaten.
    const left = remainingShare(seconds, total)
    const [ax, ay, az] = spec.anchor
    const across = spec.shrink === 'level' ? 1 : left
    const sx = s * across
    const sy = s * left
    const sz = s * across
    writeMatrix(
      pair.food,
      holder.slot,
      xx * sx,
      0,
      xz * sx,
      yx * sy,
      yy * sy,
      yz * sy,
      zx * sz,
      zy * sz,
      zz * sz,
      tx + (xx * ax + yx * ay + zx * az) * s,
      ty + (yy * ay + zy * az) * s,
      tz + (xz * ax + yz * ay + zz * az) * s,
    )
  }
}

function zeroSlot(mesh: InstancedMesh, slot: number): void {
  const m = mesh.instanceMatrix.array as Float32Array
  const o = slot * 16
  if (m[o] === 0 && m[o + 5] === 0 && m[o + 10] === 0) return
  m.fill(0, o, o + 16)
  mesh.instanceMatrix.needsUpdate = true
}

/** Column-major: X, Y, Z axes (already scaled), then the translation. */
function writeMatrix(
  mesh: InstancedMesh,
  slot: number,
  xx: number,
  xy: number,
  xz: number,
  yx: number,
  yy: number,
  yz: number,
  zx: number,
  zy: number,
  zz: number,
  tx: number,
  ty: number,
  tz: number,
): void {
  const m = mesh.instanceMatrix.array as Float32Array
  const o = slot * 16
  m[o] = xx
  m[o + 1] = xy
  m[o + 2] = xz
  m[o + 3] = 0
  m[o + 4] = yx
  m[o + 5] = yy
  m[o + 6] = yz
  m[o + 7] = 0
  m[o + 8] = zx
  m[o + 9] = zy
  m[o + 10] = zz
  m[o + 11] = 0
  m[o + 12] = tx
  m[o + 13] = ty
  m[o + 14] = tz
  m[o + 15] = 1
  mesh.instanceMatrix.needsUpdate = true
}
