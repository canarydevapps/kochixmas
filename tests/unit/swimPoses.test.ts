/**
 * IN THE WATER, as it is DRAWN: treading upright with the hands sculling,
 * swimming a crawl laid near flat with the head up, wading with the arms
 * lifted -- and the head out of the sea whatever the depth and the swell.
 *
 * The owner's screenshot had a swimmer tipped 45 degrees like a plank, arms
 * hanging, head down at the surface: the standing idle clip leant over. These
 * pin what replaced it. They skin the real figures (public/people) with the
 * real baked rows and place them exactly as the shader does (PeopleCrowd's
 * instance matrix), the same way `parkPoses.test.ts` checks the rides.
 */
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bakeSkinRows } from '../../src/world/people/bake'
import type { SourceClip } from '../../src/world/people/carryClips'
import { MIX_EDGE, mixHeads } from '../../src/world/people/poseMix'
import {
  CRAWL_CYCLES,
  SWIM_CLIPS,
  SWIM_CRAWL,
  SWIM_FRAMES,
  SWIM_TREAD,
  WADE_IDLE,
  WADE_WALK,
  crawlBreath,
  swimClips,
} from '../../src/world/people/swimClips'
import {
  CHEST_FROM,
  FLOAT_AT,
  STROKE_EASE,
  SWIM_PITCH,
  SWIM_SPEED,
  TREAD_BOB,
  WADE_FROM,
  beachPoseFor,
  chestWeight,
  createBeachFrame,
  createBeachPose,
  crawlRoom,
  remoteBeachPose,
  resetBeachRide,
  seenDepthAt,
  stepBeachBody,
  strokeFor,
  surfaceAt,
  swimDepthAt,
  wadeYieldsToEmote,
  type BeachPose,
} from '../../src/world/beach/swim'
import { BEACH_WATER_Y, SHALLOWS_LIFT, SHORE_X, SWIM_ZONE, waterDepthAt } from '../../src/world/beach/plan'
import { clearWaterDatum, publishWaterDatum } from '../../src/world/marine/water/datum'

/* ------------------------------------------------------- the real figures --- */

const index = JSON.parse(readFileSync('public/people/people.json', 'utf8'))
const BONES: number = index.bones.length
const animBytes = readFileSync('public/people/anims.bin')
const anims = animBytes.buffer.slice(animBytes.byteOffset, animBytes.byteOffset + animBytes.byteLength)
const bone = (name: string) => index.bones.indexOf(name)

type Meta = { id: string; sex: 'm' | 'f'; file: string; height: number; leg: number; layout: Record<string, { offset: number; length: number }> }

function sources(sex: string): SourceClip[] {
  return index.clips
    .filter((c: { sex: string }) => c.sex === sex)
    .map((c: { name: string; frames: number; duration: number; speed: number; leg: number; quat: number; root: number }) => ({
      name: c.name,
      frames: c.frames,
      duration: c.duration,
      speed: c.speed,
      leg: c.leg,
      quat: new Int16Array(anims, c.quat, c.frames * BONES * 4),
      root: new Float32Array(anims, c.root, c.frames * 3),
    }))
}

const HEAD = new Set([bone('Bip01_Head')])
const LEGS = new Set(['Bip01_L_Calf', 'Bip01_L_Foot', 'Bip01_L_Toe0', 'Bip01_R_Calf', 'Bip01_R_Foot', 'Bip01_R_Toe0'].map(bone))

/** Joints (figure frame, cm) and head / lower-leg vertices, per frame of each water clip. */
type Frames = { joints: Float32Array[]; head: Float32Array[]; legs: Float32Array[] }
type Figure = { id: string; height: number; clips: Map<string, Frames> }

