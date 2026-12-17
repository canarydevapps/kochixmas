/**
 * The two textures this module needs, both drawn at runtime on a 2D canvas.
 *
 * NO ASSET FILES. Everything is vector-drawn in a few dozen lines, which means
 * nothing to download on festival mobile data, nothing to 404, no loader state
 * to get wrong, and no licence to attribute. The glyph atlas is 15 kB of GPU
 * memory; a sprite sheet of the same thing would be a request on the critical
 * path of a page somebody opened at 23:58.
 *
 * ONE TEXTURE PER SYSTEM. Both are ATLASES rather than one texture per item,
 * because that is what lets the renderer draw every plume in one instanced call
 * and every name tag in one more. Sixteen individual name sprites — which is
 * what the world does today — is sixteen draw calls and sixteen material binds;
 * sixteen cells of one atlas is one of each.
 */

import { ATLAS_COLUMNS, ATLAS_ROWS } from './burst'
import { MAX_TAGS } from './nameTags'

// ---------------------------------------------------------------------------
// Burst glyphs
// ---------------------------------------------------------------------------

/** 128 px a cell. The glyphs are soft shapes seen at a distance, so resolution
 *  past this buys nothing; 4x2 cells is a 512x256 texture. */
export const GLYPH_CELL = 128
export const GLYPH_ATLAS_WIDTH = GLYPH_CELL * ATLAS_COLUMNS
export const GLYPH_ATLAS_HEIGHT = GLYPH_CELL * ATLAS_ROWS

/**
 * Draws all eight cells. Order matches the CELL_* constants in burst.ts.
 *
 * WHITE ONLY. Every glyph is drawn in white and tinted per-instance in the
 * shader, so one texture serves five emote colours and the colours themselves
 * stay in one place (EMOTE_COLOR) rather than being baked into pixels where
 * nobody can find them.
 */
export function drawGlyphAtlas(context: CanvasRenderingContext2D): void {
  context.clearRect(0, 0, GLYPH_ATLAS_WIDTH, GLYPH_ATLAS_HEIGHT)
  context.save()
  context.strokeStyle = '#ffffff'
  context.fillStyle = '#ffffff'
  context.lineCap = 'round'
  context.lineJoin = 'round'

  for (let cell = 0; cell < ATLAS_COLUMNS * ATLAS_ROWS; cell++) {
    const column = cell % ATLAS_COLUMNS
    const row = Math.floor(cell / ATLAS_COLUMNS)
    context.save()
    context.translate(column * GLYPH_CELL, row * GLYPH_CELL)
    // Every glyph is drawn inside a 0..1 box and scaled up, so the shapes below
    // read as proportions rather than as pixel counts.
    context.scale(GLYPH_CELL, GLYPH_CELL)
    /*
     * CLIP TO THE CELL. Not hygiene — load-bearing. The beacon cell is built
     * with `destination-in`, and a composite operation is NOT limited by the
     * current transform: without a clip it keeps destination pixels only where
     * the beacon's own rectangle is, which ERASES every cell drawn before it.
     * The glyph atlas came out as one column of beacons until this was here.
     */
    context.beginPath()
    context.rect(0, 0, 1, 1)
    context.clip()
    context.lineWidth = 0.075
    drawCell(context, cell)
    context.restore()
  }
  context.restore()
}

function drawCell(context: CanvasRenderingContext2D, cell: number): void {
  switch (cell) {
    case 0:
      drawHand(context)
      break
    case 1:
      drawStar(context)
      break
    case 2:
      drawClap(context)
      break
    case 3:
      drawNote(context)
      break
    case 4:
      drawChevron(context)
      break
    case 5:
      drawSpark(context)
      break
    case 6:
      drawBeacon(context)
      break
    default:
      drawLantern(context)
      break
  }
}

/** Wave: an open hand. Four fingers and a thumb as rounded strokes — a filled
 *  mitten shape turns to mush below twenty pixels, strokes survive it. */
