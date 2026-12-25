/**
 * Holding something and taking a bite, on a renderer with no skeleton: the
 * hold- and bite- clips baked at load differ from their base ONLY in the right
 * arm, and a bite mixes the hold row with the same frame of the bite clip.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  ARM_ROOT,
  BITE_PREFIX,
  CARRY_BASES,
  HOLD_PREFIX,
  NOT_CARRYING,
  applyBite,
  armBones,
  carryClipFor,
  carryClips,
  carryFor,
  setCarryResolver,
  type SourceClip,
} from '../../src/world/people/carryClips'
import type { ClipRows } from '../../src/world/people/assets'

const index = JSON.parse(readFileSync('public/people/people.json', 'utf8'))

function sources(sex: string): SourceClip[] {
  const bytes = readFileSync('public/people/anims.bin')
  const anims = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  const bones = index.bones.length
  return index.clips
    .filter((c: { sex: string }) => c.sex === sex)
    .map((c: { name: string; frames: number; duration: number; speed: number; leg: number; quat: number; root: number }) => ({
      name: c.name,
      frames: c.frames,
      duration: c.duration,
      speed: c.speed,
      leg: c.leg,
      quat: new Int16Array(anims, c.quat, c.frames * bones * 4),
      root: new Float32Array(anims, c.root, c.frames * 3),
    }))
}

describe('carry clips', () => {
  it('finds the right arm: the clavicle and everything below it', () => {
    const arm = armBones(index.parents, index.bones)
    expect(index.bones[arm[0]]).toBe(ARM_ROOT)
    expect(arm.map((b) => index.bones[b])).toContain('Bip01_R_Hand')
    expect(arm.map((b) => index.bones[b])).not.toContain('Bip01_L_Hand')
    expect(arm.map((b) => index.bones[b])).not.toContain('Bip01_Head')
  })

  it('bakes hold- and bite- versions that change nothing but the right arm', () => {
    for (const sex of ['m', 'f']) {
      const base = sources(sex)
      const extra = carryClips(index.parents, index.bones, base)
      expect(extra.length).toBe(CARRY_BASES.length * 2)
      const arm = new Set(armBones(index.parents, index.bones))
      const bones = index.bones.length
      const walk = base.find((c) => c.name === 'walk')!
      const holdWalk = extra.find((c) => c.name === HOLD_PREFIX + 'walk')!
      const biteWalk = extra.find((c) => c.name === BITE_PREFIX + 'walk')!
      expect(holdWalk.frames).toBe(walk.frames)
      expect(holdWalk.speed).toBe(walk.speed)
      expect(holdWalk.duration).toBe(walk.duration)
      for (let f = 0; f < walk.frames; f++) {
        for (let b = 0; b < bones; b++) {
          for (let k = 0; k < 4; k++) {
            const o = (f * bones + b) * 4 + k
            if (!arm.has(b)) {
              expect(holdWalk.quat[o]).toBe(walk.quat[o])
              expect(biteWalk.quat[o]).toBe(walk.quat[o])
            }
          }
        }
      }
      // A long idle is resampled, over the same seconds.
      const holdIdle = extra.find((c) => c.name === HOLD_PREFIX + 'idle')!
      expect(holdIdle.frames).toBeLessThanOrEqual(96)
      expect(holdIdle.duration).toBe(base.find((c) => c.name === 'idle')!.duration)
    }
  })

  it('raises the hand by mixing the same frame of the bite clip', () => {
    const rows = (name: string, row: number, frames: number): ClipRows => ({ name, row, frames, duration: 1, speed: 1, loops: true })
    const clips = new Map<string, ClipRows>([
      ['walk', rows('walk', 0, 26)],
      ['hold-walk', rows('hold-walk', 100, 26)],
      ['bite-walk', rows('bite-walk', 200, 26)],
    ])
    expect(carryClipFor(clips, 'walk')?.name).toBe('hold-walk')
    expect(carryClipFor(clips, 'wave')).toBeUndefined()
    const head = { clip: clips.get('hold-walk')!, rowA: 107, rowB: 107, blend: 0 }
    applyBite(clips, head, 0.6)
    expect(head.rowB).toBe(207)
    expect(head.blend).toBeCloseTo(0.6)
    // Not during a cross-fade, nor on a clip with no bite version.
    const fading = { clip: clips.get('hold-walk')!, rowA: 3, rowB: 107, blend: 0.4 }
    applyBite(clips, fading, 1)
    expect(fading).toMatchObject({ rowB: 107, blend: 0.4 })
    const plain = { clip: clips.get('walk')!, rowA: 3, rowB: 3, blend: 0 }
    applyBite(clips, plain, 1)
    expect(plain).toMatchObject({ rowB: 3, blend: 0 })
  })

  it('asks whoever is installed what each hand is doing', () => {
    expect(carryFor('a')).toBe(NOT_CARRYING)
    const off = setCarryResolver((key) => (key === 'a' ? 0.5 : NOT_CARRYING))
    expect(carryFor('a')).toBe(0.5)
    expect(carryFor('b')).toBe(NOT_CARRYING)
    off()
    expect(carryFor('a')).toBe(NOT_CARRYING)
  })
})
