/**
 * Paints the Pappanji countdown board's canvas: the text face on top, then a
 * gold strip and a dark timber strip that the frame and the posts sample, so
 * the whole board is ONE material and ONE draw call.
 *
 * Called only when `boardFace(...).key` changes: once a second while counting,
 * never while the greeting stands. Everything is drawn in a FIXED layout:
 * every digit is centred in its own fixed-width cell, so a narrow "1" next to
 * a wide "0" never shifts the row (no jitter as the seconds tick).
 *
 * Malayalam is always drawn as one whole string with `FONT_MALAYALAM`, so the
 * browser's shaper forms the conjuncts. Never per character.
 */

import {
  FONT_LATIN,
  FONT_MALAYALAM,
  FOOTER,
  GREETING_EN,
  GREETING_ML,
  TITLE_EN,
  TITLE_ML,
  type BoardFace,
} from './face'

/* ------------------------------------------------------------- canvas --- */

/**
 * The LAYOUT, in layout units: 1024 wide, the face 544 high (the panel's
 * aspect), two 32-unit strips under it. Every coordinate below is in these
 * units, so the layout never changes when the resolution does.
 */
export const CW = 1024
export const FACE_H = 544
const STRIP_H = 32
export const CH = FACE_H + STRIP_H * 2

/**
 * Canvas pixels per layout unit. 2 since the board grew from 4.6 m to 11.6 m
 * across his hem (2026-12-26): at 1024 px a face that fills the view was
 * softer than the screen showing it. 2048 x 1216 is 177 px a metre, crisp
 * from his feet; the canvas is still repainted only when the text changes.
 */
export const CANVAS_SCALE = 2
/** The canvas's real size, pixels. */
export const CANVAS_W = CW * CANVAS_SCALE
export const CANVAS_H = CH * CANVAS_SCALE

/** v (bottom-up) of the face's lower edge: the face is v in [FACE_V0, 1]. */
export const FACE_V0 = (STRIP_H * 2) / CH
/** v at the middle of the gold strip, sampled by the frame. */
export const GOLD_V = (STRIP_H * 1.5) / CH
/** v at the middle of the dark strip, sampled by the posts, footings and the back. */
export const DARK_V = (STRIP_H * 0.5) / CH

const GOLD = '#e7b54a'
const GOLD_LIGHT = '#ffd76a'
const CREAM = '#ffeccc'
const DIGIT = '#fff4cf'
const DIGIT_GLOW = '#ff8a1f'

type G = CanvasRenderingContext2D

/* ------------------------------------------------------------ helpers --- */

function roundRect(g: G, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath()
  g.moveTo(x + r, y)
  g.arcTo(x + w, y, x + w, y + h, r)
  g.arcTo(x + w, y + h, x, y + h, r)
  g.arcTo(x, y + h, x, y, r)
  g.arcTo(x, y, x + w, y, r)
  g.closePath()
}

function diamond(g: G, cx: number, cy: number, r: number) {
  g.beginPath()
  g.moveTo(cx, cy - r)
  g.lineTo(cx + r, cy)
  g.lineTo(cx, cy + r)
  g.lineTo(cx - r, cy)
  g.closePath()
  g.fill()
}

/** Text with a warm halo. The halo is painted, so it reads by day as well as blooming at night. */
function glowText(g: G, text: string, x: number, y: number, fill: string, glow: string, blur: number, maxWidth?: number) {
  g.save()
  g.shadowColor = glow
  // shadowBlur is in canvas pixels, untouched by the transform: scale it by hand.
  g.shadowBlur = blur * CANVAS_SCALE
  g.fillStyle = fill
  if (maxWidth === undefined) g.fillText(text, x, y)
  else g.fillText(text, x, y, maxWidth)
  g.restore()
}

/**
 * A row of fixed-width digit cells. `groups` are strings of digits; between
 * groups goes `sep` (":" or a diamond), each in its own fixed cell. Returns
 * each group's centre x, for the unit labels.
 */