function drawHand(context: CanvasRenderingContext2D): void {
  context.lineWidth = 0.1
  context.beginPath()
  context.moveTo(0.5, 0.86)
  context.lineTo(0.5, 0.46)
  context.stroke()
  const fingers: [number, number, number][] = [
    [0.3, 0.52, 0.2],
    [0.42, 0.44, 0.12],
    [0.56, 0.42, 0.1],
    [0.68, 0.5, 0.18],
  ]
  for (const [x, y, lean] of fingers) {
    context.beginPath()
    context.moveTo(0.5 - (0.5 - x) * 0.35, 0.6)
    context.lineTo(x + lean * 0.1, y)
    context.stroke()
  }
  context.beginPath()
  context.arc(0.5, 0.64, 0.14, 0, Math.PI * 2)
  context.fill()
}

/** Cheer: a four-point star with a long vertical axis, which is the shape that
 *  survives being two pixels wide — the axis stays a line of light. */
function drawStar(context: CanvasRenderingContext2D): void {
  context.beginPath()
  context.moveTo(0.5, 0.05)
  context.quadraticCurveTo(0.56, 0.44, 0.95, 0.5)
  context.quadraticCurveTo(0.56, 0.56, 0.5, 0.95)
  context.quadraticCurveTo(0.44, 0.56, 0.05, 0.5)
  context.quadraticCurveTo(0.44, 0.44, 0.5, 0.05)
  context.closePath()
  context.fill()
}

/** Clap: two arcs meeting, with a small burst between them. */
function drawClap(context: CanvasRenderingContext2D): void {
  context.lineWidth = 0.1
  context.beginPath()
  context.arc(0.32, 0.5, 0.26, -Math.PI * 0.45, Math.PI * 0.45)
  context.stroke()
  context.beginPath()
  context.arc(0.68, 0.5, 0.26, Math.PI * 0.55, Math.PI * 1.45)
  context.stroke()
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2 + Math.PI / 8
    context.beginPath()
    context.moveTo(0.5 + Math.cos(angle) * 0.08, 0.5 + Math.sin(angle) * 0.08)
    context.lineTo(0.5 + Math.cos(angle) * 0.19, 0.5 + Math.sin(angle) * 0.19)
    context.lineWidth = 0.055
    context.stroke()
  }
}

/** Dance: a quaver. The flag is what makes it a note rather than a lollipop. */
function drawNote(context: CanvasRenderingContext2D): void {
  context.lineWidth = 0.085
  context.beginPath()
  context.moveTo(0.58, 0.76)
  context.lineTo(0.58, 0.14)
  context.stroke()
  context.beginPath()
  context.moveTo(0.58, 0.16)
  context.quadraticCurveTo(0.9, 0.24, 0.8, 0.46)
  context.stroke()
  context.beginPath()
  context.ellipse(0.43, 0.76, 0.17, 0.13, -0.32, 0, Math.PI * 2)
  context.fill()
}

/** Point: a stacked chevron. Drawn pointing UP because the particles stack
 *  upward; the renderer never rotates it, so the shape and the motion agree. */
function drawChevron(context: CanvasRenderingContext2D): void {
  context.lineWidth = 0.12
  for (let i = 0; i < 2; i++) {
    const y = 0.38 + i * 0.3
    context.beginPath()
    context.moveTo(0.18, y + 0.18)
    context.lineTo(0.5, y - 0.1)
    context.lineTo(0.82, y + 0.18)
    context.stroke()
  }
}

/** A plain soft dot with a halo. Every third particle, so a dense plume is not
 *  wallpaper made of one repeated icon. */
function drawSpark(context: CanvasRenderingContext2D): void {
  const gradient = context.createRadialGradient(0.5, 0.5, 0, 0.5, 0.5, 0.5)
  gradient.addColorStop(0, 'rgba(255,255,255,1)')
  gradient.addColorStop(0.28, 'rgba(255,255,255,0.72)')
  gradient.addColorStop(1, 'rgba(255,255,255,0)')
  context.fillStyle = gradient
  context.fillRect(0, 0, 1, 1)
  context.fillStyle = '#ffffff'
}

