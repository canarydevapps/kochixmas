/**
 * PLAYING IN THE PARK, as it is DRAWN: every rider sat on what they ride, with
 * all of their body showing, from a lens that can see them.
 *
 * The owner's screenshot on the baby swings had a figure floating beside the
 * frame with no lower legs and no seat. Two causes, both pinned here:
 *
 *   - the figure was sat by its hip JOINT (0.345 of its height) instead of the
 *     underside of its seat (0.252), so it sank 17 cm into whatever it sat on
 *     and buried the swing seat in its thighs;
 *   - the only sitting clip was a CHAIR sit, shins straight down 0.5 m, so on
 *     a 0.4 m swing seat (or the sand, or a merry-go-round's deck) the shins
 *     went through the ground.
 *
 * These tests skin the real figures (public/people) with the real baked rows
 * and pose them exactly as the shader does (PeopleCrowd's instance matrix).
 */
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { bakeSkinRows } from '../../src/world/people/bake'
import type { SourceClip } from '../../src/world/people/carryClips'
import type { PoseOverride } from '../../src/world/people/realPlayer'
import { RIDE_CLIPS, RIDE_LONG, RIDE_SEAT, RIDE_SWING, rideClips } from '../../src/world/people/rideClips'
import { serverNow } from '../../src/net/serverClock'
import { EQUIPMENT, FORT, distanceToFort } from '../../src/world/veli/park/site'
import { parkBodyPose, parkRemotePose, parkShowLens, resetParkNav, withParkPlay } from '../../src/world/veli/park/play/nav'
import {
  PHASE_BLEND_S,
  SAND_TOP,
  createRidePose,
  ridePose,
  routineOf,
  runRoutine,
  seatPoint,
  slideChuteTop,
  swingSeatLocal,
  tubeFloor,
  type SeatPoint,
} from '../../src/world/veli/park/play/rideMotion'
import {
  SHOW_FOV,
  SHOW_FRAME,
  SHOW_ORBIT,
  bodyPoint,
  clearLine,
  lensAt,
  riderPath,
  showAngle,
  showBoom,
  showDrop,
  showOccluders,
  viewOf,
} from '../../src/world/veli/park/play/showAngle'
import { PLAY_SLOTS, RIDE_S, SWING, localToWorld, type PlaySlot } from '../../src/world/veli/park/play/slots'
import { boardSlot, leaveRide, parkSlots, resetParkPlay, ride } from '../../src/world/veli/park/play/store'
import { createRideView, rideCameraConfig } from '../../src/world/avatar/camera/rideView'
import { PHONE_CAMERA, pullBackChase } from '../../src/world/avatar/camera/phoneCamera'
import { FOLLOW_CAMERA } from '../../src/world/avatar/camera/followCamera'
import { getPlayerNav } from '../../src/world/navigation/playerNav'

/* ------------------------------------------------------- the real figures --- */

const index = JSON.parse(readFileSync('public/people/people.json', 'utf8'))
const BONES: number = index.bones.length
const animBytes = readFileSync('public/people/anims.bin')
const anims = animBytes.buffer.slice(animBytes.byteOffset, animBytes.byteOffset + animBytes.byteLength)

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

const bone = (name: string) => index.bones.indexOf(name)
const LEG_BONES = new Set(
  ['Bip01_Pelvis', 'Bip01_L_Thigh', 'Bip01_L_Calf', 'Bip01_L_Foot', 'Bip01_L_Toe0', 'Bip01_R_Thigh', 'Bip01_R_Calf', 'Bip01_R_Foot', 'Bip01_R_Toe0'].map(bone),
)
const SEAT_BONES = new Set(['Bip01_Pelvis', 'Bip01_L_Thigh', 'Bip01_R_Thigh'].map(bone))
const HAND_BONES = { L: bone('Bip01_L_Hand'), R: bone('Bip01_R_Hand') }

type Figure = {
  id: string
  height: number
  /** Skinned vertices (cm, figure frame) per clip, frame 0: all, legs, seat, hands. */
  clips: Map<string, { legs: Float32Array; seat: Float32Array; all: Float32Array; hands: { L: number[]; R: number[] } }>
}

