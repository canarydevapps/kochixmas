import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, normalize } from 'node:path'
import { deflateSync } from 'node:zlib'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { AudioEngine } from '../../src/audio/AudioEngine'
import { createDjMusic } from '../../src/audio/djMusic'
import { PA_AXIS, PLACES } from '../../src/audio/site'
import { hasMalayalam, malayalamIssues } from '../../src/lib/malayalamText'
import { createBeatClock, DJ_SEED } from '../../src/world/veli/dj/beat'
import { paintCard } from '../../src/world/veli/dj/djArt'
import {
  createMediaPicture,
  currentPlayback,
  currentTrack,
  requestPlaylist,
  resetPlaylistForTests,
  type DurationProbe,
} from '../../src/world/veli/dj/djMedia'
import { parsePlaylist, playlistPositionAt, PLAYLIST_CROSSFADE, trackWallTitle } from '../../src/world/veli/dj/djPlaylist'
import { SET_TRACKS } from '../../src/world/veli/dj/djSet'
import { paintOverlay } from '../../src/world/veli/dj/videoWall'

/*
 * THE OWNER'S DROP-IN PATH, end to end, with media synthesised here into a
 * temp folder (never public/): a playlist.json, two tiny WAV tones, a PNG
 * cover, and one entry whose file is missing. Served over real HTTP, read by
 * the real requestPlaylist, played by the real PA with a fake <audio>.
 */

/* ------------------------------------------------------------- media --- */

/** A mono 8 kHz 8-bit WAV: `seconds` of a quiet sine. */
function wav(seconds: number, hz = 440): Buffer {
  const rate = 8000
  const n = Math.round(seconds * rate)
  const b = Buffer.alloc(44 + n)
  b.write('RIFF', 0)
  b.writeUInt32LE(36 + n, 4)
  b.write('WAVE', 8)
  b.write('fmt ', 12)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20) // PCM
  b.writeUInt16LE(1, 22) // mono
  b.writeUInt32LE(rate, 24)
  b.writeUInt32LE(rate, 28) // byte rate
  b.writeUInt16LE(1, 32)
  b.writeUInt16LE(8, 34)
  b.write('data', 36)
  b.writeUInt32LE(n, 40)
  for (let i = 0; i < n; i++) b[44 + i] = 128 + Math.round(20 * Math.sin((2 * Math.PI * hz * i) / rate))
  return b
}