/**
 * The beacon column: a vertical soft bar, bright at the base, gone at the top.
 *
 * Drawn as a gradient with HARD horizontal falloff too (a second gradient
 * multiplied in), because a bar with crisp sides reads as a rectangle of fog
 * rather than as light.
 */
function drawBeacon(context: CanvasRenderingContext2D): void {
  const vertical = context.createLinearGradient(0, 1, 0, 0)
  vertical.addColorStop(0, 'rgba(255,255,255,0.95)')
  vertical.addColorStop(0.45, 'rgba(255,255,255,0.4)')
  vertical.addColorStop(1, 'rgba(255,255,255,0)')
  context.fillStyle = vertical
  context.fillRect(0, 0, 1, 1)

  context.globalCompositeOperation = 'destination-in'
  const horizontal = context.createLinearGradient(0, 0, 1, 0)
  horizontal.addColorStop(0, 'rgba(0,0,0,0)')
  horizontal.addColorStop(0.5, 'rgba(0,0,0,1)')
  horizontal.addColorStop(1, 'rgba(0,0,0,0)')
  context.fillStyle = horizontal
  context.fillRect(0, 0, 1, 1)
  context.globalCompositeOperation = 'source-over'
  context.fillStyle = '#ffffff'
}

/**
 * A sky lantern: a bright core inside a taller soft envelope, brighter at the
 * bottom where the flame is.
 *
 * Deliberately NOT a modelled paper box. At the distance a released lantern is
 * seen from — tens of metres and climbing — a real one IS a soft glowing blob
 * with a hot base, and a modelled box with a texture would be more triangles,
 * more memory and less convincing.
 */
function drawLantern(context: CanvasRenderingContext2D): void {
  const envelope = context.createRadialGradient(0.5, 0.58, 0.02, 0.5, 0.54, 0.46)
  envelope.addColorStop(0, 'rgba(255,255,255,1)')
  envelope.addColorStop(0.3, 'rgba(255,255,255,0.78)')
  envelope.addColorStop(0.62, 'rgba(255,255,255,0.26)')
  envelope.addColorStop(1, 'rgba(255,255,255,0)')
  context.fillStyle = envelope
  context.save()
  // Taller than wide, like the thing it is.
  context.translate(0.5, 0.5)
  context.scale(0.82, 1)
  context.translate(-0.5, -0.5)
  context.fillRect(0, 0, 1, 1)
  context.restore()

  // The flame: a small hot core low in the envelope.
  const core = context.createRadialGradient(0.5, 0.66, 0, 0.5, 0.66, 0.12)
  core.addColorStop(0, 'rgba(255,255,255,1)')
  core.addColorStop(1, 'rgba(255,255,255,0)')
  context.fillStyle = core
  context.fillRect(0.3, 0.46, 0.4, 0.4)
  context.fillStyle = '#ffffff'
}

/** Builds the glyph atlas canvas. Returns null where there is no 2D context —
 *  a headless test, or a browser that has run out of canvases. */
export function buildGlyphAtlasCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = GLYPH_ATLAS_WIDTH
  canvas.height = GLYPH_ATLAS_HEIGHT
  const context = canvas.getContext('2d')
  if (context === null) return null
  drawGlyphAtlas(context)
  return canvas
}

// ---------------------------------------------------------------------------
// Name tags
// ---------------------------------------------------------------------------

/** One cell per tag slot. 256x64 is enough for 16 characters at a weight that
 *  survives being scaled down to 55%; 2 columns x 8 rows is a 512x512 texture. */
export const TAG_CELL_WIDTH = 256
export const TAG_CELL_HEIGHT = 64
export const TAG_ATLAS_COLUMNS = 2
export const TAG_ATLAS_ROWS = Math.ceil(MAX_TAGS / TAG_ATLAS_COLUMNS)
export const TAG_ATLAS_WIDTH = TAG_CELL_WIDTH * TAG_ATLAS_COLUMNS
export const TAG_ATLAS_HEIGHT = TAG_CELL_HEIGHT * TAG_ATLAS_ROWS

