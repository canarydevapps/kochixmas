/**
 * The hand a held item rides on is read back out of the baked skin rows
 * (handBone.ts). Pinned here against bake.ts on a tiny rig worked out by hand,
 * and against the real Rocketbox rig for the bone names and the palm's side.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { bakeSkinRows, TRANSFORM_STRIDE, type BakeClip } from '../../src/world/people/bake'
import {
  BONE_NAMES,
  bindBoneOrigin,
  noteBody,
  palmInModel,
  placedBody,
  resetBodies,
  rightHandFrame,
  skinPointBlended,
  standClipFor,
  setStandClipResolver,
  type HandFrame,
} from '../../src/world/people/handBone'
import type { Avatar } from '../../src/world/people/assets'
import { HOLD_CLIP } from '../../src/world/food/heldLayer'

const ONE = 32767
const H = Math.round(Math.SQRT1_2 * ONE)

/** Root 100 cm up, a bone 50 cm above it, a third 30 cm along +x from that. */
const PARENTS = [-1, 0, 1]
function transforms(...bones: number[][]): Float32Array {
  const out = new Float32Array(bones.length * TRANSFORM_STRIDE)
  bones.forEach((bone, i) => out.set(bone, i * TRANSFORM_STRIDE))
  return out
}
const REST = transforms([0, 100, 0, 0, 0, 0, 1], [0, 50, 0, 0, 0, 0, 1], [30, 0, 0, 0, 0, 0, 1])
const BIND = transforms([0, -100, 0, 0, 0, 0, 1], [0, -150, 0, 0, 0, 0, 1], [-30, -150, 0, 0, 0, 0, 1])

function clip(frames: number[][][]): BakeClip {
  const quat = new Int16Array(frames.length * 3 * 4)
  frames.forEach((frame, f) => frame.forEach((q, b) => quat.set(q, (f * 3 + b) * 4)))
  return { frames: frames.length, leg: 80, quat, root: new Float32Array(frames.flatMap(() => [0, 100, 0])) }
}

const I = [0, 0, 0, ONE]
const QZ = [0, 0, H, H] // +90 degrees about z
const baked = bakeSkinRows({ parents: PARENTS, rest: REST, bind: BIND, leg: 80, clips: [clip([[I, I, I], [I, QZ, I]])] })

describe('bone positions from baked rows', () => {
  it('finds each bone origin in bind space', () => {
    const out = [0, 0, 0]
    bindBoneOrigin(BIND, 2, out)
    expect(out).toEqual([30, 150, 0].map((v) => expect.closeTo(v, 4)))
  })

  it('poses the origin exactly where forward kinematics puts the bone', () => {
    const origin = [0, 0, 0]
    const out = [0, 0, 0]
    bindBoneOrigin(BIND, 2, origin)
    // Rest: unchanged.
    skinPointBlended(baked.data, baked.width, 0, 0, 0, 2, origin[0], origin[1], origin[2], out)
    out.forEach((v, i) => expect(v).toBeCloseTo([30, 150, 0][i], 2))
    // Bone 1 turned 90 degrees about z: the +x child now points +y.
    skinPointBlended(baked.data, baked.width, 1, 1, 0, 2, origin[0], origin[1], origin[2], out)
    out.forEach((v, i) => expect(v).toBeCloseTo([0, 180, 0][i], 2))
    // Half way between the rows, mixed like the shader mixes them.
    skinPointBlended(baked.data, baked.width, 0, 1, 0.5, 2, origin[0], origin[1], origin[2], out)
    out.forEach((v, i) => expect(v).toBeCloseTo([15, 165, 0][i], 2))
  })
})

const ROOT = 'public/people/'
const index = JSON.parse(readFileSync(`${ROOT}people.json`, 'utf8'))