function digitRow(
  g: G,
  groups: readonly string[],
  seps: readonly ('colon' | 'gap')[],
  y: number,
  px: number,
  cell: number,
  sepCell: number,
): number[] {
  let width = 0
  groups.forEach((group, i) => {
    width += group.length * cell
    if (i < seps.length) width += sepCell
  })
  let x = (CW - width) / 2
  const centres: number[] = []
  g.font = `700 ${px}px ${FONT_LATIN}`
  g.textAlign = 'center'
  g.textBaseline = 'alphabetic'
  groups.forEach((group, i) => {
    const groupW = group.length * cell
    // A dark tile behind each group, like a festival flap board.
    roundRect(g, x - 6, y - px * 0.8, groupW + 12, px * 0.98, 14)
    g.fillStyle = 'rgba(255, 190, 90, 0.08)'
    g.fill()
    g.lineWidth = 2
    g.strokeStyle = 'rgba(231, 181, 74, 0.35)'
    g.stroke()
    centres.push(x + groupW / 2)
    for (let k = 0; k < group.length; k++) {
      // ONE digit per fixed cell: no proportional advance, no jitter.
      glowText(g, group[k], x + cell * (k + 0.5), y, DIGIT, DIGIT_GLOW, px * 0.16)
    }
    x += groupW
    if (i < seps.length) {
      g.fillStyle = GOLD_LIGHT
      if (seps[i] === 'colon') {
        diamond(g, x + sepCell / 2, y - px * 0.52, px * 0.055)
        diamond(g, x + sepCell / 2, y - px * 0.18, px * 0.055)
      } else {
        diamond(g, x + sepCell / 2, y - px * 0.35, px * 0.08)
      }
      x += sepCell
    }
  })
  return centres
}

/** A flame, drawn as a shape (not an emoji font): outer orange, inner yellow, white core. */
export function drawFlame(g: G, cx: number, baseY: number, h: number, bright: boolean) {
  const w = h * 0.62
  const layer = (scale: number, fill: string | CanvasGradient) => {
    const hh = h * scale
    const ww = w * scale
    g.beginPath()
    g.moveTo(cx, baseY)
    g.bezierCurveTo(cx - ww * 0.62, baseY, cx - ww * 0.58, baseY - hh * 0.42, cx - ww * 0.22, baseY - hh * 0.62)
    g.bezierCurveTo(cx - ww * 0.3, baseY - hh * 0.8, cx - ww * 0.05, baseY - hh * 0.9, cx + ww * 0.04, baseY - hh)
    g.bezierCurveTo(cx + ww * 0.1, baseY - hh * 0.78, cx + ww * 0.5, baseY - hh * 0.62, cx + ww * 0.42, baseY - hh * 0.3)
    g.bezierCurveTo(cx + ww * 0.6, baseY - hh * 0.1, cx + ww * 0.3, baseY, cx, baseY)
    g.closePath()
    g.fillStyle = fill
    g.fill()
  }
  g.save()
  g.shadowColor = bright ? '#ff6a00' : '#b84a10'
  g.shadowBlur = (bright ? h * 0.35 : h * 0.15) * CANVAS_SCALE
  const outer = g.createLinearGradient(cx, baseY, cx, baseY - h)
  outer.addColorStop(0, '#ff4a12')
  outer.addColorStop(1, '#ff9a1f')
  layer(1, outer)
  g.shadowBlur = 0
  layer(0.66, '#ffc531')
  layer(0.34, '#fff4c4')
  g.restore()
}

/* --------------------------------------------------------- the canvas --- */

function drawBackground(g: G) {
  const bg = g.createLinearGradient(0, 0, 0, FACE_H)
  bg.addColorStop(0, '#24110a')
  bg.addColorStop(1, '#0e0604')
  g.fillStyle = bg
  g.fillRect(0, 0, CW, FACE_H)
  // Inner pinstripe and corner studs.
  g.strokeStyle = GOLD
  g.lineWidth = 5
  g.strokeRect(16, 16, CW - 32, FACE_H - 32)
  g.lineWidth = 1.5
  g.strokeStyle = 'rgba(231, 181, 74, 0.55)'
  g.strokeRect(26, 26, CW - 52, FACE_H - 52)
  g.fillStyle = GOLD_LIGHT
  for (const [x, y] of [
    [16, 16],
    [CW - 16, 16],
    [16, FACE_H - 16],
    [CW - 16, FACE_H - 16],
  ] as const) {
    diamond(g, x, y, 11)
  }
}