function figure(meta: Meta): Figure {
  const b = readFileSync(`public/people/${meta.file}`)
  const bin = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
  const L = meta.layout
  const pos = new Float32Array(bin, L.position.offset, L.position.length)
  const si = new Uint8Array(bin, L.skinIndex.offset, L.skinIndex.length)
  const sw = new Uint8Array(bin, L.skinWeight.offset, L.skinWeight.length)
  const bind = new Float32Array(bin, L.bind.offset, L.bind.length)
  const clips = swimClips(index.parents, index.bones, sources(meta.sex))
  const baked = bakeSkinRows({
    parents: index.parents,
    rest: new Float32Array(bin, L.rest.offset, L.rest.length),
    bind,
    leg: meta.leg,
    clips: clips.map((c) => ({ frames: c.frames, leg: c.leg, quat: c.quat, root: c.root })),
  })
  // Which vertices are head or lower leg (by their heaviest bone).
  const pick = (set: Set<number>) => {
    const out: number[] = []
    for (let v = 0; v < pos.length / 3; v++) {
      let dom = -1
      let domW = 0
      for (let k = 0; k < 4; k++) if (sw[v * 4 + k] > domW) ((domW = sw[v * 4 + k]), (dom = si[v * 4 + k]))
      if (set.has(dom)) out.push(v)
    }
    return out
  }
  const headV = pick(HEAD)
  const legV = pick(LEGS)
  const out: Figure = { id: meta.id, height: meta.height / 100, clips: new Map() }
  clips.forEach((clip, ci) => {
    const frames: Frames = { joints: [], head: [], legs: [] }
    for (let f = 0; f < clip.frames; f++) {
      const row = baked.firstRow[ci] + f
      const tex = (bn: number, k: number) => baked.data[(row * baked.width + bn * 2) * 4 + k]
      const skin = (x: number, y: number, z: number, bn: number, w: number, p: number[]) => {
        const q = [tex(bn, 0), tex(bn, 1), tex(bn, 2), tex(bn, 3)]
        const tx = 2 * (q[1] * z - q[2] * y)
        const ty = 2 * (q[2] * x - q[0] * z)
        const tz = 2 * (q[0] * y - q[1] * x)
        p[0] += w * (x + q[3] * tx + (q[1] * tz - q[2] * ty) + tex(bn, 4))
        p[1] += w * (y + q[3] * ty + (q[2] * tx - q[0] * tz) + tex(bn, 5))
        p[2] += w * (z + q[3] * tz + (q[0] * ty - q[1] * tx) + tex(bn, 6))
      }
      const verts = (list: number[]) => {
        const a = new Float32Array(list.length * 3)
        list.forEach((v, i) => {
          const p = [0, 0, 0]
          for (let k = 0; k < 4; k++) {
            const w = sw[v * 4 + k] / 255
            if (w > 0) skin(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2], si[v * 4 + k], w, p)
          }
          a.set(p, i * 3)
        })
        return a
      }
      // A joint is where its bone's skin puts its bind-pose origin: the inverse
      // bind's own translation, undone.
      const joints = new Float32Array(BONES * 3)
      for (let bn = 0; bn < BONES; bn++) {
        // bind = inverse bind (position xyz, quaternion xyzw); the joint in bind space is -inv(q) * t.
        const o = bn * 7
        const iq = [-bind[o + 3], -bind[o + 4], -bind[o + 5], bind[o + 6]]
        const t = [-bind[o], -bind[o + 1], -bind[o + 2]]
        const tx = 2 * (iq[1] * t[2] - iq[2] * t[1])
        const ty = 2 * (iq[2] * t[0] - iq[0] * t[2])
        const tz = 2 * (iq[0] * t[1] - iq[1] * t[0])
        const jx = t[0] + iq[3] * tx + (iq[1] * tz - iq[2] * ty)
        const jy = t[1] + iq[3] * ty + (iq[2] * tx - iq[0] * tz)
        const jz = t[2] + iq[3] * tz + (iq[0] * ty - iq[1] * tx)
        const p = [0, 0, 0]
        skin(jx, jy, jz, bn, 1, p)
        joints.set(p, bn * 3)
      }
      frames.joints.push(joints)
      frames.head.push(verts(headV))
      frames.legs.push(verts(legV))
    }
    out.clips.set(clip.name, frames)
  })
  return out
}

/** A figure-frame point (cm) where the shader puts it: PeopleCrowd.add's translate * rotY * rotX(lean) * scale. */
function place(fig: Figure, pose: BeachPose, heightM: number, x: number, y: number, z: number): [number, number, number] {
  const s = (heightM / fig.height) * 0.01
  const yaw = pose.heading + Math.PI
  const cy = Math.cos(yaw)
  const sy = Math.sin(yaw)
  const cl = Math.cos(pose.pitch)
  const sl = Math.sin(pose.pitch)
  return [
    pose.x + s * (cy * x + sy * sl * y + sy * cl * z),
    pose.y + s * (cl * y - sl * z),
    pose.z + s * (-sy * x + cy * sl * y + cy * cl * z),
  ]
}