/** UV offset and scale for a tag cell, for the instanced quad's attribute. */
export function tagCellUv(slot: number): { u: number; v: number; du: number; dv: number } {
  const column = slot % TAG_ATLAS_COLUMNS
  const row = Math.floor(slot / TAG_ATLAS_COLUMNS)
  return {
    u: column / TAG_ATLAS_COLUMNS,
    // Canvas rows run top-down, texture V runs bottom-up.
    v: 1 - (row + 1) / TAG_ATLAS_ROWS,
    du: 1 / TAG_ATLAS_COLUMNS,
    dv: 1 / TAG_ATLAS_ROWS,
  }
}

/**
 * Paints one name into one cell.
 *
 * The plate is a rounded rectangle sized to the TEXT, not to the cell, so a
 * three-letter name is a small plate rather than a wide empty bar — which keeps
 * the overlap boxes honest and stops short names eating the screen. The width
 * it ends up using is returned, so the renderer can set the quad's aspect to
 * match and the plate is never stretched.
 *
 * Returns the used width as a FRACTION of the cell, 0..1.
 */
export function paintTagCell(
  context: CanvasRenderingContext2D,
  slot: number,
  name: string,
  accent: string | null,
): number {
  const column = slot % TAG_ATLAS_COLUMNS
  const row = Math.floor(slot / TAG_ATLAS_COLUMNS)
  const originX = column * TAG_CELL_WIDTH
  const originY = row * TAG_CELL_HEIGHT

  context.save()
  context.clearRect(originX, originY, TAG_CELL_WIDTH, TAG_CELL_HEIGHT)
  context.translate(originX, originY)

  const fontSize = 30
  context.font = `600 ${fontSize}px system-ui, -apple-system, "Segoe UI", sans-serif`
  context.textAlign = 'center'
  context.textBaseline = 'middle'

  const padding = 20
  const measured = Math.min(TAG_CELL_WIDTH - padding * 2 - 4, context.measureText(name).width)
  const plateWidth = Math.min(TAG_CELL_WIDTH - 4, measured + padding * 2)
  const left = (TAG_CELL_WIDTH - plateWidth) / 2
  const top = 6
  const plateHeight = TAG_CELL_HEIGHT - 12
  const radius = plateHeight / 2

  // Dark plate. 0.58 alpha: opaque enough that white text holds against a sky
  // full of fireworks, translucent enough that it is a label and not a sticker.
  context.fillStyle = 'rgba(8, 10, 18, 0.58)'
  roundedRect(context, left, top, plateWidth, plateHeight, radius)
  context.fill()

  if (accent !== null) {
    // A thin accent ring, used for someone speaking or emoting at you. A ring
    // rather than a fill, so the name is never harder to read for being marked.
    context.strokeStyle = accent
    context.lineWidth = 2.5
    roundedRect(context, left + 1.25, top + 1.25, plateWidth - 2.5, plateHeight - 2.5, radius - 1.25)
    context.stroke()
  }

  context.fillStyle = '#f6f1e4'
  context.fillText(name, TAG_CELL_WIDTH / 2, TAG_CELL_HEIGHT / 2 + 1, TAG_CELL_WIDTH - padding * 2)
  context.restore()

  return plateWidth / TAG_CELL_WIDTH
}

function roundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2))
  context.beginPath()
  context.moveTo(x + r, y)
  context.lineTo(x + width - r, y)
  context.quadraticCurveTo(x + width, y, x + width, y + r)
  context.lineTo(x + width, y + height - r)
  context.quadraticCurveTo(x + width, y + height, x + width - r, y + height)
  context.lineTo(x + r, y + height)
  context.quadraticCurveTo(x, y + height, x, y + height - r)
  context.lineTo(x, y + r)
  context.quadraticCurveTo(x, y, x + r, y)
  context.closePath()
}

export function buildTagAtlasCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = TAG_ATLAS_WIDTH
  canvas.height = TAG_ATLAS_HEIGHT
  const context = canvas.getContext('2d')
  if (context === null) return null
  context.clearRect(0, 0, TAG_ATLAS_WIDTH, TAG_ATLAS_HEIGHT)
  return canvas
}
