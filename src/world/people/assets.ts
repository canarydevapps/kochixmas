/**
 * Load the real-people assets: Microsoft Rocketbox avatars and motion-capture
 * clips (MIT licence — public/people/LICENSE-rocketbox.md), converted to small
 * binary files by tools/people/convert.mjs and tools/people/textures.py.
 *
 * Nothing here runs until `loadPeople()` is called, and nothing it loads is in
 * the JavaScript bundle: the world can show its first frame with the code-built
 * figures and swap the real ones in when they arrive.
 */

import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  FloatType,
  LinearMipmapLinearFilter,
  NearestFilter,
  RGBAFormat,
  SRGBColorSpace,
  Sphere,
  TextureLoader,
  Vector3,
  type Texture,
} from 'three'
import type { BakeClip } from './bake'
import { BakePool } from './bakeAsync'
import { asBakeClip, carryClips, type SourceClip } from './carryClips'
import { rideClips } from './rideClips'
import { swimClips } from './swimClips'

export type Sex = 'm' | 'f'

interface Section {
  offset: number
  length: number
}

interface AvatarMeta {
  id: string
  source: string
  sex: Sex
  child: boolean
  file: string
  texture: string
  vertices: number
  triangles: number
  /** Standing height in cm. */
  height: number
  footY: number
  hipHeight: number
  leg: number
  layout: Record<
    'position' | 'rest' | 'bind' | 'index' | 'uv' | 'normal' | 'skinIndex' | 'skinWeight',
    Section
  >
}

interface ClipMeta {
  name: string
  sex: Sex
  kind: 'cycle' | 'pose'
  frames: number
  duration: number
  /** Ground speed the cycle was captured at, cm/s. 0 for a clip that stays put. */
  speed: number
  leg: number
  quat: number
  root: number
}

interface PeopleIndex {
  fps: number
  bones: string[]
  parents: number[]
  avatars: AvatarMeta[]
  clips: ClipMeta[]
}

/** Where one clip sits in an avatar's baked texture. */
export interface ClipRows {
  name: string
  /** First row of the clip. */
  row: number
  frames: number
  /** Seconds one pass of the clip takes at normal speed. */
  duration: number
  /** Ground speed of a locomotion cycle in m/s, for THIS avatar's legs. */
  speed: number
  loops: boolean
}

export interface Avatar {
  id: string
  sex: Sex
  child: boolean
  /** Standing height in metres at scale 1. */
  height: number
  triangles: number
  geometry: BufferGeometry
  atlas: Texture
  /** Baked skin rows, see bake.ts. */
  anim: DataTexture
  clips: Map<string, ClipRows>
  /**
   * Inverse bind per bone (`TRANSFORM_STRIDE` floats each, see bake.ts), kept
   * so the CPU can find where a bone is: handBone.ts. Optional only so a
   * hand-built Avatar in a test need not carry one.
   */
  bind?: Float32Array
}

export interface People {
  avatars: Avatar[]
  /** Clip names every avatar has. */
  clipNames: string[]
}

/** Rocketbox models are authored in centimetres. */
export const CM = 0.01

function base(): string {
  const root = import.meta.env.BASE_URL ?? '/'
  return `${root.endsWith('/') ? root : `${root}/`}people/`
}

async function fetchBuffer(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`people: ${url} answered ${response.status}`)
  return response.arrayBuffer()
}

function loadTexture(url: string): Promise<Texture> {
  return new Promise((resolve, reject) => {
    new TextureLoader().load(
      url,
      (texture) => {
        texture.colorSpace = SRGBColorSpace
        texture.minFilter = LinearMipmapLinearFilter
        texture.anisotropy = 4
        resolve(texture)
      },
      undefined,
      () => reject(new Error(`people: could not load ${url}`)),
    )
  })
}

function buildGeometry(meta: AvatarMeta, bin: ArrayBuffer): BufferGeometry {
  const at = meta.layout
  const geometry = new BufferGeometry()
  const position = new Float32Array(bin, at.position.offset, at.position.length)
  geometry.setAttribute('position', new BufferAttribute(position, 3))
  geometry.setAttribute(
    'normal',
    new BufferAttribute(new Int8Array(bin, at.normal.offset, at.normal.length), 4, true),
  )
  geometry.setAttribute(
    'uv',
    new BufferAttribute(new Uint16Array(bin, at.uv.offset, at.uv.length), 2, true),
  )
  geometry.setAttribute(
    'aSkinIndex',
    new BufferAttribute(new Uint8Array(bin, at.skinIndex.offset, at.skinIndex.length), 4, false),
  )
  geometry.setAttribute(
    'aSkinWeight',
    new BufferAttribute(new Uint8Array(bin, at.skinWeight.offset, at.skinWeight.length), 4, true),
  )
  geometry.setIndex(new BufferAttribute(new Uint16Array(bin, at.index.offset, at.index.length), 1))
  // A posed figure can reach well outside its bind-pose box (a raised arm, a
  // dance step), and instances are placed by the shader, so the bounds are a
  // generous fixed sphere rather than something computed from the T-pose.
  geometry.boundingSphere = new Sphere(new Vector3(0, meta.height / 2, 0), meta.height)
  return geometry
}