const J = (fr: Float32Array, name: string): [number, number, number] => {
  const b = bone(name)
  return [fr[b * 3], fr[b * 3 + 1], fr[b * 3 + 2]]
}
const dir = (a: number[], b: number[]) => {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const n = Math.hypot(d[0], d[1], d[2])
  return d.map((v) => v / n)
}

const FIGURE_IDS = ['male-06', 'female-03', 'male-child-01']
let figures: Figure[] = []

beforeAll(() => {
  figures = FIGURE_IDS.map((id) => figure(index.avatars.find((a: Meta) => a.id === id)))
  // Open sea everywhere (no banks): the biggest swell the shader can make.
  publishWaterDatum({ level: BEACH_WATER_Y, amplitude: 1, timeOffset: 0, shoreDamp: 2.6, shape: [], sea: 1 })
})
afterAll(() => clearWaterDatum())

/* ---------------------------------------------------------------- clips --- */

describe('water clips', () => {
  it('every figure gets all four, tread and crawl the same length so their frames mix', () => {
    for (const sex of ['m', 'f']) {
      const made = swimClips(index.parents, index.bones, sources(sex))
      expect(made.map((c) => c.name)).toEqual([...SWIM_CLIPS])
      const tread = made.find((c) => c.name === SWIM_TREAD)!
      const crawl = made.find((c) => c.name === SWIM_CRAWL)!
      expect(tread.frames).toBe(SWIM_FRAMES)
      expect(crawl.frames).toBe(SWIM_FRAMES)
      expect(crawl.duration).toBe(tread.duration)
      // The wading walk keeps the walk's ground speed, so it plays at the gait rate.
      const walk = sources(sex).find((c) => c.name === 'walk')!
      expect(made.find((c) => c.name === WADE_WALK)!.speed).toBe(walk.speed)
      expect(made.find((c) => c.name === WADE_IDLE)!.speed).toBe(0)
      // No quaternion is ever the no-track flag.
      for (const c of made) for (let i = 3; i < c.quat.length; i += 4) expect(c.quat[i]).not.toBe(-32768)
    }
    // A rig without the bones makes none (a test rig).
    expect(swimClips([-1], ['Bip01'], sources('m'))).toEqual([])
  })

  it('treading: upright, forearms level in front of the chest sweeping in and out, legs moving', () => {
    for (const fig of figures) {
      const fr = fig.clips.get(SWIM_TREAD)!.joints
      const H = fig.height * 100
      const xs: number[] = []
      const feet: number[] = []
      for (const j of fr) {
        // Trunk upright: pelvis to upper chest within 12 degrees of vertical.
        const trunk = dir(J(j, 'Bip01_Pelvis'), J(j, 'Bip01_Spine2'))
        expect(Math.acos(trunk[1])).toBeLessThan(0.21)
        for (const s of ['L', 'R']) {
          const elbow = J(j, `Bip01_${s}_Forearm`)
          const hand = J(j, `Bip01_${s}_Hand`)
          const shoulder = J(j, `Bip01_${s}_UpperArm`)
          // Forearm near level (within ~25 degrees), pointing ahead.
          const fore = dir(elbow, hand)
          expect(Math.abs(fore[1]), fig.id).toBeLessThan(0.42)
          // Hand in front of the chest, under the shoulder and over the hips.
          expect(hand[2]).toBeGreaterThan(0.12 * H)
          expect(hand[1]).toBeLessThan(shoulder[1])
          expect(hand[1]).toBeGreaterThan(0.55 * H)
        }
        xs.push(J(j, 'Bip01_L_Hand')[0])
        feet.push(J(j, 'Bip01_L_Foot')[2])
        // Knees bent, feet under the body (an eggbeater, not standing).
        expect(J(j, 'Bip01_L_Foot')[1]).toBeGreaterThan(0.05 * H)
      }
      // The "hand shaking": each hand sweeps in and out by 10 cm or more.
      expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.06 * H)
      expect(Math.max(...feet) - Math.min(...feet)).toBeGreaterThan(0.04 * H)
    }
  })

  it('crawl: alternate arms over the water and under it, head held back, toes pointed', () => {
    for (const fig of figures) {
      const fr = fig.clips.get(SWIM_CRAWL)!.joints
      const n = fr.length
      let overhead = 0
      let recovery = 0
      let pulling = 0
      let alternate = 0
      for (let k = 0; k < n; k++) {
        const j = fr[k]
        const head = J(j, 'Bip01_Head')
        const L = J(j, 'Bip01_L_Hand')
        const R = J(j, 'Bip01_R_Hand')
        const sh = J(j, 'Bip01_L_UpperArm')
        // Figure frame: +y is the way the swimmer goes once laid flat, -z is out of the water.
        if (L[1] > head[1]) overhead++
        if (L[2] < sh[2] - 5 && L[1] > sh[1] - 40) recovery++
        if (L[2] > sh[2] + 15) pulling++
        // One arm ahead while the other is back: never both reaching at once.
        if ((L[1] > head[1]) !== (R[1] > head[1]) || (L[1] <= head[1] && R[1] <= head[1])) alternate++
        // The head tipped back against the trunk (looking ahead once laid flat).
        const trunk = dir(J(j, 'Bip01_Pelvis'), J(j, 'Bip01_Spine2'))
        const neckToHead = dir(J(j, 'Bip01_Neck'), J(j, 'Bip01_Head'))
        const back = Math.acos(trunk[0] * neckToHead[0] + trunk[1] * neckToHead[1] + trunk[2] * neckToHead[2])
        expect(back, fig.id).toBeGreaterThan(0.3)
        // Toes pointed: the toe below the ankle, along the shin.
        expect(J(j, 'Bip01_L_Toe0')[1]).toBeLessThan(J(j, 'Bip01_L_Foot')[1] - 5)
      }
      expect(overhead / n, fig.id).toBeGreaterThan(0.1)
      expect(recovery / n, fig.id).toBeGreaterThan(0.12)
      expect(pulling / n, fig.id).toBeGreaterThan(0.12)
      expect(alternate).toBe(n)
    }
    // The breath comes once a loop and goes again.
    let on = 0
    for (let k = 0; k < SWIM_FRAMES; k++) if (crawlBreath(k / SWIM_FRAMES) > 0.5) on++
    expect(on).toBeGreaterThan(3)
    expect(on).toBeLessThan(SWIM_FRAMES / CRAWL_CYCLES)
    expect(crawlBreath(0)).toBe(0)
  })

  it('wading: the arms lifted out from the sides, the legs still walking', () => {
    for (const fig of figures) {
      const walk = fig.clips.get(WADE_WALK)!.joints
      const H = fig.height * 100
      for (const j of walk) {
        for (const s of ['L', 'R']) {
          const hand = J(j, `Bip01_${s}_Hand`)
          const pelvis = J(j, 'Bip01_Pelvis')
          // Out from the hip by 30 cm or so, at about waist height.
          expect(Math.abs(hand[0] - pelvis[0])).toBeGreaterThan(0.16 * H)
          expect(hand[1]).toBeGreaterThan(0.5 * H)
        }
      }
      const zs = walk.map((j) => J(j, 'Bip01_L_Foot')[2])
      expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(0.2 * H)
    }
  })
})

