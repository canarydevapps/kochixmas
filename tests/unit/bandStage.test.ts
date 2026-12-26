/**
 * THE BAND STAGE (the smaller stage with the band and the LED wall, not the
 * big DJ stage): its wall's lettering and its own live music.
 *
 *  - The wall read upside down from the audience ("write this correctly, not
 *    rotated"): the shader sampled the text at (x, 1 - y) on a CanvasTexture
 *    that already has flipY on. Restore the `1.0 - uvCell.y` and "the canvas
 *    top shows at the wall top" fails.
 *  - "Only hearable here": the band's PA is full at the barrier, -6 dB per
 *    doubling, silent at 75 m — so silent at the DJ's PA and at the rain tree.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LED_TEXT_UV_GLSL, ledTextSampleUv } from '../../src/world/stage/ledWall'
import { STAGE_SITE_YAW, stageSiteToWorld } from '../../src/world/stage/site'
import { STAGE_DEPTH } from '../../src/world/stage/audienceZones'
import { PLACES } from '../../src/audio/site'
import { ALL_SOURCE_IDS, SOURCES, isSilentSource } from '../../src/audio/sources'
import { STAGE_BAND_SPEAKER, stageBandLevelAt } from '../../src/audio/stageBand'
import {
  STAGE_BAND_BEATS_PER_BAR,
  STAGE_BAND_BPM,
  STAGE_BAND_LOOP_BARS,
  STAGE_BAND_LOOP_BEATS,
  STAGE_BAND_LOOP_SECONDS,
  STAGE_BAND_SECTIONS,
  allLeadBars,
  bandPositionAtBar,
  stageBandBeatsAt,
} from '../../src/audio/stageBandScore'

describe('band stage LED wall reads correctly from the audience', () => {
  it('the canvas top-left shows at the wall top-left, the right way up', () => {
    // The wall plane faces local +z (downstage, the audience). Seen from
    // there, plane u = 0 is on the viewer's left and v = 1 at the top.
    const topLeft = ledTextSampleUv(0.02, 0.98, true)
    expect(topLeft.canvasX).toBeLessThan(0.1)
    expect(topLeft.canvasY).toBeLessThan(0.1)
    const bottomRight = ledTextSampleUv(0.98, 0.02, true)
    expect(bottomRight.canvasX).toBeGreaterThan(0.9)
    expect(bottomRight.canvasY).toBeGreaterThan(0.9)
  })

  it('from behind it still reads left to right (not mirrored), the right way up', () => {
    // From behind, the viewer's left is plane u = 1.
    const viewersTopLeft = ledTextSampleUv(0.98, 0.98, false)
    expect(viewersTopLeft.canvasX).toBeLessThan(0.1)
    expect(viewersTopLeft.canvasY).toBeLessThan(0.1)
  })

  it('the shader samples with exactly that rule, and has lost the double flip', () => {
    const src = readFileSync(new URL('../../src/world/stage/ledWall.ts', import.meta.url), 'utf8')
    expect(src).toContain('texture2D(uText, ${LED_TEXT_UV_GLSL})')
    expect(LED_TEXT_UV_GLSL).toContain('gl_FrontFacing')
    expect(LED_TEXT_UV_GLSL).not.toMatch(/1\.0\s*-\s*uvCell\.y/)
    expect(src).toContain('texture.flipY = true')
  })

  it('the audience stands on the side the wall faces (local +z downstage)', () => {
    const [fx, fz] = stageSiteToWorld(20, 0)
    const [cx, cz] = stageSiteToWorld(0, 0)
    const forward = [Math.sin(STAGE_SITE_YAW), Math.cos(STAGE_SITE_YAW)]
    expect((fx - cx) * forward[0]! + (fz - cz) * forward[1]!).toBeGreaterThan(19.9)
  })
})

describe('band stage music: heard only near the band stage', () => {
  const def = SOURCES.band_stage
  const at = (forward: number, lateral = 0) => {
    const [x, z] = stageSiteToWorld(STAGE_DEPTH / 2 + forward, lateral)
    return stageBandLevelAt(x, z)
  }
  const db = (g: number) => 20 * Math.log10(g)

  it('is registered as a synthesised music-bus source', () => {
    expect(ALL_SOURCE_IDS).toContain('band_stage')
    expect(def.bus).toBe('music')
    expect(isSilentSource('band_stage')).toBe(false)
    expect(def.near).toBe(15)
    expect(def.far).toBeGreaterThanOrEqual(70)
    expect(def.far).toBeLessThanOrEqual(80)
  })

  it('radiates from the front edge of the deck', () => {
    const [x, z] = stageSiteToWorld(STAGE_DEPTH / 2, 0)
    expect(STAGE_BAND_SPEAKER.x).toBeCloseTo(x, 6)
    expect(STAGE_BAND_SPEAKER.z).toBeCloseTo(z, 6)
  })

  it('is at full level inside 15 m of the stage front', () => {
    for (const d of [0, 5, 10, 15]) expect(at(d)).toBeCloseTo(def.gain, 6)
    expect(at(10, 8)).toBeCloseTo(def.gain, 6)
  })

  it('falls 6 dB per doubling of distance', () => {
    expect(db(at(30)) - db(at(15))).toBeCloseTo(-6.02, 1)
    // 30 -> 60 m is still -6 dB, less the start of the silence window.
    const drop = db(at(60)) - db(at(30))
    expect(drop).toBeLessThan(-6)
    expect(drop).toBeGreaterThan(-7.5)
  })

  it('is silent by 75 m and at 80 m, in every direction', () => {
    for (let a = 0; a < 16; a++) {
      const ang = (a / 16) * Math.PI * 2
      for (const r of [75, 80, 120]) {
        const x = STAGE_BAND_SPEAKER.x + Math.cos(ang) * r
        const z = STAGE_BAND_SPEAKER.z + Math.sin(ang) * r
        expect(stageBandLevelAt(x, z)).toBeLessThan(r === 75 ? 1e-9 : Number.MIN_VALUE)
      }
    }
    expect(at(70)).toBeLessThan(dbToLin(-24))
  })

  it('is silent at the DJ stage and at the festival centre (the rain tree)', () => {
    expect(stageBandLevelAt(PLACES.pa.x, PLACES.pa.z)).toBe(0)
    expect(stageBandLevelAt(PLACES.danceFloor.x, PLACES.danceFloor.z)).toBe(0)
    expect(stageBandLevelAt(PLACES.tree.x, PLACES.tree.z)).toBe(0)
  })

  it('is 6 dB down behind the deck', () => {
    expect(db(at(-25)) - db(at(25))).toBeCloseTo(-6.02, 0)
  })
})

function dbToLin(d: number): number {
  return Math.pow(10, d / 20)
}

describe('band stage music: the loop', () => {
  it('is 60 bars of 4/4 at 96 BPM: 150 s, a whole number of bars', () => {
    expect(STAGE_BAND_LOOP_BARS).toBe(60)
    expect(STAGE_BAND_LOOP_BEATS).toBe(STAGE_BAND_LOOP_BARS * STAGE_BAND_BEATS_PER_BAR)
    expect(STAGE_BAND_LOOP_SECONDS).toBeCloseTo(150, 9)
    expect(STAGE_BAND_LOOP_SECONDS).toBeGreaterThanOrEqual(120)
    expect(STAGE_BAND_LOOP_SECONDS).toBeLessThanOrEqual(180)
    expect(STAGE_BAND_SECTIONS.reduce((n, s) => n + s.bars, 0)).toBe(STAGE_BAND_LOOP_BARS)
  })

  it('is seamless: the bar after the last is the first, and the outro cadences into it', () => {
    const last = bandPositionAtBar(STAGE_BAND_LOOP_BARS - 1)
    const wrap = bandPositionAtBar(STAGE_BAND_LOOP_BARS)
    const first = bandPositionAtBar(0)
    expect(wrap).toEqual(first)
    expect(bandPositionAtBar(-1)).toEqual(last)
    expect(last.section.kind).toBe('outro')
    expect(last.chord.root).toBe(7) // A, the dominant...
    expect(first.chord.root).toBe(0) // ...resolving to D.
    // And the world-clock position wraps with it: one loop later, same bar.
    const t = 1_767_225_600_000
    const bar = (ms: number) => Math.floor(stageBandBeatsAt(ms) / STAGE_BAND_BEATS_PER_BAR)
    expect(bandPositionAtBar(bar(t + STAGE_BAND_LOOP_SECONDS * 1000))).toEqual(bandPositionAtBar(bar(t)))
  })

  it('every lead bar fills exactly one bar', () => {
    for (const b of allLeadBars()) expect(b.reduce((n, [, len]) => n + len, 0)).toBe(8)
  })

  it('is a different tempo from the DJ set next door', () => {
    expect(STAGE_BAND_BPM).toBeLessThan(110)
    expect(stageBandBeatsAt(60_000)).toBeCloseTo(STAGE_BAND_BPM, 9)
  })
})