async function bakeAvatar(
  pool: BakePool,
  index: PeopleIndex,
  meta: AvatarMeta,
  bin: ArrayBuffer,
  anims: ArrayBuffer,
): Promise<{ anim: DataTexture; clips: Map<string, ClipRows> }> {
  const bones = index.bones.length
  const sourceMetas = index.clips.filter((clip) => clip.sex === meta.sex)
  const sources: SourceClip[] = sourceMetas.map((clip) => ({
    name: clip.name,
    frames: clip.frames,
    duration: clip.duration,
    speed: clip.speed,
    leg: clip.leg,
    quat: new Int16Array(anims, clip.quat, clip.frames * bones * 4),
    root: new Float32Array(anims, clip.root, clip.frames * 3),
  }))
  // Plus the carrying and biting versions of the gaits, the idle and the sit:
  // the right arm up holding something, or up at the mouth (carryClips.ts).
  // ...and the sits a ride needs (a swing, a seesaw, a slide: rideClips.ts),
  // the sit with its legs and arms turned so nothing goes through the ground.
  const all = [
    ...sources,
    ...carryClips(index.parents, index.bones, sources),
    ...rideClips(meta.sex, index.parents, index.bones, sources),
    // ...and the water: treading, the crawl, wading (swimClips.ts).
    ...swimClips(index.parents, index.bones, sources),
  ]
  const metas = all.map(({ name, frames, duration, speed, leg }) => ({ name, frames, duration, speed, leg }))
  const bakeClips: BakeClip[] = all.map(asBakeClip)
  const baked = await pool.bake({
    parents: index.parents,
    rest: new Float32Array(bin, meta.layout.rest.offset, meta.layout.rest.length),
    bind: new Float32Array(bin, meta.layout.bind.offset, meta.layout.bind.length),
    leg: meta.leg,
    clips: bakeClips,
  })

  const anim = new DataTexture(baked.data, baked.width, baked.height, RGBAFormat, FloatType)
  anim.minFilter = NearestFilter
  anim.magFilter = NearestFilter
  anim.generateMipmaps = false
  /*
   * Stored on the GPU as half floats, uploaded from the float rows as they
   * are (WebGL2 converts RGBA FLOAT into an RGBA16F texture itself). Halves
   * the biggest thing the people put on the GPU -- 15 figures x ~4.3 MB of
   * 32-bit rows, ~65 MB, to ~32 MB -- and the first-frame upload with it.
   * Precision is ample: quaternions are unit, and translations are under
   * 2.56 m in cm, where a half float's step is at worst 1.25 mm.
   */
  anim.internalFormat = 'RGBA16F'
  anim.needsUpdate = true

  const clips = new Map<string, ClipRows>()
  metas.forEach((clip, i) => {
    clips.set(clip.name, {
      name: clip.name,
      row: baked.firstRow[i],
      frames: clip.frames,
      duration: clip.duration,
      speed: (clip.speed * CM * meta.leg) / (clip.leg || meta.leg),
      loops: true,
    })
  })
  return { anim, clips }
}

let pending: Promise<People> | null = null

/** Load everything once. Safe to call from several places. */
export function loadPeople(): Promise<People> {
  pending ??= (async () => {
    const root = base()
    const indexResponse = await fetch(`${root}people.json`)
    if (!indexResponse.ok) throw new Error(`people: index answered ${indexResponse.status}`)
    const index = (await indexResponse.json()) as PeopleIndex
    const anims = await fetchBuffer(`${root}anims.bin`)
    // Bakes on worker threads (bakeAsync.ts); gone again once everyone is in.
    const pool = new BakePool()
    let avatars: Avatar[]
    try {
      avatars = await Promise.all(
        index.avatars.map(async (meta): Promise<Avatar> => {
          const [bin, atlas] = await Promise.all([
            fetchBuffer(`${root}${meta.file}`),
            loadTexture(`${root}${meta.texture}`),
          ])
          const { anim, clips } = await bakeAvatar(pool, index, meta, bin, anims)
          return {
            id: meta.id,
            sex: meta.sex,
            child: meta.child,
            height: meta.height * CM,
            triangles: meta.triangles,
            geometry: buildGeometry(meta, bin),
            atlas,
            anim,
            clips,
            bind: new Float32Array(bin, meta.layout.bind.offset, meta.layout.bind.length),
          }
        }),
      )
    } finally {
      pool.dispose()
    }
    const clipNames = [...new Set(index.clips.map((clip) => clip.name))].filter((name) =>
      avatars.every((avatar) => avatar.clips.has(name)),
    )
    return { avatars, clipNames }
  })()
  // A failed load (a dropped connection, a file mid-rewrite) must not stick:
  // forget it so the next caller tries again.
  const attempt = pending
  attempt.catch(() => {
    if (pending === attempt) pending = null
  })
  return attempt
}

/**
 * The row of a clip's baked texture that shows it `time` seconds in. Rows are
 * frames, so this is also where playback speed is applied by the caller: pass a
 * time that advances faster to play faster.
 */
export function rowAt(clip: ClipRows, time: number): number {
  const phase = time / clip.duration
  const wrapped = phase - Math.floor(phase)
  return clip.row + Math.min(clip.frames - 1, Math.floor(wrapped * clip.frames))
}
