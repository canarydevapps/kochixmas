/**
 * The two painted textures: the "KOCHI 2027" board and the "Stand here" floor
 * marker. Drawn once on a 2D canvas, shared by every spot.
 *
 * Browser only (they need `document`). Callers own the textures and dispose
 * them on unmount.
 */

import { CanvasTexture, SRGBColorSpace } from 'three'

const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif'

function canvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  if (typeof document === 'undefined') return null
  const element = document.createElement('canvas')
  element.width = width
  element.height = height
  const context = element.getContext('2d')
  return context === null ? null : [element, context]
}

function star(context: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  context.beginPath()
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 === 0 ? r : r * 0.42
    const angle = -Math.PI / 2 + (i * Math.PI) / 5
    const px = x + Math.cos(angle) * radius
    const py = y + Math.sin(angle) * radius
    if (i === 0) context.moveTo(px, py)
    else context.lineTo(px, py)
  }
  context.closePath()
  context.fill()
}

/** The header board: gold lettering on festival maroon. */
export function createBoardTexture(): CanvasTexture | null {
  const made = canvas(1024, 224)
  if (made === null) return null
  const [element, c] = made
  const w = element.width
  const h = element.height

  const background = c.createLinearGradient(0, 0, 0, h)
  background.addColorStop(0, '#821a27')
  background.addColorStop(1, '#5a0f19')
  c.fillStyle = background
  c.fillRect(0, 0, w, h)

  c.strokeStyle = '#e0b24a'
  c.lineWidth = 6
  c.strokeRect(14, 14, w - 28, h - 28)
  c.lineWidth = 2
  c.strokeRect(26, 26, w - 52, h - 52)

  c.fillStyle = '#f4cd5a'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.font = `800 128px ${FONT}`
  c.fillText('KOCHI 2027', w / 2, h / 2 + 6)

  star(c, 82, h / 2, 26)
  star(c, w - 82, h / 2, 26)

  const texture = new CanvasTexture(element)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

/** One footprint, toes up, centred on (x, y). */
function foot(c: CanvasRenderingContext2D, x: number, y: number, mirror: number): void {
  c.save()
  c.translate(x, y)
  c.scale(mirror, 1)
  c.beginPath()
  c.ellipse(0, 6, 17, 34, 0.08, 0, Math.PI * 2)
  c.fill()
  c.beginPath()
  c.ellipse(-2, 52, 13, 16, 0, 0, Math.PI * 2)
  c.fill()
  // Toes, big to small, curving outward.
  const toes: [number, number, number][] = [
    [-9, -36, 7.5],
    [3, -40, 6],
    [12, -37, 5],
    [19, -31, 4.3],
    [24, -23, 3.8],
  ]
  for (const [tx, ty, tr] of toes) {
    c.beginPath()
    c.arc(tx, ty, tr, 0, Math.PI * 2)
    c.fill()
  }
  c.restore()
}

/** The floor marker: a painted ring, a pair of footprints and the words. */
export function createMarkerTexture(): CanvasTexture | null {
  const made = canvas(512, 512)
  if (made === null) return null
  const [element, c] = made
  const s = element.width
  const mid = s / 2

  // Soft fill, so the marker reads on dark paving and on sand alike.
  c.fillStyle = 'rgba(110, 20, 32, 0.38)'
  c.beginPath()
  c.arc(mid, mid, s * 0.47, 0, Math.PI * 2)
  c.fill()

  c.strokeStyle = 'rgba(244, 205, 90, 0.95)'
  c.lineWidth = 12
  c.beginPath()
  c.arc(mid, mid, s * 0.46, 0, Math.PI * 2)
  c.stroke()

  c.strokeStyle = 'rgba(250, 243, 226, 0.85)'
  c.lineWidth = 5
  c.setLineDash([22, 14])
  c.beginPath()
  c.arc(mid, mid, s * 0.4, 0, Math.PI * 2)
  c.stroke()
  c.setLineDash([])

  c.fillStyle = 'rgba(250, 243, 226, 0.92)'
  foot(c, mid - 42, mid + 8, -1)
  foot(c, mid + 42, mid + 8, 1)

  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.font = `800 46px ${FONT}`
  c.fillText('STAND HERE', mid, s * 0.2)
  c.font = `700 30px ${FONT}`
  c.fillStyle = 'rgba(244, 205, 90, 0.95)'
  c.fillText('GROUP PHOTO', mid, s * 0.8)

  const texture = new CanvasTexture(element)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 8
  return texture
}