/** A solid-colour PNG, w x h. */
function png(w: number, h: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (buf: Buffer): number => {
    let c = 0xffffffff
    for (const byte of buf) c = (crcTable[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const c = Buffer.alloc(4)
    c.writeUInt32BE(crc(td))
    return Buffer.concat([len, td, c])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2 // RGB
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([200, 30, 90], y * (w * 3 + 1) + 1 + x * 3)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** The Node stand-in for the browser's <audio preload="metadata">: a WAV header read over HTTP. */
const wavProbe: DurationProbe = async (url) => {
  const res = await fetch(url)
  if (!res.ok) return null
  const b = Buffer.from(await res.arrayBuffer())
  if (b.toString('ascii', 0, 4) !== 'RIFF') return null
  return b.readUInt32LE(40) / b.readUInt32LE(28)
}

const A_SECONDS = 12
const B_SECONDS = 9

let dir = ''
let server: Server
let origin = ''

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'dj-dropin-'))
  const dj = join(dir, 'media', 'dj')
  mkdirSync(dj, { recursive: true })
  writeFileSync(join(dj, 'tone-a.wav'), wav(A_SECONDS, 440))
  writeFileSync(join(dj, 'tone-b.wav'), wav(B_SECONDS, 660))
  writeFileSync(join(dj, 'tone-a-cover.png'), png(16, 9))
  writeFileSync(
    join(dj, 'playlist.json'),
    JSON.stringify({
      tracks: [
        {
          title_ml: 'കൊച്ചി രാവുകൾ',
          title_en: 'Kochi Nights',
          artist: 'Test Band',
          audio: 'tone-a.wav',
          image: 'tone-a-cover.png',
          bpm: 120,
        },
        { title_ml: 'മറൈൻ ഡ്രൈവ്', title_en: 'Marine Drive', audio: 'tone-b.wav', image: 'no-such-cover.jpg' },
        { title_en: 'Not There', audio: 'missing-song.mp3' },
      ],
    }),
  )
  const only = join(dir, 'only-missing')
  mkdirSync(only, { recursive: true })
  writeFileSync(join(only, 'playlist.json'), JSON.stringify({ tracks: [{ title_en: 'Gone', audio: 'gone.m4a' }] }))

  server = createServer((req, res) => {
    const path = normalize(join(dir, decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/')))
    if (!path.startsWith(dir)) {
      res.writeHead(403).end()
      return
    }
    try {
      const body = readFileSync(path)
      res.writeHead(200, { 'content-length': body.length }).end(body)
    } catch {
      res.writeHead(404).end()
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  rmSync(dir, { recursive: true, force: true })
})

afterEach(() => {
  resetPlaylistForTests()
})

/* --------------------------------------------------- a fake browser --- */

class FakeAudio {
  static all: FakeAudio[] = []
  static loads = 0
  private url = ''
  loadedAt = -1
  currentTime = 0
  duration = Number.NaN
  paused = true
  readyState = 4
  seeking = false
  crossOrigin: string | null = null
  preload = ''
  onerror: (() => void) | null = null
  constructor() {
    FakeAudio.all.push(this)
  }
  get src(): string {
    return this.url
  }
  set src(url: string) {
    this.url = url
    this.loadedAt = FakeAudio.loads++
  }
  play(): Promise<void> {
    this.paused = false
    return Promise.resolve()
  }
  pause(): void {
    this.paused = true
  }
}

class Param {
  value: number
  constructor(v = 0) {
    this.value = v
  }
  setValueAtTime(v: number) {
    this.value = v
    return this
  }
  linearRampToValueAtTime(v: number) {
    this.value = v
    return this
  }
  exponentialRampToValueAtTime(v: number) {
    this.value = v
    return this
  }
  setTargetAtTime(v: number) {
    this.value = v
    return this
  }
  cancelScheduledValues() {
    return this
  }
}

class FakeNode {
  connect(n: unknown) {
    return n
  }
  disconnect() {}
}

function fakeEngine() {
  const ctx = {
    currentTime: 0,
    sampleRate: 48000,
    state: 'running',
    createGain: () => Object.assign(new FakeNode(), { gain: new Param(1) }),
    createBiquadFilter: () =>
      Object.assign(new FakeNode(), { type: 'lowpass', frequency: new Param(1000), Q: new Param(1), gain: new Param(0) }),
    createOscillator: () =>
      Object.assign(new FakeNode(), { type: 'sine', frequency: new Param(440), start() {}, stop() {}, onended: null }),
    createBufferSource: () => Object.assign(new FakeNode(), { buffer: null, start() {}, onended: null }),
    createBuffer: (_c: number, n: number) => ({ duration: n / 48000, getChannelData: () => new Float32Array(n) }),
    createDynamicsCompressor: () =>
      Object.assign(new FakeNode(), {
        threshold: new Param(),
        knee: new Param(),
        ratio: new Param(),
        attack: new Param(),
        release: new Param(),
      }),
    createStereoPanner: () => Object.assign(new FakeNode(), { pan: new Param(0) }),
    createMediaElementSource: () => new FakeNode(),
    createAnalyser: () =>
      Object.assign(new FakeNode(), { fftSize: 512, smoothingTimeConstant: 0, frequencyBinCount: 256, getByteFrequencyData() {} }),
  }
  const engine = {
    running: true,
    context: ctx,
    busNode: () => new FakeNode(),
    getMix: () => ({ music: 0.8, ambience: 0.8, voice: 0.8, muted: false }),
  } as unknown as AudioEngine
  return { ctx, engine }
}

const atBarrier = { x: PLACES.pa.x + PA_AXIS[0] * 4, z: PLACES.pa.z + PA_AXIS[1] * 4, yaw: 0, vx: 0, vz: 0 }

type Visitor = {
  music: ReturnType<typeof createDjMusic>
  frame(dt: number): void
  /** The deck that is up: the playing <audio> loaded most recently. */
  live(): FakeAudio | undefined
}

/**
 * The shared world: one clock, every <audio> element playing on in real time,
 * and each visitor's own frame loop (own AudioContext time, own decks).
 */
function makeWorld(start: number) {
  const visitors: Visitor[] = []
  const world = {
    now: start,
    step(seconds: number) {
      const dt = 1 / 30
      for (let t = 0; t < seconds - 1e-9; t += dt) {
        world.now += dt * 1000
        for (const el of FakeAudio.all) if (!el.paused) el.currentTime += dt
        for (const v of visitors) v.frame(dt)
      }
    },
    join(): Visitor {
      const { ctx, engine } = fakeEngine()
      const music = createDjMusic(engine, { worldNow: () => world.now })
      const clock = createBeatClock(DJ_SEED, { timeline: () => world.now })
      music.useClock(clock)
      const mine: FakeAudio[] = []
      let local = 0
      const v: Visitor = {
        music,
        frame(dt) {
          local += dt
          ctx.currentTime = local
          clock.advance(local, 0.5)
          const n0 = FakeAudio.all.length
          music.update(local * 1000, atBarrier, 0.5, 0)
          mine.push(...FakeAudio.all.slice(n0))
        },
        live() {
          return mine.filter((el) => !el.paused).sort((a, b) => b.loadedAt - a.loadedAt)[0]
        },
      }
      visitors.push(v)
      v.frame(1 / 30)
      return v
    },
  }
  return world
}

const g = globalThis as unknown as Record<string, unknown>

/* --------------------------------------------------------------- tests --- */

describe("the owner's drop-in playlist", () => {
  it('README extensions parse: .mp3, .m4a and .ogg are all accepted', () => {
    const t = parsePlaylist({ tracks: [{ audio: 'a.mp3' }, { audio: 'b.m4a' }, { audio: 'c.ogg' }, { audio: 'd.exe' }] })
    expect(t.map((x) => x.audio)).toEqual(['/media/dj/a.mp3', '/media/dj/b.m4a', '/media/dj/c.ogg'])
  })

  it('loads the list over HTTP, measures each file and skips the missing one', async () => {
    await requestPlaylist({ base: `${origin}/media/dj/`, probe: wavProbe })
    const seen = new Set<string>()
    const cycle = (A_SECONDS - PLAYLIST_CROSSFADE + (B_SECONDS - PLAYLIST_CROSSFADE)) * 1000
    for (let ms = 0; ms < cycle * 3; ms += 250) seen.add(currentTrack(1_800_000_000_000 + ms)?.titleEn ?? 'none')
    expect([...seen].sort()).toEqual(['Kochi Nights', 'Marine Drive'])
  })

  it('every visitor hears the same song at the same second (the world clock)', async () => {
    await requestPlaylist({ base: `${origin}/media/dj/`, probe: wavProbe })
    g.Audio = FakeAudio
    g.window = globalThis
    try {
      // Start of Kochi Nights' turn, from the shared schedule itself.
      let start = 1_800_000_000_000
      while (currentPlayback(start)?.index !== 0 || (currentPlayback(start)?.seconds ?? 9) > 0.05) start += 50
      const world = makeWorld(start)
      const early = world.join()
      world.step(2) // the first visitor has been listening for 2 s...
      const late = world.join() // ...then a second one walks up
      world.step(3)
      const a = early.live()
      const b = late.live()
      expect(a?.src).toBe(`${origin}/media/dj/tone-a.wav`)
      expect(b?.src).toBe(a?.src)
      expect(a).not.toBe(b)
      const expected = currentPlayback(world.now)?.seconds ?? -1
      expect(expected).toBeGreaterThan(4.5)
      expect(Math.abs((a?.currentTime ?? -9) - expected)).toBeLessThan(0.4)
      expect(Math.abs((b?.currentTime ?? -9) - expected)).toBeLessThan(0.4)
      expect(early.music.stats().playing).toBe('Kochi Nights')
      expect(late.music.stats().section).toBe('song')

      // A stalled player drifts; the PA pulls it back onto the world's second.
      if (b) b.currentTime -= 2
      world.step(0.2)
      expect(Math.abs((b?.currentTime ?? -9) - (currentPlayback(world.now)?.seconds ?? -1))).toBeLessThan(0.4)

      // ...and moves on to the next track at the same moment for both.
      world.step(A_SECONDS - PLAYLIST_CROSSFADE - 5.2 + 0.3)
      expect(currentTrack(world.now)?.titleEn).toBe('Marine Drive')
      expect(early.live()?.src).toBe(`${origin}/media/dj/tone-b.wav`)
      expect(late.live()?.src).toBe(`${origin}/media/dj/tone-b.wav`)
      expect(early.live()?.currentTime ?? 9).toBeLessThan(0.5)
      expect(early.music.stats().playing).toBe('Marine Drive')
      // The missing third entry is skipped: Kochi Nights comes round again.
      world.step(B_SECONDS - PLAYLIST_CROSSFADE)
      expect(early.live()?.src).toBe(`${origin}/media/dj/tone-a.wav`)
      expect(late.live()?.src).toBe(`${origin}/media/dj/tone-a.wav`)
    } finally {
      delete g.Audio
      delete g.window
    }
  })

  it('shows the cover on the wall, and a title card when the cover is missing', async () => {
    await requestPlaylist({ base: `${origin}/media/dj/`, probe: wavProbe })
    // A minimal DOM: <img> loads over HTTP and reads the PNG's size.
    class FakeImage {
      naturalWidth = 0
      naturalHeight = 0
      decoding = ''
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(url: string) {
        void fetch(url).then(async (res) => {
          if (!res.ok) return this.onerror?.()
          const b = Buffer.from(await res.arrayBuffer())
          this.naturalWidth = b.readUInt32BE(16)
          this.naturalHeight = b.readUInt32BE(20)
          this.onload?.()
        })
      }
    }
    g.Image = FakeImage
    g.document = { createElement: () => ({}) }
    try {
      let atA = 1_800_000_000_000
      while (currentPlayback(atA)?.index !== 0) atA += 500
      let atB = atA
      while (currentPlayback(atB)?.index !== 1) atB += 500
      // createMediaPicture reads currentTrack() on the world clock: pin it.
      const { serverClock } = await import('../../src/net/serverClock')
      const pinned = serverClock as unknown as { readLocalTime: () => number }
      const savedRead = pinned.readLocalTime
      pinned.readLocalTime = () => atA
      try {
        const picture = createMediaPicture()
        expect(picture.update(true, 0)).toBeNull() // loading
        await new Promise((r) => setTimeout(r, 150))
        const tex = picture.update(true, 0)
        expect(tex).not.toBeNull()
        expect((tex?.image as FakeImage).naturalWidth).toBe(16)
        expect(picture.aspect).toBeCloseTo(16 / 9)
        expect(picture.broken).toBe(false)

        // The strip: Malayalam + English on one line, drawn whole.
        const track = currentTrack(atA)
        expect(track).not.toBeNull()
        const strip = trackWallTitle(track!)
        expect(strip).toEqual({ title: 'കൊച്ചി രാവുകൾ  ·  Kochi Nights', sub: 'Test Band' })
        const drawn: string[] = []
        const ctx = new Proxy(
          { font: '', letterSpacing: '0px', fillText: (t: string) => drawn.push(t), strokeText: () => {}, measureText: () => ({ width: 10 }) },
          { get: (o, p) => (p in o ? o[p as keyof typeof o] : () => ({ addColorStop() {} })), set: (o, p, v) => ((o as Record<string | symbol, unknown>)[p] = v, true) },
        ) as unknown as CanvasRenderingContext2D
        paintOverlay(ctx, `♪  ${strip.title}`, `NOW PLAYING  ·  ${strip.sub}`)
        expect(drawn).toContain(`♪  ${strip.title}`)

        // Track B's cover does not exist: the picture says so and the wall
        // falls back to the generated card with both titles.
        pinned.readLocalTime = () => atB
        const { tickPlaylist } = await import('../../src/world/veli/dj/djMedia')
        tickPlaylist()
        expect(picture.update(true, 0)).toBeNull()
        await new Promise((r) => setTimeout(r, 150))
        expect(picture.update(true, 0)).toBeNull()
        expect(picture.broken).toBe(true)
        const b = currentTrack(atB)!
        const card: string[] = []
        const cardCtx = new Proxy(
          { font: '', letterSpacing: '0px', fillText: (t: string) => card.push(t), strokeText: () => {}, measureText: () => ({ width: 10 }) },
          { get: (o, p) => (p in o ? o[p as keyof typeof o] : () => ({ addColorStop() {} })), set: (o, p, v) => ((o as Record<string | symbol, unknown>)[p] = v, true) },
        ) as unknown as CanvasRenderingContext2D
        paintCard(cardCtx, { motif: 'palms', theme: 0, titleMl: b.titleMl, titleEn: b.titleEn, artist: b.artist, tag: 'X' }, 1)
        expect(card).toContain('മറൈൻ ഡ്രൈവ്')
        expect(card).toContain('MARINE DRIVE')
        for (const t of card.filter(hasMalayalam)) expect(malayalamIssues(t)).toEqual([])
      } finally {
        pinned.readLocalTime = savedRead
      }
    } finally {
      delete g.Image
      delete g.document
    }
  })

  it('falls back to the original set when the listed file is missing', async () => {
    await requestPlaylist({ base: `${origin}/only-missing/`, probe: wavProbe })
    expect(currentTrack(1_800_000_000_000)).toBeNull()
    g.Audio = FakeAudio
    g.window = globalThis
    try {
      const world = makeWorld(Date.UTC(2026, 11, 31, 18, 30))
      const v = world.join()
      world.step(3)
      const stats = v.music.stats()
      expect(stats.notes).toBeGreaterThan(20)
      expect(SET_TRACKS.map((t) => t.title)).toContain(stats.playing)
      expect(v.live()).toBeUndefined()
    } finally {
      delete g.Audio
      delete g.window
    }
  })

  it('the schedule is a pure function of the world clock', () => {
    const d = [100, null, 50, undefined, 30]
    const t = 1_800_000_123_456
    expect(playlistPositionAt(d, t)).toEqual(playlistPositionAt([...d], t))
    const seen = new Set<number>()
    for (let s = 0; s < 400; s++) seen.add(playlistPositionAt(d, t + s * 1000)?.index ?? -1)
    expect([...seen].sort()).toEqual([0, 2, 4])
    expect(playlistPositionAt([null, undefined], t)).toBeNull()
    // A one-song list still hands over (to itself) every turn.
    const a = playlistPositionAt([20], t)!
    const b = playlistPositionAt([20], t + 17_000)!
    expect(b.slot).not.toBe(a.slot)
  })
})