function realAvatar(id: string): { avatar: Avatar; rows: Map<string, number> } {
  const meta = index.avatars.find((a: { id: string }) => a.id === id)
  const fileBytes = readFileSync(ROOT + meta.file)
  const bin = fileBytes.buffer.slice(fileBytes.byteOffset, fileBytes.byteOffset + fileBytes.byteLength)
  const animBytes = readFileSync(`${ROOT}anims.bin`)
  const anims = animBytes.buffer.slice(animBytes.byteOffset, animBytes.byteOffset + animBytes.byteLength)
  const bones = index.bones.length
  const metas = index.clips.filter((c: { sex: string }) => c.sex === meta.sex)
  const bind = new Float32Array(bin, meta.layout.bind.offset, meta.layout.bind.length)
  const out = bakeSkinRows({
    parents: index.parents,
    rest: new Float32Array(bin, meta.layout.rest.offset, meta.layout.rest.length),
    bind,
    leg: meta.leg,
    clips: metas.map((c: { frames: number; leg: number; quat: number; root: number }) => ({
      frames: c.frames,
      leg: c.leg,
      quat: new Int16Array(anims, c.quat, c.frames * bones * 4),
      root: new Float32Array(anims, c.root, c.frames * 3),
    })),
  })
  const rows = new Map<string, number>()
  metas.forEach((c: { name: string }, i: number) => rows.set(c.name, out.firstRow[i]))
  const avatar = { anim: { image: { data: out.data, width: out.width } }, bind } as unknown as Avatar
  return { avatar, rows }
}

describe('the real rig', () => {
  it('names the bones the indices claim, and has the hold clip', () => {
    for (const [i, name] of Object.entries(BONE_NAMES)) expect(index.bones[Number(i)]).toBe(name)
    expect(index.clips.some((c: { name: string }) => c.name === HOLD_CLIP)).toBe(true)
  })

  it('puts the right palm at the right side, facing in; up in front when holding', () => {
    for (const id of ['male-07', 'female-05']) {
      const { avatar, rows } = realAvatar(id)
      const palm = new Float32Array(6)
      palmInModel(avatar, rows.get('idle')!, 0, 0, palm)
      expect(palm[0]).toBeLessThan(-15) // the figure's right is -x
      expect(palm[1]).toBeGreaterThan(70)
      expect(palm[1]).toBeLessThan(100)
      expect(palm[3]).toBeGreaterThan(0.8) // facing the thigh
      palmInModel(avatar, rows.get(HOLD_CLIP)! + 96, 0, 0, palm)
      expect(palm[1]).toBeGreaterThan(110) // hand up at the chest
      expect(palm[2]).toBeGreaterThan(10) // in front
      expect(palm[4]).toBeGreaterThan(0.6) // palm up
    }
  })

  it('carries the palm into the world with the instance yaw, scale and group', () => {
    resetBodies()
    const { avatar, rows } = realAvatar('male-07')
    const palm = new Float32Array(6)
    const row = rows.get('idle')!
    palmInModel(avatar, row, row, 0, palm)
    // Group moved 10 m east; body faces -x (yaw -90 degrees), scaled 1.1.
    const group = { matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1] } }
    noteBody('p', avatar, group, 1, 2, 3, -Math.PI / 2, 1.1, row, row, 0)
    const hand: HandFrame = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, fx: 0, fz: 0 }
    expect(rightHandFrame(placedBody('p')!, hand)).toBe(true)
    const s = 1.1 * 0.01
    // rotateY(-90): x' = -z, z' = x
    expect(hand.x).toBeCloseTo(10 + 1 - palm[2] * s, 5)
    expect(hand.y).toBeCloseTo(2 + palm[1] * s, 5)
    expect(hand.z).toBeCloseTo(3 + palm[0] * s, 5)
    expect(hand.fx).toBeCloseTo(-1, 5)
    expect(hand.fz).toBeCloseTo(0, 5)
  })

  it('follows a body leant over (a swimmer laid flat), about its feet', () => {
    resetBodies()
    const { avatar, rows } = realAvatar('male-07')
    const palm = new Float32Array(6)
    const row = rows.get('idle')!
    palmInModel(avatar, row, row, 0, palm)
    const group = { matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] } }
    // Facing +z, laid flat forward: up the body becomes ahead, ahead becomes down.
    noteBody('p', avatar, group, 0, 0, 0, 0, 1, row, row, 0, Math.PI / 2)
    const hand: HandFrame = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, fx: 0, fz: 0 }
    expect(rightHandFrame(placedBody('p')!, hand)).toBe(true)
    expect(hand.x).toBeCloseTo(palm[0] * 0.01, 5)
    expect(hand.y).toBeCloseTo(-palm[2] * 0.01, 5)
    expect(hand.z).toBeCloseTo(palm[1] * 0.01, 5)
    expect(hand.fz).toBeCloseTo(1, 5)
  })

  it('asks the installed resolver which clip a standing body plays', () => {
    resetBodies()
    expect(standClipFor('x')).toBeNull()
    const off = setStandClipResolver((key) => (key === 'x' ? HOLD_CLIP : null))
    expect(standClipFor('x')).toBe(HOLD_CLIP)
    off()
    expect(standClipFor('x')).toBeNull()
  })
})
