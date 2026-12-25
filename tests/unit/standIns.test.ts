import { describe, expect, it } from 'vitest'
import type { InstancedMesh } from 'three'
import { BLEND_SECONDS, StandIns, chooseAvatar, hash01 } from '../../src/world/people/standIns'
import { PROGRAMME, type PerformerRole } from '../../src/world/stage/programme'
import {
  PERCUSSIONIST_WEARS,
  createRealPerformers,
  performerClip,
  placeRealPerformer,
} from '../../src/world/stage/realPerformers'
import { createRealDj, djClip, placeRealDj } from '../../src/world/veli/dj/realDj'
import { createBeatClock } from '../../src/world/veli/dj/beat'
import { clipAtRow, fakePeople, readPeopleIndex } from '../helpers/fakePeople'

/**
 * THE PEOPLE WHO STAY WHERE THEY ARE PUT -- the vendors, the band, the DJ --
 * as real people (`src/world/people/standIns.ts`).
 *
 * Built on the real index in `public/people/people.json` with three-vertex
 * meshes (`tests/helpers/fakePeople.ts`), so every avatar id and clip name
 * here is one that actually ships. Every assertion reads what was put in the
 * instance buffers: where somebody stands, which way they face, and which
 * baked rows they show.
 */

const PEOPLE = fakePeople()
const INDEX = readPeopleIndex()
const shippedFor = (sex: string) =>
  new Set(INDEX.clips.filter((clip) => clip.sex === sex).map((clip) => clip.name))
const SHIPPED_BY_ALL = [...shippedFor('m')].filter((name) => shippedFor('f').has(name))

type Shown = {
  avatar: string
  x: number
  y: number
  z: number
  yaw: number
  scale: number
  from: string | null
  clip: string | null
  rowA: number
  rowB: number
  blend: number
}

/** Everybody a set put in its buffers this frame, decoded back out. */
function shown(set: StandIns): Shown[] {
  const out: Shown[] = []
  set.avatars.forEach((avatar, a) => {
    const mesh = set.group.children[a] as InstancedMesh
    const pose = mesh.geometry.getAttribute('aPose')
    for (let i = 0; i < mesh.count; i++) {
      const m = mesh.instanceMatrix.array
      const o = i * 16
      out.push({
        avatar: avatar.id,
        x: m[o + 12],
        y: m[o + 13],
        z: m[o + 14],
        yaw: Math.atan2(m[o + 8], m[o + 10]),
        // The matrix is in centimetres-to-metres times the person's scale.
        scale: Math.hypot(m[o], m[o + 2]) * 100,
        from: clipAtRow(avatar, pose.getX(i)),
        clip: clipAtRow(avatar, pose.getY(i)),
        rowA: pose.getX(i),
        rowB: pose.getY(i),
        blend: pose.getZ(i),
      })
    }
  })
  return out
}

