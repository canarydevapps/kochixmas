import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, type Texture } from 'three'
import { fillTextWhole, fitFontWhole, strokeTextWhole } from '../../../lib/malayalamText'

/**
 * ORIGINAL "NOW PLAYING" ARTWORK for the big LED wall, drawn procedurally on
 * one canvas: a Kerala-festival motif on the left, a bold title card on the
 * right (the song's name in Malayalam and English, the artist).
 *
 * Every shape here is drawn from scratch with canvas paths: chenda drums, a
 * generic kathakali-style mask silhouette, coconut palms, fireworks, a
 * Pappanji-style effigy silhouette, a backwater houseboat. Nothing is copied
 * from any poster, album cover or film still, and nothing is downloaded.
 *
 * The canvas is REDRAWN only when the card changes (a new set section or a new
 * song, every 15-60 s), then uploaded once. The wall's shader adds the beat.
 */

export type ArtMotif = 'chenda' | 'mask' | 'palms' | 'fireworks' | 'pappanji' | 'boat'
export const ART_MOTIFS: readonly ArtMotif[] = ['chenda', 'mask', 'palms', 'fireworks', 'pappanji', 'boat']

export type ArtTheme = {
  readonly name: string
  readonly skyTop: string
  readonly skyBottom: string
  readonly accent: string
  readonly ink: string
  readonly glow: string
}

export const ART_THEMES: readonly ArtTheme[] = [
  { name: 'kasavu', skyTop: '#2a0a12', skyBottom: '#7a1d1d', accent: '#f2c14e', ink: '#fff4dc', glow: '#ffcf6a' },
  { name: 'sunset', skyTop: '#2b0b3f', skyBottom: '#e2456b', accent: '#ffb347', ink: '#fff0f5', glow: '#ff7ab8' },
  { name: 'backwater', skyTop: '#041a2b', skyBottom: '#0d6e7a', accent: '#7fffd4', ink: '#e9fffb', glow: '#53e0ff' },
  { name: 'pooram', skyTop: '#0c2410', skyBottom: '#1f7a3a', accent: '#ffd23f', ink: '#fffbe6', glow: '#c8ff5a' },
]

export type ArtCard = {
  readonly motif: ArtMotif
  readonly theme: number
  readonly titleMl: string | null
  readonly titleEn: string
  readonly artist: string | null
  /** Small tag line, e.g. the section. */
  readonly tag: string
}

/** Canvas size: the wall's picture area (aspect 2.22). */
export const ART_W = 2048
export const ART_H = 922