function drawStrips(g: G) {
  // Gold, for the frame: a soft vertical gradient so the bars catch light.
  const gold = g.createLinearGradient(0, FACE_H, 0, FACE_H + STRIP_H)
  gold.addColorStop(0, '#f2c65e')
  gold.addColorStop(0.5, '#d9a23a')
  gold.addColorStop(1, '#f2c65e')
  g.fillStyle = gold
  g.fillRect(0, FACE_H, CW, STRIP_H)
  // Dark painted timber, for the posts, the footings and the back.
  g.fillStyle = '#2b1c12'
  g.fillRect(0, FACE_H + STRIP_H, CW, STRIP_H)
}

function drawTitle(g: G) {
  g.textAlign = 'center'
  g.textBaseline = 'alphabetic'
  g.font = `800 56px ${FONT_LATIN}`
  glowText(g, TITLE_EN, CW / 2, 92, GOLD_LIGHT, '#ff9a2e', 10, CW - 120)
  g.font = `700 40px ${FONT_MALAYALAM}`
  // ONE fillText for the whole Malayalam line: the shaper needs it whole.
  glowText(g, TITLE_ML, CW / 2, 146, CREAM, '#ff9a2e', 6, CW - 120)
  // Divider with a centre stud.
  g.strokeStyle = 'rgba(231, 181, 74, 0.7)'
  g.lineWidth = 2
  g.beginPath()
  g.moveTo(120, 172)
  g.lineTo(CW / 2 - 22, 172)
  g.moveTo(CW / 2 + 22, 172)
  g.lineTo(CW - 120, 172)
  g.stroke()
  g.fillStyle = GOLD_LIGHT
  diamond(g, CW / 2, 172, 8)
}

function drawFooter(g: G) {
  g.textAlign = 'center'
  g.textBaseline = 'alphabetic'
  g.font = `700 36px ${FONT_LATIN}`
  glowText(g, FOOTER, CW / 2, 488, GOLD_LIGHT, '#ff9a2e', 6, CW - 120)
}

function drawCountdown(g: G, f: BoardFace) {
  drawTitle(g)
  const centres = digitRow(g, [f.days, f.hours, f.minutes, f.seconds], ['gap', 'colon', 'colon'], 344, 150, 84, 50)
  g.font = `700 24px ${FONT_LATIN}`
  g.fillStyle = '#e8c37a'
  g.textAlign = 'center'
  const labels = ['DAYS', 'HRS', 'MIN', 'SEC']
  centres.forEach((x, i) => g.fillText(labels[i], x, 400))
  drawFooter(g)
}

function drawFinal(g: G, f: BoardFace) {
  drawTitle(g)
  // The digits GROW for the last minute: just the seconds, twice the size.
  const centres = digitRow(g, [f.seconds], [], 398, 230, 140, 0)
  g.font = `700 24px ${FONT_LATIN}`
  g.fillStyle = '#e8c37a'
  g.textAlign = 'center'
  g.fillText('SECONDS', centres[0], 436)
  drawFooter(g)
}

function drawGreeting(g: G, f: BoardFace) {
  // Flames either side of the headline, and one over it.
  drawFlame(g, CW / 2, 150, 112, f.celebrating)
  drawFlame(g, 118, 300, 70, f.celebrating)
  drawFlame(g, CW - 118, 300, 70, f.celebrating)
  g.textAlign = 'center'
  g.textBaseline = 'alphabetic'
  g.font = `800 76px ${FONT_LATIN}`
  glowText(g, GREETING_EN, CW / 2, 280, DIGIT, DIGIT_GLOW, 14, CW - 300)
  g.font = `700 62px ${FONT_MALAYALAM}`
  // ONE fillText for the whole Malayalam line.
  glowText(g, GREETING_ML, CW / 2, 380, GOLD_LIGHT, '#ff9a2e', 10, CW - 160)
  drawFooter(g)
}

/** Paints the whole canvas for one face. */
export function drawBoard(g: G, f: BoardFace): void {
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.clearRect(0, 0, CANVAS_W, CANVAS_H)
  // Draw the layout at CANVAS_SCALE pixels a unit.
  g.setTransform(CANVAS_SCALE, 0, 0, CANVAS_SCALE, 0, 0)
  drawBackground(g)
  if (f.mode === 'countdown') drawCountdown(g, f)
  else if (f.mode === 'final') drawFinal(g, f)
  else drawGreeting(g, f)
  drawStrips(g)
}
