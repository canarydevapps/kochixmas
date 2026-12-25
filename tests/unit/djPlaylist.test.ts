import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createBeatClock, bpmForPhase } from '../../src/world/veli/dj/beat'
import {
  imageIndexAt,
  parsePlaylist,
  resolveMediaPath,
  trackBeats,
} from '../../src/world/veli/dj/djPlaylist'

const BASE = '/media/dj/'

describe('the DJ playlist manifest', () => {
  it('ships empty, which means the original fallback show and beat', () => {
    const json: unknown = JSON.parse(
      readFileSync(new URL('../../public/media/dj/playlist.json', import.meta.url), 'utf8'),
    )
    expect(parsePlaylist(json, BASE)).toEqual([])
  })

  it('treats anything that is not a list as empty', () => {
    for (const bad of [null, undefined, 42, 'x', {}, { tracks: 'no' }, '<!doctype html>']) {
      expect(parsePlaylist(bad, BASE)).toEqual([])
    }
  })

  it('parses good entries, in order, from { tracks } or a bare array', () => {
    const entries = [
      {
        title: '  Song   One ',
        audio: 'one.mp3',
        images: ['one-a.jpg', 'one-b.webp'],
        bpm: 128,
        offset: 0.25,
      },
      { audio: 'sub/two_song.m4a', video: 'two.mp4' },
    ]
    const a = parsePlaylist({ tracks: entries }, BASE)
    const b = parsePlaylist(entries, BASE)
    expect(a).toEqual(b)
    expect(a).toHaveLength(2)
    expect(a[0]).toEqual({
      title: 'Song One',
      titleMl: null,
      titleEn: 'Song One',
      artist: null,
      audio: '/media/dj/one.mp3',
      images: ['/media/dj/one-a.jpg', '/media/dj/one-b.webp'],
      video: null,
      bpm: 128,
      offset: 0.25,
    })
    // No title: taken from the file name. No bpm: the clock keeps its own.
    expect(a[1]?.title).toBe('two song')
    expect(a[1]?.audio).toBe('/media/dj/sub/two_song.m4a')
    expect(a[1]?.video).toBe('/media/dj/two.mp4')
    expect(a[1]?.bpm).toBeNull()
  })

  it('reads the Malayalam title, the English title and the artist', () => {
    const [t] = parsePlaylist(
      { tracks: [{ title_ml: ' കൊച്ചി  രാവുകൾ ', title_en: 'Kochi Nights', artist: 'Band', audio: 'k.mp3', image: 'k.jpg' }] },
      BASE,
    )
    expect(t?.titleMl).toBe('കൊച്ചി രാവുകൾ')
    expect(t?.titleEn).toBe('Kochi Nights')
    expect(t?.title).toBe('Kochi Nights')
    expect(t?.artist).toBe('Band')
    expect(t?.images).toEqual(['/media/dj/k.jpg'])
  })

  it('skips bad entries one by one and keeps the rest', () => {
    const tracks = parsePlaylist(
      {
        tracks: [
          null,
          'song.mp3',
          { title: 'no audio' },
          { audio: 'song.txt' },
          { audio: 'https://example.com/song.mp3' },
          { audio: '../secret.mp3' },
          { audio: '//evil/x.mp3' },
          { audio: 'javascript:alert(1).mp3' },
          { audio: 'ok.ogg', images: ['fine.png', 'bad.exe', 42, 'http://x/y.jpg'], bpm: 999 },
        ],
      },
      BASE,
    )
    expect(tracks).toHaveLength(1)
    expect(tracks[0]?.audio).toBe('/media/dj/ok.ogg')
    expect(tracks[0]?.images).toEqual(['/media/dj/fine.png'])
    // An out-of-range bpm is dropped, not fatal.
    expect(tracks[0]?.bpm).toBeNull()
  })

  it('resolves only local paths inside the folder', () => {
    const ext = /\.mp3$/i
    expect(resolveMediaPath('a b.mp3', BASE, ext)).toBe('/media/dj/a%20b.mp3')
    expect(resolveMediaPath('/x.mp3', BASE, ext)).toBe('/media/dj/x.mp3')
    expect(resolveMediaPath('data:audio/mp3;base64,AAAA.mp3', BASE, ext)).toBeNull()
    expect(resolveMediaPath('a/../b.mp3', BASE, ext)).toBeNull()
    expect(resolveMediaPath('', BASE, ext)).toBeNull()
  })

  it('cycles stills every eight bars and maps song time onto the beat grid', () => {
    const [track] = parsePlaylist([{ audio: 's.mp3', images: ['a.jpg', 'b.jpg'], bpm: 120, offset: 0.5 }], BASE)
    if (!track) throw new Error('no track')
    expect(imageIndexAt(track, 0)).toBe(0)
    expect(imageIndexAt(track, 31.9)).toBe(0)
    expect(imageIndexAt(track, 32)).toBe(1)
    expect(imageIndexAt(track, 64)).toBe(0)
    expect(trackBeats(track, 0.5)).toBe(0)
    expect(trackBeats(track, 10.5)).toBe(20)
    const [noBpm] = parsePlaylist([{ audio: 's.mp3' }], BASE)
    expect(noBpm && trackBeats(noBpm, 3)).toBeNull()
    expect(noBpm && imageIndexAt(noBpm, 3)).toBe(-1)
  })
})

describe('the shared beat clock', () => {
  /** Run a clock at 60 fps for `seconds`, from `start`. */
  function run(clock: ReturnType<typeof createBeatClock>, start: number, seconds: number, phase = 0.5): number {
    let t = start
    for (let i = 0; i < Math.round(seconds * 60); i++) {
      t += 1 / 60
      clock.advance(t, phase)
    }
    return t
  }

  it('follows the evening by default and a track bpm when pinned', () => {
    const clock = createBeatClock(7701)
    clock.advance(0, 0.5)
    run(clock, 0, 1)
    expect(clock.state.bpm).toBeCloseTo(bpmForPhase(0.5), 6)

    clock.setTempo(126)
    const before = clock.state.beats
    run(clock, 1, 10)
    expect(clock.state.bpm).toBe(126)
    expect(clock.state.beats - before).toBeCloseTo(21, 1)

    clock.setTempo(null)
    run(clock, 11, 0.1)
    expect(clock.state.bpm).toBeCloseTo(bpmForPhase(0.5), 6)
    // Nonsense tempos are ignored.
    clock.setTempo(9999)
    run(clock, 11.1, 0.1)
    expect(clock.state.bpm).toBeCloseTo(bpmForPhase(0.5), 6)
  })

  it('slews onto a song position and snaps on a big jump', () => {
    const clock = createBeatClock(7701)
    clock.setTempo(120)
    clock.advance(0, 0.5)
    let t = run(clock, 0, 2)
    const beats = clock.state.beats
    // Half a beat out: corrected smoothly over a few frames, no jump.
    clock.follow(beats + 0.5)
    t += 1 / 60
    clock.advance(t, 0.5)
    const firstStep = clock.state.beats - beats
    expect(firstStep).toBeLessThan(0.3)
    t = run(clock, t, 1)
    // After a second at 120 bpm we should be 2 beats on, plus the 0.5 correction.
    expect(clock.state.beats - beats).toBeCloseTo(2 + 0.5 + 1 / 30, 1)

    // A new song: the grid snaps.
    clock.follow(1000)
    t += 1 / 60
    clock.advance(t, 0.5)
    expect(clock.state.beats).toBeGreaterThan(1000)
    expect(clock.state.beats).toBeLessThan(1000.1)
  })
})