/** Deterministic 0..1 from an integer. */
function rand(seed: number): () => number {
  let s = seed >>> 0 || 1
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

export function cardKey(card: ArtCard): string {
  return `${card.motif}|${card.theme}|${card.titleMl ?? ''}|${card.titleEn}|${card.artist ?? ''}|${card.tag}`
}

/* ------------------------------------------------------------ motifs --- */

type Ctx = CanvasRenderingContext2D

function drawChenda(c: Ctx, cx: number, cy: number, s: number, t: ArtTheme): void {
  // Two cylindrical drums, slung at an angle, with rope lacing and two sticks.
  const drum = (x: number, y: number, r: number, h: number, tilt: number) => {
    c.save()
    c.translate(x, y)
    c.rotate(tilt)
    c.fillStyle = '#6b2a12'
    c.fillRect(-r, -h / 2, r * 2, h)
    c.strokeStyle = t.accent
    c.lineWidth = r * 0.06
    c.beginPath()
    for (let i = 0; i <= 10; i++) {
      const xx = -r + (i / 10) * r * 2
      c.moveTo(xx, -h / 2)
      c.lineTo(xx + (i % 2 ? r * 0.2 : -r * 0.2), h / 2)
    }
    c.stroke()
    for (const yy of [-h / 2, h / 2]) {
      c.fillStyle = yy < 0 ? '#f4e6c8' : '#d8c39c'
      c.beginPath()
      c.ellipse(0, yy, r, r * 0.32, 0, 0, Math.PI * 2)
      c.fill()
      c.strokeStyle = '#3a1a08'
      c.lineWidth = r * 0.05
      c.stroke()
    }
    c.restore()
  }
  drum(cx - s * 0.22, cy + s * 0.05, s * 0.2, s * 0.55, -0.25)
  drum(cx + s * 0.2, cy + s * 0.08, s * 0.18, s * 0.5, 0.2)
  c.strokeStyle = t.ink
  c.lineCap = 'round'
  c.lineWidth = s * 0.025
  for (const [x0, y0, x1, y1] of [
    [-0.45, -0.55, -0.12, -0.25],
    [0.48, -0.5, 0.15, -0.22],
  ]) {
    c.beginPath()
    c.moveTo(cx + x0 * s, cy + y0 * s)
    c.quadraticCurveTo(cx + ((x0 + x1) / 2) * s, cy + (y0 - 0.1) * s, cx + x1 * s, cy + y1 * s)
    c.stroke()
  }
}

function drawMask(c: Ctx, cx: number, cy: number, s: number, t: ArtTheme): void {
  // A generic dance-drama mask: crown disc, a pale ridge framing a green face,
  // bold eyes and red lips. Simple geometry, not a copy of any artwork.
  const halo = c.createRadialGradient(cx, cy - s * 0.15, s * 0.1, cx, cy - s * 0.15, s * 0.55)
  halo.addColorStop(0, t.accent)
  halo.addColorStop(1, '#7a3a0a')
  c.fillStyle = halo
  c.beginPath()
  c.arc(cx, cy - s * 0.18, s * 0.52, Math.PI, 0)
  c.fill()
  c.strokeStyle = '#3a1a08'
  c.lineWidth = s * 0.012
  for (let i = 0; i < 14; i++) {
    const a = Math.PI + (i / 13) * Math.PI
    c.beginPath()
    c.moveTo(cx + Math.cos(a) * s * 0.25, cy - s * 0.18 + Math.sin(a) * s * 0.25)
    c.lineTo(cx + Math.cos(a) * s * 0.5, cy - s * 0.18 + Math.sin(a) * s * 0.5)
    c.stroke()
  }
  // Ridge.
  c.fillStyle = '#f7f1e3'
  c.beginPath()
  c.ellipse(cx, cy + s * 0.08, s * 0.3, s * 0.38, 0, 0, Math.PI * 2)
  c.fill()
  // Face.
  c.fillStyle = '#2f9e4a'
  c.beginPath()
  c.ellipse(cx, cy + s * 0.06, s * 0.24, s * 0.31, 0, 0, Math.PI * 2)
  c.fill()
  // Eyes, brows, lips.
  for (const sx of [-1, 1]) {
    c.fillStyle = '#ffffff'
    c.beginPath()
    c.ellipse(cx + sx * s * 0.1, cy - s * 0.02, s * 0.06, s * 0.03, sx * 0.2, 0, Math.PI * 2)
    c.fill()
    c.fillStyle = '#c81e1e'
    c.beginPath()
    c.arc(cx + sx * s * 0.1, cy - s * 0.02, s * 0.018, 0, Math.PI * 2)
    c.fill()
    c.strokeStyle = '#111'
    c.lineWidth = s * 0.02
    c.beginPath()
    c.moveTo(cx + sx * s * 0.04, cy - s * 0.08)
    c.quadraticCurveTo(cx + sx * s * 0.12, cy - s * 0.13, cx + sx * s * 0.19, cy - s * 0.07)
    c.stroke()
  }
  c.fillStyle = '#d61f2c'
  c.beginPath()
  c.ellipse(cx, cy + s * 0.2, s * 0.08, s * 0.035, 0, 0, Math.PI * 2)
  c.fill()
  c.fillStyle = t.accent
  c.beginPath()
  c.ellipse(cx, cy - s * 0.12, s * 0.02, s * 0.04, 0, 0, Math.PI * 2)
  c.fill()
}

function palm(c: Ctx, x: number, base: number, h: number, lean: number): void {
  c.strokeStyle = '#0b0b10'
  c.lineWidth = h * 0.035
  c.lineCap = 'round'
  const topX = x + lean * h
  const topY = base - h
  c.beginPath()
  c.moveTo(x, base)
  c.quadraticCurveTo(x + lean * h * 0.2, base - h * 0.6, topX, topY)
  c.stroke()
  c.lineWidth = h * 0.02
  for (let i = 0; i < 9; i++) {
    const a = -Math.PI / 2 + (i - 4) * 0.42
    const len = h * (0.32 + 0.06 * Math.cos(i))
    c.beginPath()
    c.moveTo(topX, topY)
    c.quadraticCurveTo(
      topX + Math.cos(a) * len * 0.6,
      topY + Math.sin(a) * len * 0.6 - h * 0.05,
      topX + Math.cos(a) * len,
      topY + Math.sin(a) * len * 0.4 + h * 0.12,
    )
    c.stroke()
  }
}

function drawPalms(c: Ctx, cx: number, cy: number, s: number, t: ArtTheme): void {
  c.fillStyle = t.glow
  c.globalAlpha = 0.85
  c.beginPath()
  c.arc(cx + s * 0.1, cy - s * 0.15, s * 0.22, 0, Math.PI * 2)
  c.fill()
  c.globalAlpha = 1
  palm(c, cx - s * 0.35, cy + s * 0.5, s * 0.95, 0.18)
  palm(c, cx - s * 0.05, cy + s * 0.5, s * 0.7, -0.12)
  palm(c, cx + s * 0.35, cy + s * 0.5, s * 0.85, -0.2)
  c.fillStyle = '#0b0b10'
  c.fillRect(cx - s * 0.7, cy + s * 0.48, s * 1.4, s * 0.06)
}

function drawFireworks(c: Ctx, cx: number, cy: number, s: number, t: ArtTheme, r: () => number): void {
  const colours = [t.accent, t.glow, t.ink, '#ff5aa5', '#5ad1ff']
  for (let b = 0; b < 6; b++) {
    const bx = cx + (r() - 0.5) * s * 1.1
    const by = cy + (r() - 0.6) * s * 0.8
    const br = s * (0.12 + r() * 0.18)
    c.strokeStyle = colours[b % colours.length] ?? t.accent
    c.lineWidth = s * 0.008
    const rays = 18 + Math.floor(r() * 10)
    for (let i = 0; i < rays; i++) {
      const a = (i / rays) * Math.PI * 2
      c.beginPath()
      c.moveTo(bx + Math.cos(a) * br * 0.2, by + Math.sin(a) * br * 0.2)
      c.lineTo(bx + Math.cos(a) * br, by + Math.sin(a) * br + br * 0.08)
      c.stroke()
      c.fillStyle = c.strokeStyle
      c.beginPath()
      c.arc(bx + Math.cos(a) * br, by + Math.sin(a) * br + br * 0.08, s * 0.008, 0, Math.PI * 2)
      c.fill()
    }
  }
}

function drawPappanji(c: Ctx, cx: number, cy: number, s: number, t: ArtTheme): void {
  // A tall effigy silhouette: hat, round face, long coat, arms out, on a pyre.
  c.fillStyle = '#0b0b10'
  c.beginPath()
  c.moveTo(cx - s * 0.22, cy + s * 0.45)
  c.lineTo(cx - s * 0.12, cy - s * 0.12)
  c.lineTo(cx + s * 0.12, cy - s * 0.12)
  c.lineTo(cx + s * 0.22, cy + s * 0.45)
  c.closePath()
  c.fill()
  c.lineWidth = s * 0.05
  c.strokeStyle = '#0b0b10'
  c.lineCap = 'round'
  c.beginPath()
  c.moveTo(cx - s * 0.12, cy - s * 0.08)
  c.lineTo(cx - s * 0.34, cy + s * 0.12)
  c.moveTo(cx + s * 0.12, cy - s * 0.08)
  c.lineTo(cx + s * 0.34, cy + s * 0.12)
  c.stroke()
  c.beginPath()
  c.arc(cx, cy - s * 0.22, s * 0.1, 0, Math.PI * 2)
  c.fill()
  c.fillRect(cx - s * 0.16, cy - s * 0.33, s * 0.32, s * 0.03)
  c.fillRect(cx - s * 0.08, cy - s * 0.46, s * 0.16, s * 0.14)
  // The beard and the moustache, cream.
  c.fillStyle = t.ink
  c.beginPath()
  c.moveTo(cx - s * 0.07, cy - s * 0.18)
  c.quadraticCurveTo(cx, cy - s * 0.02, cx + s * 0.07, cy - s * 0.18)
  c.fill()
  // Fire at the base.
  for (let i = 0; i < 9; i++) {
    const x = cx + (i - 4) * s * 0.07
    const h = s * (0.12 + 0.1 * Math.abs(Math.sin(i * 1.7)))
    c.fillStyle = i % 2 ? '#ff7a1a' : t.accent
    c.beginPath()
    c.moveTo(x - s * 0.05, cy + s * 0.52)
    c.quadraticCurveTo(x, cy + s * 0.52 - h * 1.4, x + s * 0.05, cy + s * 0.52)
    c.fill()
  }
}

function drawBoat(c: Ctx, cx: number, cy: number, s: number, t: ArtTheme): void {
  // A backwater houseboat: a long hull curling up at both ends, a woven
  // barrel roof, on rippling water, with palms on the far bank.
  c.fillStyle = '#0b0b10'
  c.fillRect(cx - s * 0.7, cy + s * 0.05, s * 1.4, s * 0.04)
  palm(c, cx - s * 0.5, cy + s * 0.07, s * 0.45, 0.15)
  palm(c, cx + s * 0.55, cy + s * 0.07, s * 0.5, -0.18)
  c.fillStyle = '#3b1f0e'
  c.beginPath()
  c.moveTo(cx - s * 0.55, cy + s * 0.12)
  c.quadraticCurveTo(cx - s * 0.62, cy + s * 0.02, cx - s * 0.6, cy - s * 0.05)
  c.quadraticCurveTo(cx - s * 0.45, cy + s * 0.2, cx, cy + s * 0.22)
  c.quadraticCurveTo(cx + s * 0.45, cy + s * 0.2, cx + s * 0.6, cy - s * 0.05)
  c.quadraticCurveTo(cx + s * 0.62, cy + s * 0.02, cx + s * 0.55, cy + s * 0.12)
  c.closePath()
  c.fill()
  c.fillStyle = '#c9a26b'
  c.beginPath()
  c.moveTo(cx - s * 0.4, cy + s * 0.12)
  c.quadraticCurveTo(cx, cy - s * 0.22, cx + s * 0.4, cy + s * 0.12)
  c.closePath()
  c.fill()
  c.strokeStyle = '#8a6a3a'
  c.lineWidth = s * 0.006
  for (let i = 1; i < 8; i++) {
    const x = cx - s * 0.4 + (i / 8) * s * 0.8
    c.beginPath()
    c.moveTo(x, cy + s * 0.12)
    c.lineTo(x, cy - s * 0.08 + Math.abs(i - 4) * s * 0.03)
    c.stroke()
  }
  c.strokeStyle = t.glow
  c.globalAlpha = 0.6
  c.lineWidth = s * 0.008
  for (let i = 0; i < 6; i++) {
    const y = cy + s * (0.28 + i * 0.05)
    c.beginPath()
    c.moveTo(cx - s * (0.6 - i * 0.05), y)
    c.lineTo(cx + s * (0.6 - i * 0.05), y)
    c.stroke()
  }
  c.globalAlpha = 1
}

/* -------------------------------------------------------------- card --- */

/**
 * Text on the card. Malayalam must reach the font's shaper as ONE run, so each
 * string is measured and drawn whole (src/lib/malayalamText.ts), never split.
 */
function fit(c: Ctx, text: string, weight: number, size: number, maxWidth: number): number {
  return fitFontWhole(c, text, weight, size, maxWidth, 24)
}

/** The card's kicker line. */
export const NOW_PLAYING = 'NOW PLAYING  ·  ഇപ്പോൾ'

/** Paint one card. Pure canvas work, no three.js; safe to call in a test with a canvas. */
export function paintCard(c: Ctx, card: ArtCard, seed: number): void {
  const t = ART_THEMES[((card.theme % ART_THEMES.length) + ART_THEMES.length) % ART_THEMES.length] ?? ART_THEMES[0]
  const r = rand(seed)
  c.save()
  c.globalCompositeOperation = 'source-over'
  const sky = c.createLinearGradient(0, 0, 0, ART_H)
  sky.addColorStop(0, t.skyTop)
  sky.addColorStop(1, t.skyBottom)
  c.fillStyle = sky
  c.fillRect(0, 0, ART_W, ART_H)
  // Stars / sparkles.
  c.fillStyle = t.ink
  for (let i = 0; i < 120; i++) {
    c.globalAlpha = 0.2 + 0.6 * r()
    c.fillRect(r() * ART_W, r() * ART_H * 0.7, 3, 3)
  }
  c.globalAlpha = 1
  // A sunburst behind the motif.
  const mx = ART_W * 0.27
  const my = ART_H * 0.5
  c.save()
  c.globalAlpha = 0.18
  c.fillStyle = t.accent
  for (let i = 0; i < 24; i++) {
    const a0 = (i / 24) * Math.PI * 2
    c.beginPath()
    c.moveTo(mx, my)
    c.arc(mx, my, ART_H, a0, a0 + Math.PI / 48)
    c.closePath()
    c.fill()
  }
  c.restore()

  const s = ART_H * 0.78
  switch (card.motif) {
    case 'chenda':
      drawChenda(c, mx, my, s, t)
      break
    case 'mask':
      drawMask(c, mx, my + s * 0.05, s, t)
      break
    case 'palms':
      drawPalms(c, mx, my - s * 0.05, s, t)
      break
    case 'fireworks':
      drawFireworks(c, mx, my, s, t, r)
      break
    case 'pappanji':
      drawPappanji(c, mx, my, s, t)
      break
    case 'boat':
      drawBoat(c, mx, my - s * 0.05, s, t)
      break
  }

  // The title card on the right.
  const x0 = ART_W * 0.52
  const width = ART_W * 0.44
  c.fillStyle = 'rgba(0,0,0,0.38)'
  c.fillRect(x0 - 40, ART_H * 0.12, width + 80, ART_H * 0.76)
  c.fillStyle = t.accent
  c.fillRect(x0 - 40, ART_H * 0.12, 12, ART_H * 0.76)
  c.textAlign = 'left'
  c.textBaseline = 'alphabetic'
  c.fillStyle = t.accent
  fit(c, NOW_PLAYING, 700, 46, width)
  fillTextWhole(c, NOW_PLAYING, x0, ART_H * 0.24)
  let y = ART_H * 0.24
  if (card.titleMl) {
    const px = fit(c, card.titleMl, 800, 150, width)
    y += px * 1.15
    c.lineJoin = 'round'
    c.strokeStyle = 'rgba(0,0,0,0.6)'
    c.lineWidth = 10
    strokeTextWhole(c, card.titleMl, x0, y)
    c.fillStyle = t.ink
    fillTextWhole(c, card.titleMl, x0, y)
  }
  const pxEn = fit(c, card.titleEn.toUpperCase(), 800, card.titleMl ? 96 : 140, width)
  y += pxEn * 1.2
  c.fillStyle = t.glow
  fillTextWhole(c, card.titleEn.toUpperCase(), x0, y)
  if (card.artist) {
    const pxA = fit(c, card.artist, 600, 54, width)
    y += pxA * 1.5
    c.fillStyle = t.ink
    fillTextWhole(c, card.artist, x0, y)
  }
  fit(c, card.tag, 700, 40, width)
  c.fillStyle = t.accent
  fillTextWhole(c, card.tag, x0, ART_H * 0.84)
  c.restore()
}

/** One canvas texture that shows whichever card is up, redrawn on change. */
export type ArtWall = {
  /** The texture for `card`; redraws only when the card changes. */
  show(card: ArtCard): Texture | null
  readonly aspect: number
  dispose(): void
}

export function createArtWall(): ArtWall {
  if (typeof document === 'undefined') {
    return { show: () => null, aspect: ART_W / ART_H, dispose: () => {} }
  }
  const canvas = document.createElement('canvas')
  canvas.width = ART_W
  canvas.height = ART_H
  const ctx = canvas.getContext('2d')
  const texture = new CanvasTexture(canvas)
  texture.generateMipmaps = true
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  texture.anisotropy = 8
  let key = ''
  return {
    aspect: ART_W / ART_H,
    show(card) {
      if (!ctx) return null
      const next = cardKey(card)
      if (next !== key) {
        key = next
        let h = 0
        for (let i = 0; i < next.length; i++) h = (Math.imul(h, 31) + next.charCodeAt(i)) | 0
        paintCard(ctx, card, h)
        texture.needsUpdate = true
      }
      return texture
    },
    dispose() {
      texture.dispose()
    },
  }
}

/** Which motif and theme a set section shows: every one of them comes round. */
export function setCardStyle(trackIndex: number, sectionIndex: number): { motif: ArtMotif; theme: number } {
  const i = trackIndex * 3 + sectionIndex
  return {
    motif: ART_MOTIFS[((i % ART_MOTIFS.length) + ART_MOTIFS.length) % ART_MOTIFS.length] ?? 'chenda',
    theme: trackIndex % ART_THEMES.length,
  }
}

/** A stable motif for a playlist song with no pictures of its own. */
export function songCardStyle(title: string): { motif: ArtMotif; theme: number } {
  let h = 0
  for (let i = 0; i < title.length; i++) h = (Math.imul(h, 33) + title.charCodeAt(i)) >>> 0
  return { motif: ART_MOTIFS[h % ART_MOTIFS.length] ?? 'chenda', theme: (h >>> 8) % ART_THEMES.length }
}