function skin(meta: { id: string; sex: string; file: string; height: number; leg: number; layout: Record<string, { offset: number; length: number }> }): Figure {
  const b = readFileSync(`public/people/${meta.file}`)
  const bin = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
  const L = meta.layout
  const pos = new Float32Array(bin, L.position.offset, L.position.length)
  const si = new Uint8Array(bin, L.skinIndex.offset, L.skinIndex.length)
  const sw = new Uint8Array(bin, L.skinWeight.offset, L.skinWeight.length)
  const src = sources(meta.sex)
  const clips = [...src.filter((c) => ['sit', 'walk', 'idle', 'cheer'].includes(c.name)), ...rideClips(meta.sex as 'm' | 'f', index.parents, index.bones, src)]
  const baked = bakeSkinRows({
    parents: index.parents,
    rest: new Float32Array(bin, L.rest.offset, L.rest.length),
    bind: new Float32Array(bin, L.bind.offset, L.bind.length),
    leg: meta.leg,
    clips: clips.map((c) => ({ frames: c.frames, leg: c.leg, quat: c.quat, root: c.root })),
  })
  const out: Figure = { id: meta.id, height: meta.height / 100, clips: new Map() }
  clips.forEach((clip, ci) => {
    const row = baked.firstRow[ci]
    const tex = (bn: number, k: number) => baked.data[(row * baked.width + bn * 2) * 4 + k]
    const legs: number[] = []
    const seat: number[] = []
    const all: number[] = []
    const hands = { L: [0, 0, 0, 0], R: [0, 0, 0, 0] }
    for (let v = 0; v < pos.length / 3; v++) {
      const p = [0, 0, 0]
      let dom = -1
      let domW = 0
      for (let k = 0; k < 4; k++) {
        const w = sw[v * 4 + k] / 255
        if (w <= 0) continue
        const bn = si[v * 4 + k]
        if (w > domW) {
          domW = w
          dom = bn
        }
        const q = [tex(bn, 0), tex(bn, 1), tex(bn, 2), tex(bn, 3)]
        const x = pos[v * 3]
        const y = pos[v * 3 + 1]
        const z = pos[v * 3 + 2]
        const tx = 2 * (q[1] * z - q[2] * y)
        const ty = 2 * (q[2] * x - q[0] * z)
        const tz = 2 * (q[0] * y - q[1] * x)
        p[0] += w * (x + q[3] * tx + (q[1] * tz - q[2] * ty) + tex(bn, 4))
        p[1] += w * (y + q[3] * ty + (q[2] * tx - q[0] * tz) + tex(bn, 5))
        p[2] += w * (z + q[3] * tz + (q[0] * ty - q[1] * tx) + tex(bn, 6))
      }
      if (v % 2 === 0) all.push(...p)
      if (LEG_BONES.has(dom)) legs.push(...p)
      // The seat: what is under the hips (pelvis, and the backs of the thighs near it).
      if (SEAT_BONES.has(dom) && p[2] < 10) seat.push(...p)
      if (dom === HAND_BONES.L) hands.L = hands.L.map((a, i) => a + (i < 3 ? p[i] : 1))
      if (dom === HAND_BONES.R) hands.R = hands.R.map((a, i) => a + (i < 3 ? p[i] : 1))
    }
    out.clips.set(clip.name, {
      legs: new Float32Array(legs),
      seat: new Float32Array(seat),
      all: new Float32Array(all),
      hands: { L: hands.L.slice(0, 3).map((a) => a / hands.L[3]), R: hands.R.slice(0, 3).map((a) => a / hands.R[3]) },
    })
  })
  return out
}