/* ---------------------------------------------------------- the water --- */

describe('in the sea', () => {
  const mid = (SWIM_ZONE.minZ + SWIM_ZONE.maxZ) / 2

  it('tread vs swim pose angles: upright treading, 70-80 degrees from upright swimming', () => {
    const pose = createBeachPose()
    const x = SHORE_X + 30
    expect(beachPoseFor('none', -1, x, mid, 0, 0, 1.72, 0, pose)).toBe(true)
    expect(pose.kind).toBe('tread')
    expect(pose.pitch).toBe(0)
    expect(pose.mixClip).toBe(SWIM_TREAD)
    expect(pose.mix).toBe(1)
    expect(beachPoseFor('none', -1, x, mid, 0, SWIM_SPEED, 1.72, 0, pose)).toBe(true)
    expect(pose.kind).toBe('swim')
    expect(pose.clip).toBe(SWIM_CRAWL)
    expect(pose.mix).toBe(0)
    expect(SWIM_PITCH).toBeGreaterThanOrEqual((70 * Math.PI) / 180)
    expect(SWIM_PITCH).toBeLessThanOrEqual((80 * Math.PI) / 180)
    expect(pose.pitch).toBeCloseTo(SWIM_PITCH, 9)
    // The stroke rate follows the speed.
    const fast = pose.rate
    beachPoseFor('none', -1, x, mid, 0, SWIM_SPEED * 0.6, 1.72, 0, pose)
    expect(pose.rate).toBeLessThan(fast)
    // ...and the trunk laid out in the world: pelvis-to-chest 70-80 degrees from vertical.
    for (const fig of figures) {
      const j = fig.clips.get(SWIM_CRAWL)!.joints[0]
      beachPoseFor('none', -1, x, mid, 0, SWIM_SPEED, fig.height, 0, pose)
      const a = place(fig, pose, fig.height, ...J(j, 'Bip01_Pelvis'))
      const b = place(fig, pose, fig.height, ...J(j, 'Bip01_Spine2'))
      const up = dir(a, b)[1]
      const fromVertical = (Math.acos(up) * 180) / Math.PI
      expect(fromVertical, fig.id).toBeGreaterThan(66)
      expect(fromVertical, fig.id).toBeLessThan(82)
    }
  })

  it('shallow, chest and deep: the thresholds by depth for the body`s own height', () => {
    const H = 1.72
    expect(WADE_FROM).toBeLessThan(CHEST_FROM)
    expect(CHEST_FROM).toBeLessThan(FLOAT_AT)
    expect(chestWeight(CHEST_FROM * H, H)).toBe(0)
    expect(chestWeight(FLOAT_AT * H, H)).toBe(1)
    expect(crawlRoom(FLOAT_AT * H, H)).toBe(0)
    const pose = createBeachPose()
    // Walk out from the waterline: dry walking, wading, chest (mixing), afloat.
    const seen: string[] = []
    for (let d = 10; d <= 37; d += 0.25) {
      const x = SHORE_X + d
      const depth = seenDepthAt(x, mid)
      const posed = beachPoseFor('none', -1, x, mid, 0, 0.8, H, 0, pose)
      const r = depth / H
      if (r < WADE_FROM - 0.01) expect(posed, `d${d}`).toBe(false)
      if (r > WADE_FROM + 0.01) {
        expect(posed, `d${d}`).toBe(true)
        // The feet never below the sea bed.
        expect(pose.y).toBeGreaterThanOrEqual(BEACH_WATER_Y - waterDepthAt(x, mid) - 1e-9)
      }
      if (r > WADE_FROM + 0.01 && r < CHEST_FROM - 0.01) {
        expect(pose.kind).toBe('wade')
        expect(pose.clip).toBe(WADE_WALK)
        expect(pose.gait).toBe(true)
        expect(pose.mix).toBe(0)
        expect(pose.onBed).toBe(true)
        expect(pose.pitch).toBe(0)
      }
      if (r > CHEST_FROM + 0.01 && r < FLOAT_AT - 0.01) {
        expect(pose.mixClip).toBe(SWIM_TREAD)
        expect(pose.mix).toBeGreaterThan(0)
        expect(pose.mix).toBeLessThan(1)
        expect(pose.pitch).toBe(0)
      }
      if (posed && seen[seen.length - 1] !== pose.kind) seen.push(pose.kind)
    }
    expect(seen).toEqual(['wade', 'tread', 'swim'])
    // Standing still waist deep: the wading idle.
    expect(beachPoseFor('none', -1, SHORE_X + 18, mid, 0, 0, H, 0, pose)).toBe(true)
    expect(pose.clip).toBe(WADE_IDLE)
  })

  it('blends with no snapping: depth, speed and the eased stroke', () => {
    const H = 1.72
    const pose = createBeachPose()
    // Walking out at swimming pace, 2 cm at a time: height, lean and mix all move smoothly.
    let last: { y: number; pitch: number; shown: number } | null = null
    for (let d = 11; d <= 37; d += 0.02) {
      const x = SHORE_X + d
      if (!beachPoseFor('none', -1, x, mid, 0, SWIM_SPEED, H, 0, pose)) continue
      // What is on screen, as one number: 0 wading .. 1 treading .. 2 swimming.
      const shown = pose.clip === SWIM_CRAWL ? 1 + (1 - pose.mix!) : pose.mix!
      if (last !== null) {
        // (Laying the body down as the water deepens moves it by up to ~3 cm in 2 cm.)
        expect(Math.abs(pose.y - last.y), `d${d.toFixed(2)}`).toBeLessThan(0.035)
        expect(Math.abs(pose.pitch - last.pitch), `d${d.toFixed(2)}`).toBeLessThan(0.08)
        expect(Math.abs(shown - last.shown), `d${d.toFixed(2)}`).toBeLessThan(0.08)
      }
      last = { y: pose.y, pitch: pose.pitch, shown }
    }
    // Speed to stroke weight: smooth, 0 at rest, 1 at swimming pace.
    expect(strokeFor(0)).toBe(0)
    expect(strokeFor(SWIM_SPEED)).toBe(1)
    for (let v = 0; v < 1.5; v += 0.01) expect(Math.abs(strokeFor(v + 0.01) - strokeFor(v))).toBeLessThan(0.03)
    // The local swimmer: a key let go stops the body at once, the pose takes ~0.35 s.
    resetBeachRide()
    const frame = createBeachFrame()
    const x = SHORE_X + 30
    const dt = 1 / 60
    let t = 0
    for (; t < 2; t += dt) stepBeachBody(x, mid, x, mid, 0, SWIM_SPEED, H, dt, t, frame)
    expect(frame.pose.kind).toBe('swim')
    const mixes: number[] = []
    for (let k = 0; k < 60; k++, t += dt) {
      stepBeachBody(x, mid, x, mid, 0, 0, H, dt, t, frame)
      mixes.push(frame.pose.mix!)
    }
    // Never a jump of more than ~0.15 a frame; mostly treading by 0.4 s, all of it by 1 s.
    for (let k = 1; k < mixes.length; k++) expect(mixes[k] - mixes[k - 1]).toBeLessThan(0.15)
    expect(mixes[0]).toBeLessThan(0.3)
    expect(mixes[Math.round(0.4 / dt)]).toBeGreaterThan(0.85)
    expect(mixes[59]).toBeGreaterThan(0.99)
    expect(STROKE_EASE * 3).toBeGreaterThan(0.3)
    expect(STROKE_EASE * 3).toBeLessThan(0.45)
    resetBeachRide()
  })

  it('mixes two playheads without a jump at either end', () => {
    const a = { rowA: 10, rowB: 20, blend: 0.3 }
    const b = { rowA: 50, rowB: 60, blend: 0.8 }
    const out = { rowA: 0, rowB: 0, blend: 0 }
    expect(mixHeads(a, b, 0, out)).toEqual(a)
    expect(mixHeads(a, b, 1, out)).toEqual(b)
    expect(mixHeads(a, null, 0.5, out)).toEqual(a)
    mixHeads(a, b, 0.4, out)
    expect(out).toEqual({ rowA: 10, rowB: 60, blend: 0.4 })
    expect(MIX_EDGE).toBeLessThan(0.05)
  })

  it('keeps every head above the surface, and the lower legs under it, at any depth and wave phase', async () => {
    const pose = createBeachPose()
    const worst = { head: Infinity, headMid: Infinity, legs: -Infinity }
    for (const fig of figures) {
      // Seconds of plain arithmetic: let the runner breathe between figures.
      await new Promise((resolve) => setImmediate(resolve))
      const tread = fig.clips.get(SWIM_TREAD)!
      const crawl = fig.clips.get(SWIM_CRAWL)!
      for (const H of [fig.height, fig.height * 1.08]) {
        for (let d = 13; d <= 38; d += 5) {
          const x = SHORE_X + d
          if (seenDepthAt(x, mid) < FLOAT_AT * H) continue
          for (const time of [0, 2.9, 7.7, 11.1]) {
            for (const stroke of [0, 0.5, 1]) {
              beachPoseFor('none', -1, x, mid, 0.4, stroke * SWIM_SPEED, H, time, pose, stroke)
              // What is drawn: the tread frame and the crawl frame, mixed by `mix`.
              const w = pose.mix!
              for (let f = 0; f < SWIM_FRAMES; f += 4) {
                const g = (f * 7) % SWIM_FRAMES
                const ht = tread.head[f]
                const hc = crawl.head[g]
                const pts: [number, number, number][] = []
                let cx = 0
                let cz = 0
                for (let i = 0; i < ht.length; i += 3) {
                  const p = place(fig, pose, H, hc[i] + (ht[i] - hc[i]) * w, hc[i + 1] + (ht[i + 1] - hc[i + 1]) * w, hc[i + 2] + (ht[i + 2] - hc[i + 2]) * w)
                  pts.push(p)
                  cx += p[0]
                  cz += p[2]
                }
                // The sea's surface under the head (a head is 25 cm across; the swell barely changes over it).
                const surface = surfaceAt(cx / pts.length, cz / pts.length, time)
                let lowest = Infinity
                let sum = 0
                for (const p of pts) {
                  lowest = Math.min(lowest, p[1] - surface)
                  sum += p[1] - surface
                }
                worst.head = Math.min(worst.head, lowest)
                worst.headMid = Math.min(worst.headMid, sum / pts.length)
                expect(lowest, `${fig.id} H${H.toFixed(2)} d${d} t${time} s${stroke} f${f}`).toBeGreaterThan(-0.03)
                expect(sum / pts.length).toBeGreaterThan(0.1)
                // Swimming: no shin or foot sticks up out of the water.
                if (stroke === 1) {
                  const lc = crawl.legs[g]
                  const feet = place(fig, pose, H, lc[0], lc[1], lc[2])
                  const under = surfaceAt(feet[0], feet[2], time)
                  let highest = -Infinity
                  for (let i = 0; i < lc.length; i += 3) {
                    const p = place(fig, pose, H, lc[i], lc[i + 1], lc[i + 2])
                    highest = Math.max(highest, p[1] - under)
                  }
                  worst.legs = Math.max(worst.legs, highest)
                  expect(highest, `${fig.id} legs d${d} t${time} f${g}`).toBeLessThan(0.02)
                }
              }
            }
          }
        }
      }
    }
    // The surface it ran against moved: the open sea's crests rise over the sheet.
    let top = -Infinity
    for (let t = 0; t < 20; t += 0.37) top = Math.max(top, surfaceAt(SHORE_X + 30, mid, t))
    expect(top).toBeGreaterThan(BEACH_WATER_Y + SHALLOWS_LIFT + 0.02)
    expect(worst.head).toBeGreaterThan(-0.03)
  }, 400_000)

  it('treading bobs gently at about half a hertz', () => {
    const pose = createBeachPose()
    const x = SHORE_X + 30
    const ys: number[] = []
    clearWaterDatum() // still water: only the bob moves it
    for (let t = 0; t < 4; t += 0.05) {
      beachPoseFor('none', -1, x, mid, 0, 0, 1.72, t, pose)
      ys.push(pose.y)
    }
    publishWaterDatum({ level: BEACH_WATER_Y, amplitude: 1, timeOffset: 0, shoreDamp: 2.6, shape: [], sea: 1 })
    const range = Math.max(...ys) - Math.min(...ys)
    expect(range).toBeGreaterThan(0.05)
    expect(range).toBeLessThan(0.08 + 1e-9)
    expect(TREAD_BOB * 2).toBeLessThanOrEqual(0.08)
    // Two seconds a bob: the first trough-to-trough is about 2 s.
    const cross: number[] = []
    for (let i = 1; i < ys.length; i++) if (ys[i - 1] < ys[0] && ys[i] >= ys[0]) cross.push(i * 0.05)
    expect(cross.length).toBeGreaterThanOrEqual(1)
  })

  it('an emote in the shallows still shows; from the waist down to deep water the water pose wins', () => {
    const pose = createBeachPose()
    const H = 1.72
    let yielded = 0
    for (let d = 12; d <= 36; d += 0.5) {
      const x = SHORE_X + d
      if (!beachPoseFor('none', -1, x, mid, 0, 0, H, 0, pose)) continue
      const yields = wadeYieldsToEmote(pose, x, mid)
      if (yields) {
        yielded++
        // Dropping the pose leaves the body exactly where it stood.
        expect(pose.pitch).toBe(0)
        expect(pose.x).toBe(x)
        expect(pose.y).toBeCloseTo(BEACH_WATER_Y - swimDepthAt(x, mid), 9)
      }
      if (swimDepthAt(x, mid) >= 0.9) expect(yields).toBe(false)
    }
    expect(yielded).toBeGreaterThan(0)
  })

  it('other players: the same states from position and pose code alone', () => {
    const pose = createBeachPose()
    const H = 1.72
    expect(remoteBeachPose(SHORE_X + 30, mid, 1, 0, SWIM_SPEED, H, 0, pose)).toBe(true)
    expect(pose.kind).toBe('swim')
    expect(pose.clip).toBe(SWIM_CRAWL)
    expect(remoteBeachPose(SHORE_X + 30, mid, 0, 0, 0, H, 0, pose)).toBe(true)
    expect(pose.kind).toBe('tread')
    expect(remoteBeachPose(SHORE_X + 18, mid, 1, 0, 1, H, 0, pose)).toBe(true)
    expect(pose.kind).toBe('wade')
    expect(remoteBeachPose(SHORE_X + 12, mid, 1, 0, 1, H, 0, pose)).toBe(false)
  })
})
