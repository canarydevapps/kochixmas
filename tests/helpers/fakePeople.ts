/**
 * The real-people set, without the megabytes.
 *
 * `loadPeople()` fetches and bakes thirteen scanned figures, which needs a
 * browser. Everything that DECIDES who is a real person, where they stand and
 * which clip they show is plain arithmetic over `People`, so the tests build
 * one from the real index (`public/people/people.json`) with a three-vertex
 * stand-in for every mesh: the same avatar ids, the same clips with their real
 * lengths and gait speeds, the same row layout `assets.ts` bakes. A clip name
 * that does not exist in the shipped files does not exist here either, which
 * is the mistake these tests are for.
 */
import { readFileSync } from 'node:fs'
import { BufferAttribute, BufferGeometry, DataTexture, Texture } from 'three'
import { CM, type Avatar, type ClipRows, type People, type Sex } from '../../src/world/people/assets'

type Index = {
  avatars: { id: string; sex: Sex; child: boolean; height: number; triangles: number; leg: number }[]
  clips: { name: string; sex: Sex; frames: number; duration: number; speed: number; leg: number }[]
}

export function readPeopleIndex(): Index {
  return JSON.parse(
    readFileSync(new URL('../../public/people/people.json', import.meta.url), 'utf8'),
  ) as Index
}

export function fakePeople(): People {
  const index = readPeopleIndex()
  const avatars = index.avatars.map((meta): Avatar => {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(9), 3))
    const clips = new Map<string, ClipRows>()
    let row = 0
    for (const clip of index.clips) {
      if (clip.sex !== meta.sex) continue
      clips.set(clip.name, {
        name: clip.name,
        row,
        frames: clip.frames,
        duration: clip.duration,
        speed: (clip.speed * CM * meta.leg) / (clip.leg || meta.leg),
        loops: true,
      })
      row += clip.frames
    }
    return {
      id: meta.id,
      sex: meta.sex,
      child: meta.child,
      height: meta.height * CM,
      triangles: meta.triangles,
      geometry,
      atlas: new Texture(),
      anim: new DataTexture(new Float32Array(4), 1, 1),
      clips,
    }
  })
  const clipNames = [...new Set(index.clips.map((clip) => clip.name))].filter((name) =>
    avatars.every((avatar) => avatar.clips.has(name)),
  )
  return { avatars, clipNames }
}

/** The clip a baked row belongs to, for one avatar. */
export function clipAtRow(avatar: Avatar, row: number): string | null {
  for (const clip of avatar.clips.values()) {
    if (row >= clip.row && row < clip.row + clip.frames) return clip.name
  }
  return null
}
