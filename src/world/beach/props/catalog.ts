/**
 * Which beach toys exist, where each one lives, and the world they move in --
 * all read off the beach plan (`../plan.ts`), never typed in, so the toys
 * follow the beach when it is widened or re-spread.
 *
 * Every toy has an INDEX, the same on every client (the plan is seeded), which
 * is how the room socket names it: balls first, then ducks, balloons, kites.
 */

import {
  BEACH_BOUNDS,
  BEACH_WATER_Y,
  beachSolids,
  planBeach,
  sandY,
  type BeachPlan,
} from '../plan'
import { BALL_SPEC, DUCK_SPEC, restY, type BodySpec, type Env, type Wall } from './physics'
import { BEACH_PROPS_MAX } from './wire'

export type Vec3 = { x: number; y: number; z: number }

type Base = { index: number; /** Index within its own kind (its instance slot). */ slot: number; phase: number }

export type BallDef = Base & { kind: 'ball'; spec: BodySpec; home: Vec3; spin: number }
export type DuckDef = Base & { kind: 'duck'; spec: BodySpec; home: Vec3; yaw: number; scale: number }
export type BalloonDef = Base & {
  kind: 'balloon'
  /** Which post it is tied to. */
  post: number
  /** The knot on the post, world. */
  tie: Vec3
  /** The balloon's centre relative to the knot, when tied. */
  offset: Vec3
  r: number
  colour: string
}
export type KiteDef = Base & {
  kind: 'kite'
  /** Where the line is tied on the stake, world. */
  anchor: Vec3
  /** Line length when staked, metres. */
  length: number
  /** Azimuth and elevation of the kite from its stake. */
  az: number
  el: number
  size: number
  colours: readonly [string, string]
}
export type PropDef = BallDef | DuckDef | BalloonDef | KiteDef
export type PhysicalDef = BallDef | DuckDef

export type Catalog = {
  props: PropDef[]
  balls: BallDef[]
  ducks: DuckDef[]
  balloons: BalloonDef[]
  kites: KiteDef[]
  /** Balloon posts: where you untie one. */
  posts: Vec3[]
  env: Env
}

/**
 * The plan with the live toys taken out, for the merged static props mesh:
 * the balls, ducks, balloons and kites are drawn and moved by this module now.
 * The balloon posts stay (just bare); the kite stakes are drawn here.
 */
export function withoutToys(plan: BeachPlan): BeachPlan {
  return {
    ...plan,
    balls: [],
    ducks: [],
    kites: [],
    balloonPosts: plan.balloonPosts.map((p) => ({ ...p, balloons: [] })),
  }
}

export function isPhysical(def: PropDef): def is PhysicalDef {
  return def.kind === 'ball' || def.kind === 'duck'
}

/** The world the toys move in. */
export function beachEnv(plan: BeachPlan): Env {
  const walls: Wall[] = []
  for (const s of beachSolids(plan)) {
    if (s.kind === 'capsule') walls.push({ kind: 'capsule', ax: s.ax, az: s.az, bx: s.bx, bz: s.bz, r: s.r, tall: s.tag === 'shore' })
    else if (s.kind === 'circle') walls.push({ kind: 'circle', x: s.x, z: s.z, r: s.r })
    else walls.push({ kind: 'box', x: s.x, z: s.z, hu: s.hu, hv: s.hv, cu: s.cu, su: s.su })
  }
  return {
    floorY: sandY,
    waterY: BEACH_WATER_Y,
    walls,
    bounds: {
      minX: BEACH_BOUNDS.minX - 1,
      maxX: BEACH_BOUNDS.maxX,
      minZ: BEACH_BOUNDS.minZ + 0.5,
      maxZ: BEACH_BOUNDS.maxZ - 0.5,
    },
  }
}

export function buildCatalog(plan: BeachPlan = planBeach()): Catalog {
  const env = beachEnv(plan)
  const props: PropDef[] = []
  const balls: BallDef[] = []
  const ducks: DuckDef[] = []
  const balloons: BalloonDef[] = []
  const kites: KiteDef[] = []
  const posts: Vec3[] = []

  for (const [slot, b] of plan.balls.entries()) {
    const spec = BALL_SPEC(b.r)
    const rest = restY(env, spec, b.x, b.z)
    const def: BallDef = { kind: 'ball', index: props.length, slot, phase: props.length * 1.71, spec, home: { x: b.x, y: rest.y, z: b.z }, spin: b.spin }
    balls.push(def)
    props.push(def)
  }
  for (const [slot, d] of plan.ducks.entries()) {
    const spec = DUCK_SPEC(d.scale)
    const rest = restY(env, spec, d.x, d.z)
    const def: DuckDef = {
      kind: 'duck',
      index: props.length,
      slot,
      phase: props.length * 1.71,
      spec,
      home: { x: d.x, y: rest.y, z: d.z },
      yaw: d.yaw,
      scale: d.scale,
    }
    ducks.push(def)
    props.push(def)
  }
  for (const [p, post] of plan.balloonPosts.entries()) {
    const ground = sandY(post.x, post.z)
    const tie = { x: post.x, y: ground + post.height, z: post.z }
    posts.push({ x: post.x, y: ground, z: post.z })
    for (const bl of post.balloons) {
      const def: BalloonDef = {
        kind: 'balloon',
        index: props.length,
        slot: balloons.length,
        phase: p * 1.7 + balloons.length * 0.9,
        post: p,
        tie,
        offset: { x: bl.dx, y: bl.dy, z: bl.dz },
        r: bl.r,
        colour: bl.colour,
      }
      balloons.push(def)
      props.push(def)
    }
  }
  for (const [slot, k] of plan.kites.entries()) {
    const anchor = { x: k.ax, y: sandY(k.ax, k.az) + 0.45, z: k.az }
    const dx = k.kx - anchor.x
    const dy = k.ky - anchor.y
    const dz = k.kz - anchor.z
    const length = Math.hypot(dx, dy, dz)
    const def: KiteDef = {
      kind: 'kite',
      index: props.length,
      slot,
      phase: k.phase,
      anchor,
      length,
      az: Math.atan2(dz, dx),
      el: Math.asin(dy / length),
      size: k.size,
      colours: k.colours,
    }
    kites.push(def)
    props.push(def)
  }
  if (props.length > BEACH_PROPS_MAX) throw new Error(`beach toys: ${props.length} > ${BEACH_PROPS_MAX}`)
  return { props, balls, ducks, balloons, kites, posts, env }
}