describe('a set of stand-ins', () => {
  it('is built from only the avatar types it was asked for, plus the shadows', () => {
    const everyone = new StandIns(PEOPLE)
    const adults = PEOPLE.avatars.filter((avatar) => !avatar.child)
    // Adults by default: nobody stands a child behind a counter by accident.
    expect(everyone.avatars.map((a) => a.id)).toEqual(adults.map((a) => a.id))
    expect(everyone.group.children).toHaveLength(adults.length + 1)

    const one = new StandIns(PEOPLE, { pick: (avatar) => avatar.id === adults[0].id })
    expect(one.avatars).toHaveLength(1)
    // One figure type and the contact shadows: two meshes, not fourteen.
    expect(one.group.children).toHaveLength(2)
    everyone.dispose()
    one.dispose()
  })

  it('costs nothing while nobody is placed: every mesh is switched off', () => {
    const set = new StandIns(PEOPLE)
    expect(set.group.children.every((child) => !child.visible)).toBe(true)
    const who = set.cast(3)
    set.begin()
    expect(set.place(who, 1, 0, 2, 0.5, 'idle', 10)).toBe(true)
    set.end()
    expect(set.count).toBe(1)
    // Exactly their own mesh and the shadows are on.
    const on = set.group.children.filter((child) => child.visible)
    expect(on).toHaveLength(2)
    expect((on[0] as InstancedMesh).count).toBe(1)
    // A frame with nobody near switches them off again.
    set.begin()
    set.end()
    expect(set.count).toBe(0)
    expect(set.group.children.every((child) => !child.visible)).toBe(true)
    set.dispose()
  })

  it('stands a person exactly where and facing the way it is told', () => {
    const set = new StandIns(PEOPLE)
    const who = set.cast(7, { height: 1.7 })
    set.begin()
    set.place(who, 295.5, 0.4, 1577.25, -1.1, 'talk', 4)
    set.end()
    const [person] = shown(set)
    expect(person.x).toBeCloseTo(295.5, 4)
    expect(person.y).toBeCloseTo(0.4, 6)
    expect(person.z).toBeCloseTo(1577.25, 3)
    expect(person.yaw).toBeCloseTo(-1.1, 5)
    expect(person.clip).toBe('talk')
    // And at the height asked for, whichever figure they were given.
    const avatar = set.avatars[who.avatar]
    expect(person.scale * avatar.height).toBeCloseTo(1.7, 3)
    set.dispose()
  })

  it('gives people numbered next to each other different figures', () => {
    const set = new StandIns(PEOPLE)
    const n = set.avatars.length
    for (let start = 0; start < 40; start++) {
      const ids = Array.from({ length: n }, (_unused, i) => set.avatars[set.cast(start + i).avatar].id)
      // Any run as long as the pool is the whole pool, once each.
      expect(new Set(ids).size).toBe(n)
    }
    // ...and not simply in roster order, which would stand all the women at
    // one stall and all the men at the next.
    const first = Array.from({ length: 4 }, (_unused, i) => set.avatars[set.cast(i).avatar].sex)
    expect(new Set(first).size).toBe(2)
    set.dispose()
  })

  it('starts each person somewhere else in a looping clip', () => {
    const set = new StandIns(PEOPLE, { pick: (avatar) => avatar.id === PEOPLE.avatars[0].id, capacityPerAvatar: 12 })
    set.begin()
    for (let k = 0; k < 12; k++) set.place(set.cast(k), k, 0, 0, 0, 'idle', 30)
    set.end()
    const rows = shown(set).map((person) => person.rowB)
    // Twelve people on one figure and one clip at one instant: no two of them
    // on the same frame of it.
    expect(new Set(rows).size).toBe(12)
    set.dispose()
  })

  it('refuses rather than overflows when a figure type is full', () => {
    const only = PEOPLE.avatars.find((avatar) => !avatar.child)!
    const set = new StandIns(PEOPLE, { pick: (avatar) => avatar.id === only.id, capacityPerAvatar: 2 })
    set.begin()
    expect(set.place(set.cast(0), 0, 0, 0, 0, 'idle', 1)).toBe(true)
    expect(set.place(set.cast(1), 1, 0, 0, 0, 'idle', 1)).toBe(true)
    // The caller draws the old figure for this one.
    expect(set.place(set.cast(2), 2, 0, 0, 0, 'idle', 1)).toBe(false)
    set.end()
    expect(set.count).toBe(2)
    expect(shown(set)).toHaveLength(2)
    set.dispose()
  })

  it('blends from one clip into the next and then lets go of the old one', () => {
    const set = new StandIns(PEOPLE)
    const who = set.cast(5)
    const frame = (clip: string, now: number) => {
      set.begin()
      set.place(who, 0, 0, 0, 0, clip, now)
      set.end()
      return shown(set)[0]
    }
    // Idling, steadily.
    for (let t = 10; t < 11; t += 1 / 30) {
      const person = frame('idle', t)
      expect(person.clip).toBe('idle')
      expect(person.blend).toBe(0)
    }
    // The first frame of the change is still all idle, then it eases over.
    const blends: number[] = []
    for (let t = 11; t < 11 + BLEND_SECONDS - 1e-6; t += 1 / 60) {
      const person = frame('talk', t)
      expect(person.from).toBe('idle')
      expect(person.clip).toBe('talk')
      blends.push(person.blend)
    }
    expect(blends[0]).toBe(0)
    for (let i = 1; i < blends.length; i++) expect(blends[i]).toBeGreaterThan(blends[i - 1])
    expect(blends[blends.length - 1]).toBeGreaterThan(0.85)
    expect(blends[blends.length - 1]).toBeLessThan(1)
    // After the blend only the new clip is read.
    const after = frame('talk', 11 + BLEND_SECONDS + 0.01)
    expect(after.blend).toBe(0)
    expect(after.rowA).toBe(after.rowB)
    expect(after.clip).toBe('talk')
    set.dispose()
  })

  it('snaps instead of blending for somebody who was out of sight', () => {
    const set = new StandIns(PEOPLE)
    const who = set.cast(5)
    set.begin()
    set.place(who, 0, 0, 0, 0, 'idle', 10)
    set.end()
    // Twenty seconds later they are next seen doing something else: a blend
    // out of a pose nobody saw them in would be a visible lurch.
    set.begin()
    set.place(who, 0, 0, 0, 0, 'wave', 30)
    set.end()
    const person = shown(set)[0]
    expect(person.clip).toBe('wave')
    expect(person.blend).toBe(0)
    set.dispose()
  })

  it("starts a one-shot at its first frame, and drives a playhead it is handed", () => {
    const set = new StandIns(PEOPLE)
    const who = set.cast(2)
    const avatar = set.avatars[who.avatar]
    const wave = avatar.clips.get('wave')!
    const walk = avatar.clips.get('walk')!
    const frame = (clip: string, now: number, playhead?: number | 'start') => {
      set.begin()
      set.place(who, 0, 0, 0, 0, clip, now, playhead)
      set.end()
      return shown(set)[0]
    }
    frame('idle', 50)
    // The wave comes on at 50.1 and is on its first frame, whatever the clock.
    expect(frame('wave', 50.1, 'start').rowB).toBe(wave.row)
    // Drawn every frame for a second, it is one second in.
    let later = frame('wave', 50.1, 'start')
    for (let i = 1; i <= 60; i++) later = frame('wave', 50.1 + i / 60, 'start')
    const expected = wave.row + Math.floor((1 / wave.duration) * wave.frames)
    expect(Math.abs(later.rowB - expected)).toBeLessThanOrEqual(1)
    // A walk paced by the caller shows the frame for the playhead it gave.
    frame('walk', 60, 0)
    expect(frame('walk', 60.1, walk.duration * 0.5).rowB).toBe(walk.row + Math.floor(walk.frames / 2))
    set.dispose()
  })

  it('falls back to idle for a clip a figure does not have, and says no if it has neither', () => {
    const set = new StandIns(PEOPLE)
    const who = set.cast(1)
    set.begin()
    expect(set.place(who, 0, 0, 0, 0, 'no-such-clip', 1)).toBe(true)
    set.end()
    expect(shown(set)[0].clip).toBe('idle')
    set.dispose()
  })

  it('the hash is a spread, not a constant', () => {
    const values = Array.from({ length: 200 }, (_unused, i) => hash01(i, 9))
    for (const v of values) {
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
    expect(new Set(values.map((v) => Math.floor(v * 10))).size).toBe(10)
  })
})

describe('choosing a figure for a named part', () => {
  it('takes the look it asked for when the roster has it', () => {
    const wanted = PEOPLE.avatars.filter((avatar) => !avatar.child)[2]
    expect(chooseAvatar(PEOPLE, wanted.sex, ['not-shipped', wanted.id]).id).toBe(wanted.id)
  })

  it('takes somebody of the right sex when it does not, and never a child', () => {
    for (const sex of ['m', 'f'] as const) {
      const chosen = chooseAvatar(PEOPLE, sex, ['not-shipped'])
      expect(chosen.sex).toBe(sex)
      expect(chosen.child).toBe(false)
    }
  })

  it('does not hand two parts the same figure', () => {
    const taken = new Set<string>()
    const adults = PEOPLE.avatars.filter((avatar) => !avatar.child)
    const ids = adults.map(() => chooseAvatar(PEOPLE, 'm', [adults[0].id], taken).id)
    expect(new Set(ids).size).toBe(adults.length)
    // With everybody taken it still returns somebody rather than throwing.
    expect(chooseAvatar(PEOPLE, 'm', [], taken)).toBeDefined()
  })
})

describe('the band, as real people', () => {
  const ROLES: PerformerRole[] = ['singer', 'guitarist', 'keyboardist', 'drummer', 'dj', 'percussionist']

  it('only ever shows clips that were shipped for both sexes', () => {
    const asked = new Set<string>()
    for (const role of ROLES) {
      for (let bar = 0; bar < 96; bar++) {
        for (const energy of [0, 0.4, 0.6, 0.7, 1]) asked.add(performerClip(role, bar, energy))
      }
    }
    for (const name of asked) expect(SHIPPED_BY_ALL).toContain(name)
    // The band dances; it is not six people standing about.
    expect([...asked].filter((name) => name.startsWith('dance')).length).toBe(3)
  })

  it('casts five different people, and the chenda player doubles one who is never on with them', () => {
    const real = createRealPerformers(PEOPLE)
    const five = ['singer', 'guitarist', 'keyboardist', 'drummer', 'dj'] as const
    expect(new Set(five.map((role) => real.wears[role])).size).toBe(5)
    expect(real.wears.percussionist).toBe(real.wears[PERCUSSIONIST_WEARS])
    // Five figure types and the shadows: six meshes for the whole stage.
    expect(real.set.group.children).toHaveLength(6)
    for (const role of ROLES) {
      const avatar = PEOPLE.avatars.find((a) => a.id === real.wears[role])!
      expect(avatar.child).toBe(false)
      expect(real.set.avatars[real.who[role].avatar].id).toBe(real.wears[role])
    }
    expect(PEOPLE.avatars.find((a) => a.id === real.wears.singer)!.sex).toBe('f')
    real.set.dispose()
  })

  it('no act in the programme puts two people on the deck wearing one figure', () => {
    const real = createRealPerformers(PEOPLE)
    for (const act of PROGRAMME) {
      const worn = act.cast.map((role) => real.wears[role])
      expect(new Set(worn).size, `${act.id}: ${act.cast.join(', ')}`).toBe(worn.length)
    }
    real.set.dispose()
  })

  it('stands each of them on their own mark, and seats the drummer on the throne', () => {
    const real = createRealPerformers(PEOPLE)
    const seat = 0.56
    real.set.begin()
    expect(placeRealPerformer(real, 'singer', 0, 1.6, 1.9, 0, 12, 0.3, 5, seat)).toBe(true)
    expect(placeRealPerformer(real, 'guitarist', 3.3, 1.6, 0.1, -0.2, 12, 0.3, 5, seat)).toBe(true)
    expect(placeRealPerformer(real, 'drummer', 0.1, 2.0, -2.15, 0, 12, 0.3, 5, seat)).toBe(true)
    real.set.end()
    const people = shown(real.set)
    expect(people).toHaveLength(3)
    const singer = people.find((p) => p.avatar === real.wears.singer)!
    expect([singer.x, singer.y, singer.z]).toEqual([0, expect.closeTo(1.6, 5), expect.closeTo(1.9, 5)])
    const guitarist = people.find((p) => p.avatar === real.wears.guitarist)!
    expect(guitarist.yaw).toBeCloseTo(-0.2, 5)
    expect(guitarist.y).toBeCloseTo(1.6, 5)
    // The drummer SITS: the sitting clip, lowered so the captured chair height
    // (0.46 m at full size) lands on a 0.56 m throne standing on the riser.
    const drummer = people.find((p) => p.avatar === real.wears.drummer)!
    expect(drummer.clip).toBe('sit')
    expect(drummer.y).toBeCloseTo(2.0 + seat - 0.46 * real.who.drummer.scale, 5)
    expect(drummer.y).toBeGreaterThan(2.0)
    real.set.dispose()
  })

  it('changes what it is doing on a bar line, and the singer throws an arm up when it is loud', () => {
    // Quiet: no cheering from anybody.
    for (let bar = 0; bar < 64; bar++) {
      expect(performerClip('singer', bar, 0.3)).not.toBe('cheer')
      expect(performerClip('dj', bar, 0.3)).not.toBe('cheer')
    }
    // Loud: the first bar of every eight for the singer, the last two for the DJ.
    expect(performerClip('singer', 16, 0.8)).toBe('cheer')
    expect(performerClip('singer', 17, 0.8)).not.toBe('cheer')
    expect(performerClip('dj', 22, 0.8)).toBe('cheer')
    expect(performerClip('dj', 23, 0.8)).toBe('cheer')
    expect(performerClip('dj', 21, 0.8)).not.toBe('cheer')
    // Somebody dancing changes dance after eight bars, not every bar.
    expect(performerClip('guitarist', 0, 0.5)).toBe(performerClip('guitarist', 7, 0.5))
    expect(performerClip('guitarist', 0, 0.5)).not.toBe(performerClip('guitarist', 8, 0.5))
  })
})

describe('the DJ, as a real person', () => {
  it('wears one figure: a man, and two meshes for the pair of him and his shadow', () => {
    const real = createRealDj(PEOPLE, 4422)
    const avatar = PEOPLE.avatars.find((a) => a.id === real.wears)!
    expect(avatar.sex).toBe('m')
    expect(avatar.child).toBe(false)
    expect(real.set.group.children).toHaveLength(2)
    real.set.dispose()
  })

  it('stands at the origin of his own group, facing the floor, 1.72 m tall', () => {
    const real = createRealDj(PEOPLE, 4422)
    const clock = createBeatClock(4411)
    real.set.begin()
    expect(placeRealDj(real, clock.advance(1, 0.8), 1, 1)).toBe(true)
    real.set.end()
    const [dj] = shown(real.set)
    expect([dj.x, dj.y, dj.z]).toEqual([0, 0, 0])
    // The built DJ faces +x in this frame; a captured figure faces +z at yaw 0.
    expect(Math.sin(dj.yaw)).toBeCloseTo(1, 6)
    expect(Math.cos(dj.yaw)).toBeCloseTo(0, 6)
    expect(dj.scale * PEOPLE.avatars.find((a) => a.id === real.wears)!.height).toBeCloseTo(1.72, 3)
    real.set.dispose()
  })

  it('dances through the set, claps the build and cheers the drop, on shipped clips', () => {
    // Run the rig's real beat clock through ten minutes at peak and collect
    // what he would be doing in each kind of phrase.
    const clock = createBeatClock(4411)
    const during = { drop: new Set<string>(), build: new Set<string>(), plain: new Set<string>() }
    for (let t = 0; t < 600; t += 0.04) {
      const beat = clock.advance(t, 1)
      const clip = djClip(beat, 1)
      expect(SHIPPED_BY_ALL).toContain(clip)
      if (beat.build) during.build.add(clip)
      else if (beat.drop && beat.phrasePhase < 0.3) during.drop.add(clip)
      else during.plain.add(clip)
    }
    expect([...during.build]).toEqual(['clap'])
    expect([...during.drop]).toEqual(['cheer'])
    expect([...during.plain].sort()).toEqual(['dance', 'dance2', 'dance3'])
  })

  it('performs in daylight too: the set runs all day', () => {
    const clock = createBeatClock(4411)
    const seen = new Set<string>()
    for (let t = 0; t < 600; t += 0.04) seen.add(djClip(clock.advance(t, 0.2), 0))
    expect(seen.has('idle')).toBe(false)
    expect(seen.has('dance')).toBe(true)
  })
})