/** A figure-frame point (cm) where the shader puts it: PeopleCrowd.add's translate * rotY * rotX(lean) * scale. */
function place(fig: Figure, pose: PoseOverride, heightM: number, x: number, y: number, z: number): [number, number, number] {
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

function lowest(fig: Figure, pose: PoseOverride, heightM: number, part: 'legs' | 'seat' | 'all'): number {
  const v = fig.clips.get(pose.clip)?.[part]
  if (!v) throw new Error(`no clip ${pose.clip}`)
  let min = Infinity
  for (let i = 0; i < v.length; i += 3) min = Math.min(min, place(fig, pose, heightM, v[i], v[i + 1], v[i + 2])[1])
  return min
}

let figures: Figure[] = []
beforeAll(() => {
  const pick = ['male-06', 'female-03', 'male-child-01']
  figures = pick.map((id) => skin(index.avatars.find((a: { id: string }) => a.id === id)))
})

/** Shortest and tallest a visitor may be (appearance.ts: 1.45 - 1.95). */
const HEIGHTS = [1.45, 1.75, 1.95]
const T0 = 1_000_000_000_000

/* ------------------------------------------------------------- the clips --- */

describe('park poses: the ride clips', () => {
  it('every figure has every ride clip, and sits on RIDE_SEAT of its height', () => {
    for (const fig of figures) {
      for (const name of ['sit', ...RIDE_CLIPS]) {
        const c = fig.clips.get(name)!
        expect(c, `${fig.id} ${name}`).toBeDefined()
        let min = Infinity
        for (let i = 1; i < c.seat.length; i += 3) min = Math.min(min, c.seat[i])
        // Within 1.5 cm on every figure (cm in the figure frame, so / height in cm).
        expect(Math.abs(min / 100 / fig.height - RIDE_SEAT), `${fig.id} ${name}`).toBeLessThan(0.012)
      }
    }
  })

  it('the swing sit keeps its feet well up and the long sit keeps its heels level with its seat', () => {
    for (const fig of figures) {
      const lo = (name: string) => {
        const v = fig.clips.get(name)!.legs
        let m = Infinity
        for (let i = 1; i < v.length; i += 3) m = Math.min(m, v[i])
        return m / 100 / fig.height
      }
      // The chair sit's soles are at the origin; the swing's ~20% of the height under the seat.
      expect(lo('sit')).toBeLessThan(0.01)
      expect(RIDE_SEAT - lo(RIDE_SWING)).toBeLessThan(0.215)
      expect(lo(RIDE_LONG)).toBeGreaterThan(RIDE_SEAT - 0.03)
    }
  })

  it('swing hands are up at the chains, either side, not in the lap', () => {
    for (const fig of figures) {
      const sit = fig.clips.get('sit')!.hands
      const sw = fig.clips.get(RIDE_SWING)!.hands
      const h = fig.height * 100
      for (const side of ['L', 'R'] as const) {
        // Lifted from lap height (~0.35 h) to chest height (~0.5-0.65 h).
        expect(sw[side][1] / h, `${fig.id} ${side}`).toBeGreaterThan(sit[side][1] / h + 0.12)
        expect(sw[side][1] / h).toBeLessThan(0.7)
        // Out to the chains' side of the body.
        expect(Math.abs(sw[side][0]) / h).toBeGreaterThan(0.07)
      }
    }
  })
})

/* -------------------------------------------------------------- the seats --- */

const SEAT_KINDS = new Set(['swing', 'seesaw', 'roundabout', 'rocker', 'sandpit'])

describe('park poses: every rider on their seat, every body part showing', () => {
  it('per slot, the seat of the body rests on the seat (within 3 cm), over the whole go', { timeout: 120_000 }, () => {
    const pose = createRidePose()
    const seat: SeatPoint = { x: 0, y: 0, z: 0, pitch: 0, heading: 0 }
    for (const s of PLAY_SLOTS.filter((x) => SEAT_KINDS.has(x.kind))) {
      for (const fig of figures) {
        for (const h of HEIGHTS) {
          for (let t = 0; t <= RIDE_S; t += 1.3) {
            ridePose(s, T0 + t * 1000, T0, h, pose)
            seatPoint(s, T0 + t * 1000, T0, seat)
            const under = lowest(fig, pose, h, 'seat')
            expect(Math.abs(under - seat.y), `${s.pieceId}#${s.sub} ${fig.id} h${h} t${t.toFixed(1)}`).toBeLessThan(0.03 + Math.abs(seat.pitch) * 0.12)
          }
        }
      }
    }
  })

  it('the swing seat is the one drawn: under the pivot, on the board, both sizes', () => {
    for (const s of PLAY_SLOTS.filter((x) => x.kind === 'swing')) {
      const tot = s.p.toddler === 1
      const atRest = swingSeatLocal(s.p.rope, tot, s.p.pivotY, 0)
      // PlayEquipment: pivot at bar - 0.06, board/bucket floor at -hang, its top 2.5/4.5 cm up.
      const piece = EQUIPMENT.find((p) => p.id === s.pieceId)!
      expect(s.p.pivotY).toBeCloseTo(piece.size + 0.42 - 0.06, 6)
      expect(atRest.y).toBeCloseTo(s.p.pivotY - SWING.hang(s.p.rope, tot) + SWING.seatTop(tot), 6)
      // A grown-up's seat height, not a toddler's 0.39 m.
      expect(atRest.y).toBeGreaterThan(0.5)
      expect(atRest.y).toBeLessThan(0.56)
    }
  })

  it('no foot or leg goes into the ground, the sand or the deck, at any moment, any height', { timeout: 240_000 }, () => {
    const pose = createRidePose()
    const seat: SeatPoint = { x: 0, y: 0, z: 0, pitch: 0, heading: 0 }
    for (const s of PLAY_SLOTS.filter((x) => SEAT_KINDS.has(x.kind))) {
      const floor = s.kind === 'sandpit' ? SAND_TOP : s.kind === 'roundabout' ? 0.49 : 0
      for (const fig of figures) {
        for (const h of HEIGHTS) {
          for (let t = 0; t <= RIDE_S; t += 0.4) {
            ridePose(s, T0 + t * 1000, T0, h, pose)
            seatPoint(s, T0 + t * 1000, T0, seat)
            const low = lowest(fig, pose, h, 'legs')
            expect(low, `${s.pieceId}#${s.sub} ${fig.id} h${h} t${t.toFixed(1)} clip ${pose.clip}`).toBeGreaterThan(floor - 0.025)
          }
        }
      }
    }
  })

  it('on a slide and down a tube the legs lie on the chute, not through it', () => {
    const pose = createRidePose()
    const bad: string[] = []
    for (const s of PLAY_SLOTS.filter((x) => x.kind === 'slide' || x.kind === 'tube')) {
      const r = routineOf(s)!
      for (const fig of figures.slice(0, 2)) {
        for (const h of [1.45, 1.95]) {
          for (let t = 0; t < r.total; t += 0.15) {
            const phase = runRoutine(r, t, h, pose)
            if (phase !== 'slide') continue
            // Every leg point over the chute must be above it (less the board's thickness).
            const v = fig.clips.get(pose.clip)!.legs
            let worst = Infinity
            for (let i = 0; i < v.length; i += 3 * 7) {
              const [wx, wy, wz] = place(fig, pose, h, v[i], v[i + 1], v[i + 2])
              const floor = s.kind === 'slide' ? slideChuteTop(localX(s, wx, wz), s.p.deck, s.p.reach) : tubeFloorNear(s, wx, wz)
              worst = Math.min(worst, wy - floor)
            }
            if (!(worst > (s.kind === 'slide' ? -0.08 : -0.1))) bad.push(`${s.pieceId}#${s.sub} ${fig.id} h${h} t${t.toFixed(2)}: ${worst.toFixed(3)}`)
          }
        }
      }
    }
    expect(bad).toEqual([])
  }, 240_000)
})

/** A WORLD point's local x on a piece. */
function localX(s: PlaySlot, wx: number, wz: number): number {
  const [ox, oz] = localToWorld({ x: s.pieceX, z: s.pieceZ, yaw: s.yaw }, 0, 0)
  const dx = wx - ox
  const dz = wz - oz
  return dx * Math.cos(s.yaw) - dz * Math.sin(s.yaw)
}

function tubeFloorNear(s: PlaySlot, wx: number, wz: number): number {
  const tube = FORT.tubes[s.p.tube]
  const piece = { x: s.pieceX, z: s.pieceZ, yaw: s.yaw }
  let best = Infinity
  let floor = 0
  for (let i = 0; i <= 100; i++) {
    const k = i / 100
    const u = 1 - k
    const lx = u * u * tube.from[0] + 2 * u * k * tube.control[0] + k * k * tube.to[0]
    const lz = u * u * tube.from[1] + 2 * u * k * tube.control[1] + k * k * tube.to[1]
    const [x, z] = localToWorld(piece, lx, lz)
    const d = Math.hypot(x - wx, z - wz)
    if (d < best) {
      best = d
      floor = tubeFloor(k, FORT.towers[tube.tower].deck)
    }
  }
  return floor
}

/* ----------------------------------------------------------- the routines --- */

describe('park poses: every piece, its whole cycle, frame by frame', () => {
  it('finite, above ground, near its piece, and never jumps', () => {
    const pose = createRidePose()
    const dt = 1 / 60
    // Collected, then asserted once: an expect per frame is most of the run time.
    const bad: string[] = []
    let worstJump = 0
    for (const s of PLAY_SLOTS) {
      const piece = EQUIPMENT.find((p) => p.id === s.pieceId)!
      const [cx, cz] = localToWorld(piece, 0, 0)
      // The piece's reach: the fort is 13 m end to end, the big slide 7.
      const reach = s.kind === 'tube' ? 9.5 : s.kind === 'slide' ? piece.size * 1.9 + 3 : 4.5
      let prev: [number, number, number] | null = null
      const fig = figures[0]
      let frame = 0
      for (let t = 0; t <= RIDE_S; t += dt, frame++) {
        ridePose(s, T0 + t * 1000, T0, 1.75, pose)
        const at = `${s.pieceId}#${s.sub} t${t.toFixed(2)} ${pose.clip}`
        if (![pose.x, pose.y, pose.z, pose.heading, pose.pitch].every(Number.isFinite)) bad.push(`${at} not finite`)
        const chest = bodyPoint(pose, 1.75, 0.62)
        if (!(chest[1] > 0.3)) bad.push(`${at} chest at ${chest[1].toFixed(2)}`)
        if (!(Math.hypot(pose.x - cx, pose.z - cz) < reach)) bad.push(`${at} off the piece`)
        if (prev !== null) {
          const jump = Math.hypot(chest[0] - prev[0], chest[1] - prev[1], chest[2] - prev[2])
          worstJump = Math.max(worstJump, jump)
          // 9 m/s is a fast slide; a pop between clips would be metres.
          if (jump >= 0.15) bad.push(`${at} jumped ${jump.toFixed(2)} m`)
        }
        prev = chest
        // Every 0.5 s: the whole body above the ground.
        if (frame % 30 === 0) {
          const low = lowest(fig, pose, 1.75, 'all')
          if (!(low > -0.03)) bad.push(`${at} under the ground by ${(-low).toFixed(3)}`)
        }
      }
    }
    expect(bad.slice(0, 12)).toEqual([])
    expect(worstJump).toBeGreaterThan(0)
  }, 240_000)

  it('the fort routine never walks through the fort: on the ground only outside it', () => {
    const pose = createRidePose()
    for (const s of PLAY_SLOTS.filter((x) => x.kind === 'tube')) {
      const r = routineOf(s)!
      for (let t = 0; t < r.total; t += 0.05) {
        // Mid-walk only: the last moments blend onto the ladder or the wall, which are the fort's.
        if (runRoutine(r, t + PHASE_BLEND_S, 1.75, pose) !== 'back') continue
        const phase = runRoutine(r, t, 1.75, pose)
        if (phase !== 'back') continue
        // In the Veli frame, where `distanceToFort` measures.
        const fort = EQUIPMENT.find((p) => p.id === 'play-fort')!
        const [ox, oz] = localToWorld(fort, 0, 0)
        const vx = pose.x - ox + fort.x
        const vz = pose.z - oz + fort.z
        expect(distanceToFort(vx, vz), `tube ${s.sub} ${phase} t${t.toFixed(2)}`).toBeGreaterThan(0.02)
      }
    }
  })

  it('the walks back go round what stands in the park: lamp posts, the gate, other kit', () => {
    const pose = createRidePose()
    const nav = getPlayerNav()
    for (const s of PLAY_SLOTS) {
      const r = routineOf(s)
      if (r === null) continue
      for (let t = 0; t < r.total; t += 0.05) {
        const phase = runRoutine(r, t, 1.75, pose)
        if (phase !== 'back' && phase !== 'cheer') continue
        // The piece's own collider is left out: its foot is where the walk ends.
        const own = s.kind === 'tube' ? 'fort' : 'equipment'
        const hit = nav.solidsNear(pose.x, pose.z, 0.2).filter((o) => o.tag !== own)
        expect(hit.map((o) => o.tag), `${s.pieceId}#${s.sub} ${phase} t${t.toFixed(2)} at ${pose.x.toFixed(2)},${pose.z.toFixed(2)}`).toEqual([])
      }
    }
  })

  it('getting off leaves the follow camera room behind the body', () => {
    const base = getPlayerNav()
    const nav = withParkPlay(base)
    for (const s of PLAY_SLOTS) {
      resetParkPlay()
      resetParkNav()
      boardSlot(s.index, serverNow())
      const at = { x: 0, z: 0 }
      nav.carry!(s.exit[0], s.exit[1], at)
      leaveRide()
      nav.carry!(at.x, at.z, at)
      const view = createRideView()
      nav.rideView!(view)
      expect(view.left, s.pieceId).toBe(true)
      const h = view.faceHeading
      for (let d = 0.4; d < 3.6; d += 0.2) {
        expect(base.canStand(at.x + Math.sin(h) * d, at.z + Math.cos(h) * d, 0.25), `${s.pieceId}#${s.sub} ${d.toFixed(1)} m behind`).toBe(true)
      }
    }
  })

  it('a cross-fade is short: the routines change pose over a third of a second', () => {
    expect(PHASE_BLEND_S).toBeLessThan(0.5)
    for (const s of PLAY_SLOTS) {
      const r = routineOf(s)
      if (r === null) continue
      for (const ph of r.phases) expect(ph.d, `${s.pieceId} ${ph.name}`).toBeGreaterThan(PHASE_BLEND_S)
    }
  })
})

/* ----------------------------------------------------- local and remote --- */

describe('park poses: what others see', () => {
  it('a remote rider is drawn in the same pose as the rider sees themself', { timeout: 120_000 }, () => {
    const nav = withParkPlay(getPlayerNav())
    for (const s of PLAY_SLOTS) {
      resetParkPlay()
      resetParkNav()
      boardSlot(s.index, serverNow())
      const out = { x: 0, z: 0 }
      nav.carry!(s.exit[0], s.exit[1], out)
      const local = { ...parkBodyPose(1.8)! }
      // The same go, as another player's: held by someone else from the same stamp.
      const start = ride.startMs
      resetParkPlay()
      resetParkNav()
      const slot = parkSlots()[s.index]
      slot.holder = 'bob'
      slot.n = start
      const remote = createRidePose()
      expect(parkRemotePose(s.anchor[0], s.anchor[1], 1.8, remote), `${s.pieceId}#${s.sub}`).toBe(true)
      // Two calls of the shared clock a moment apart: the same pose to within that moment.
      expect(remote.clip).toBe(local.clip)
      expect(Math.hypot(remote.x - local.x, remote.y - local.y, remote.z - local.z), `${s.pieceId}#${s.sub}`).toBeLessThan(0.08)
      expect(Math.abs(remote.pitch - local.pitch)).toBeLessThan(0.05)
      slot.holder = null
    }
  })
})

/* -------------------------------------------------------- the show angle --- */

describe('park poses: the show angle', () => {
  it('sees the rider at every moment of the go, framed in the middle 70% of the view', { timeout: 600_000 }, () => {
    const occ = showOccluders()
    for (const s of PLAY_SLOTS) {
      const a = showAngle(s)
      const eye = lensAt(a.aim, a.yaw, a.pitch, a.distance)
      expect(eye[1], `${s.pieceId}#${s.sub} lens height`).toBeGreaterThan(1.6)
      // 20 to 30 degrees down.
      expect(a.pitch).toBeGreaterThanOrEqual(0.34)
      expect(a.pitch).toBeLessThanOrEqual(0.53)
      const aspect = 16 / 9
      for (const p of riderPath(s, 1.9, 0.25)) {
        const head = clearLine(eye[0], eye[1], eye[2], p.head[0], p.head[1], p.head[2], occ)
        const chest = clearLine(eye[0], eye[1], eye[2], p.chest[0], p.chest[1], p.chest[2], occ)
        expect(head || chest, `${s.pieceId}#${s.sub} hidden at t=${p.t}`).toBe(true)
        for (const q of [p.origin, p.head]) {
          const v = viewOf(eye, a.aim, q, SHOW_FOV)
          expect(v.depth).toBeGreaterThan(1)
          expect(Math.abs(v.y), `${s.pieceId}#${s.sub} t=${p.t} vertical`).toBeLessThanOrEqual(SHOW_FRAME)
          expect(Math.abs(v.x) / aspect, `${s.pieceId}#${s.sub} t=${p.t} across`).toBeLessThanOrEqual(SHOW_FRAME)
        }
      }
    }
  })

  it('no lamp post stands between the lens and the rider', { timeout: 120_000 }, () => {
    const lamps = getPlayerNav()
      .solidsNear(35, -78, 70)
      .flatMap((o) => (o.tag === 'lamp' && o.kind === 'circle' ? [{ k: 'cyl' as const, x: o.x, z: o.z, r: 0.1, y0: 0, y1: 4 }] : []))
    expect(lamps.length).toBeGreaterThan(3)
    for (const s of PLAY_SLOTS) {
      const a = showAngle(s)
      const eye = lensAt(a.aim, a.yaw, a.pitch, a.distance)
      for (const p of riderPath(s, 1.8, 0.1)) {
        const seen = clearLine(...eye, ...p.head, lamps) || clearLine(...eye, ...p.chest, lamps)
        expect(seen, `${s.pieceId}#${s.sub} at ${p.t.toFixed(1)}`).toBe(true)
      }
    }
  })

  it('looks at the front of the rider, not their back', () => {
    const pose = createRidePose()
    for (const s of PLAY_SLOTS) {
      // Fort tubes wind and the merry-go-round turns: every side shows in a go.
      if (s.kind === 'tube' || s.kind === 'roundabout') continue
      ridePose(s, T0 + 4000, T0, 1.75, pose)
      const a = showAngle(s)
      // The rider faces (-sin, -cos) of the heading; the lens stands at (+sin, +cos) of the yaw.
      const facing = -Math.cos(a.yaw - pose.heading)
      expect(facing, `${s.pieceId}#${s.sub}`).toBeGreaterThan(s.kind === 'climber' ? -0.1 : 0.5)
    }
  })

  it('still sees the rider with the view dragged 25 degrees either way', { timeout: 120_000 }, () => {
    const occ = showOccluders()
    for (const s of PLAY_SLOTS) {
      const a = showAngle(s)
      for (const off of [-SHOW_ORBIT, SHOW_ORBIT]) {
        const eye = lensAt(a.aim, a.yaw + off, a.pitch, a.distance)
        const path = riderPath(s, 1.9, 0.25)
        const seen = path.filter((p) => clearLine(...eye, ...p.head, occ) || clearLine(...eye, ...p.chest, occ)).length
        expect(seen / path.length, `${s.pieceId}#${s.sub} dragged ${off.toFixed(2)}`).toBeGreaterThan(0.95)
      }
    }
  })

  it('on a phone, either way up, the whole ride is framed and in sight without the rider shrinking away', { timeout: 120_000 }, () => {
    const occ = showOccluders()
    for (const [name, aspect, fov] of [
      ['portrait', 390 / 844, (PHONE_CAMERA.portrait.fov * Math.PI) / 180],
      ['landscape', 844 / 390, SHOW_FOV],
    ] as const) {
      for (const s of PLAY_SLOTS) {
        const a = showAngle(s)
        const boom = showBoom(s, fov, aspect, true)
        const at = `${name} ${s.pieceId}#${s.sub} boom ${boom.toFixed(1)}`
        expect(boom, at).toBeGreaterThan(a.distance * 1.1)
        // Twice the desktop boom is a speck on a phone.
        expect(boom, at).toBeLessThan(a.distance * 1.75)
        // As the controller is asked: the aim (and the lens with it) lowered, so the ride sits over the buttons.
        const aim = [a.aim[0], a.aim[1] - showDrop(s, fov, boom, true), a.aim[2]] as const
        const eye = lensAt(aim, a.yaw, a.pitch, boom)
        expect(eye[1], at).toBeGreaterThan(1.6)
        for (const p of riderPath(s, 1.9, 0.25)) {
          expect(clearLine(...eye, ...p.head, occ) || clearLine(...eye, ...p.chest, occ), `${at} hidden at ${p.t}`).toBe(true)
          for (const q of [p.origin, p.head]) {
            const v = viewOf(eye, aim, q, fov)
            // High enough for the buttons under it, and still under the bar at the top.
            expect(v.y, at).toBeGreaterThanOrEqual(-0.45)
            expect(v.y, at).toBeLessThanOrEqual(SHOW_FRAME + 0.05)
            expect(Math.abs(v.x) / aspect, at).toBeLessThanOrEqual(SHOW_FRAME + 0.03)
          }
        }
      }
    }
  })

  it('the phone boom reaches the lens once: the open-water pull-back is not added on top', () => {
    const nav = withParkPlay(getPlayerNav())
    const fake = { innerWidth: 390, innerHeight: 844, matchMedia: () => ({ matches: true }) }
    const g = globalThis as { window?: unknown }
    const had = g.window
    try {
      for (const s of PLAY_SLOTS) {
        resetParkPlay()
        resetParkNav()
        boardSlot(s.index, serverNow())
        nav.carry!(s.exit[0], s.exit[1], { x: 0, z: 0 })
        const view = createRideView()
        g.window = fake
        nav.rideView!(view)
        g.window = had
        const cfg = pullBackChase(rideCameraConfig(FOLLOW_CAMERA, view.chase!, { ...FOLLOW_CAMERA }), 'phone-portrait')
        const want = showBoom(s, (PHONE_CAMERA.portrait.fov * Math.PI) / 180, 390 / 844, true)
        expect(cfg.distance, `${s.pieceId}#${s.sub}`).toBeCloseTo(want, 6)
      }
    } finally {
      if (had === undefined) delete g.window
      else g.window = had
    }
  })

  it('the ride view hands the controller the show angle; a drag turns it 25 degrees at most and it springs back', { timeout: 120_000 }, () => {
    const nav = withParkPlay(getPlayerNav())
    const s = PLAY_SLOTS[0]
    resetParkPlay()
    resetParkNav()
    boardSlot(s.index, serverNow())
    const out = { x: 0, z: 0 }
    nav.carry!(s.exit[0], s.exit[1], out)
    const view = createRideView()
    nav.rideView!(view)
    const a = showAngle(s)
    expect(view.homeYaw).toBeCloseTo(a.yaw, 9)
    expect(view.chase!.aimX).toBeCloseTo(a.aim[0], 9)
    expect(view.chase!.pitch).toBeCloseTo(a.pitch, 9)
    const rig = { orbitYaw: a.yaw + 1.2, orbitPitch: a.pitch + 0.5, lastManualLook: 10 }
    parkShowLens(rig, a.yaw, a.pitch, 10.1, 1 / 60)
    expect(rig.orbitYaw - a.yaw).toBeCloseTo(SHOW_ORBIT, 6)
    // Let go: back to the show angle within a couple of seconds.
    for (let t = 10.1; t < 13; t += 1 / 60) parkShowLens(rig, a.yaw, a.pitch, t, 1 / 60)
    expect(Math.abs(rig.orbitYaw - a.yaw)).toBeLessThan(0.01)
    expect(Math.abs(rig.orbitPitch - a.pitch)).toBeLessThan(0.01)
  })
})
