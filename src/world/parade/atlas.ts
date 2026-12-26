/**
 * THE PARADE'S ONE TEXTURE: a small canvas with the banner's words, the
 * closing float's words, the schedule sign, and a white block every other
 * surface samples (so the whole parade is one material and one draw call).
 *
 * The regions are plain numbers so the geometry can be built in node; the
 * drawing needs a 2D canvas and only runs in the browser. Only the sign's
 * region is ever redrawn, and only when its words change (once a parade).
 */

export const ATLAS_W = 1024
export const ATLAS_H = 768

export type AtlasRegion = { u0: number; v0: number; u1: number; v1: number; px: readonly [number, number, number, number] }

/** Pixel rect [x, y, w, h] (canvas, y down) -> uv rect (flipY, v up). */
function region(x: number, y: number, w: number, h: number): AtlasRegion {
  return { u0: x / ATLAS_W, u1: (x + w) / ATLAS_W, v0: 1 - (y + h) / ATLAS_H, v1: 1 - y / ATLAS_H, px: [x, y, w, h] }
}

export const ATLAS_REGION = {
  /** "FORT KOCHI CARNIVAL 2027" — 8.6:1, the carried banner's cloth. */
  banner: region(0, 0, 1024, 119),
  /** "HAPPY NEW YEAR" / "2027" — 4:1, the closing float's panels. */
  newYear: region(0, 128, 1024, 255),
  /** The schedule sign — 4:3. */
  sign: region(0, 392, 512, 384 - 8),
} as const

/** The middle of the white block at the bottom-right. */
export const WHITE_UV: readonly [number, number] = [(ATLAS_W - 32) / ATLAS_W, 16 / ATLAS_H]

const FONT = '"Trebuchet MS", "Segoe UI", system-ui, sans-serif'

function fit(ctx: CanvasRenderingContext2D, text: string, weight: string, size: number, maxW: number): void {
  let s = size
  ctx.font = `${weight} ${s}px ${FONT}`
  while (ctx.measureText(text).width > maxW && s > 10) {
    s -= 2
    ctx.font = `${weight} ${s}px ${FONT}`
  }
}

function frame(ctx: CanvasRenderingContext2D, r: AtlasRegion, bg: string, border: string): void {
  const [x, y, w, h] = r.px
  ctx.fillStyle = bg
  ctx.fillRect(x, y, w, h)
  ctx.strokeStyle = border
  ctx.lineWidth = 8
  ctx.strokeRect(x + 6, y + 6, w - 12, h - 12)
}

/** Paint the fixed parts: white block, banner, New Year panel. */
export function drawStaticAtlas(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(ATLAS_W - 64, ATLAS_H - 32, 64, 32)

  const b = ATLAS_REGION.banner
  frame(ctx, b, '#b71c1c', '#ffd54f')
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  fit(ctx, 'FORT KOCHI CARNIVAL 2027', '900', 84, b.px[2] - 60)
  ctx.fillStyle = '#ffe082'
  ctx.fillText('FORT KOCHI CARNIVAL 2027', b.px[0] + b.px[2] / 2, b.px[1] + b.px[3] / 2 + 4)

  const n = ATLAS_REGION.newYear
  frame(ctx, n, '#311b92', '#ffd54f')
  fit(ctx, 'HAPPY NEW YEAR', '900', 120, n.px[2] - 80)
  ctx.fillStyle = '#ffffff'
  ctx.fillText('HAPPY NEW YEAR', n.px[0] + n.px[2] / 2, n.px[1] + n.px[3] * 0.36)
  ctx.font = `900 96px ${FONT}`
  ctx.fillStyle = '#ffd54f'
  ctx.fillText('★ 2027 ★', n.px[0] + n.px[2] / 2, n.px[1] + n.px[3] * 0.76)
}

/** Paint the schedule sign with its two lines. */
export function drawSign(ctx: CanvasRenderingContext2D, line1: string, line2: string): void {
  const r = ATLAS_REGION.sign
  const [x, y, w, h] = r.px
  frame(ctx, r, '#4a148c', '#ffd54f')
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#ffd54f'
  fit(ctx, '🎉 CARNIVAL PARADE', '900', 56, w - 40)
  ctx.fillText('🎉 CARNIVAL PARADE', x + w / 2, y + h * 0.2)
  ctx.fillStyle = '#ffffff'
  fit(ctx, line1, '900', 76, w - 40)
  ctx.fillText(line1, x + w / 2, y + h * 0.52)
  ctx.fillStyle = '#e1bee7'
  fit(ctx, line2, '700', 40, w - 40)
  ctx.fillText(line2, x + w / 2, y + h * 0.8)
}
