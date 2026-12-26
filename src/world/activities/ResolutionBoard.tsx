/**
 * The Resolution board by the rain tree: the room's latest resolutions, with
 * names, in big type on a two-sided sign. See `RESOLUTION_BOARD` in sites.ts
 * for where it stands and why.
 *
 * Cheap on purpose: ONE mesh (panel and posts merged), ONE Lambert material and
 * ONE CanvasTexture used as both its colour and its emissive map, so it reads
 * at night without a light. The canvas is redrawn only when the list it shows
 * changes (`boardKey`), never per frame. Both faces of the panel map to the
 * same text region, each the right way round from its own side; the edges and
 * the posts map to a wood strip under it.
 */

import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  BoxGeometry,
  type BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  MeshLambertMaterial,
  SRGBColorSpace,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

import { BOARD_ENTRIES, boardKey, layoutBoard, type BoardCard } from './boardLayout'
import { RESOLUTION_BOARD as BOARD } from './sites'
import { activityState } from './store'
import { MALAYALAM_FONTS } from '../../lib/malayalamText'

/** Canvas: the text face on top, a wood strip under it. Same aspect as the
 *  panel (3.6 x 2.7 m) so the type is not stretched. */
const CW = 1536
const FACE_H = 1152
const WOOD_H = 64
const CH = FACE_H + WOOD_H
/** v of the line between the face and the wood (texture v runs bottom-up). */
const V_SPLIT = WOOD_H / CH

const FONT = `system-ui, 'Segoe UI', ${MALAYALAM_FONTS}, Roboto, sans-serif`
const TEXT_PX = 40
const NAME_PX = 30
const LINE_H = 46
const PAD = 40
const HEADER_H = 168
const COLS = 2
const ROWS = BOARD_ENTRIES / COLS
const GAP = 20
const CARD_W = (CW - PAD * 2 - GAP * (COLS - 1)) / COLS
const CARD_H = (FACE_H - HEADER_H - PAD - GAP * (ROWS - 1)) / ROWS
const CARD_PAD = 22

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath()
  g.moveTo(x + r, y)
  g.arcTo(x + w, y, x + w, y + h, r)
  g.arcTo(x + w, y + h, x, y + h, r)
  g.arcTo(x, y + h, x, y, r)
  g.arcTo(x, y, x + w, y, r)
  g.closePath()
}

function drawWood(g: CanvasRenderingContext2D) {
  g.fillStyle = '#5a3a22'
  g.fillRect(0, FACE_H, CW, WOOD_H)
  g.strokeStyle = 'rgba(30, 16, 8, 0.45)'
  g.lineWidth = 3
  for (let i = 0; i < 6; i++) {
    const y = FACE_H + 6 + i * 10
    g.beginPath()
    g.moveTo(0, y)
    g.bezierCurveTo(CW * 0.3, y + 4, CW * 0.6, y - 4, CW, y + 2)
    g.stroke()
  }
}

function drawBoard(g: CanvasRenderingContext2D, cards: BoardCard[], total: number): void {
  // Face: deep night blue, a warm marigold frame.
  const bg = g.createLinearGradient(0, 0, 0, FACE_H)
  bg.addColorStop(0, '#16224a')
  bg.addColorStop(1, '#0c1430')
  g.fillStyle = bg
  g.fillRect(0, 0, CW, FACE_H)
  g.strokeStyle = '#ffcf5a'
  g.lineWidth = 14
  g.strokeRect(7, 7, CW - 14, FACE_H - 14)

  g.textBaseline = 'alphabetic'
  g.textAlign = 'center'
  g.fillStyle = '#ffd76a'
  g.font = `700 76px ${FONT}`
  g.fillText('⭐ Resolutions for 2027 ⭐', CW / 2, 92, CW - PAD * 2)
  g.fillStyle = 'rgba(255, 255, 255, 0.82)'
  g.font = `500 36px ${FONT}`
  g.fillText(
    total > BOARD_ENTRIES
      ? `The latest ${BOARD_ENTRIES} of ${total} on the tree · hang yours under the rain tree (E)`
      : 'Hang yours under the rain tree (E) · everyone here can read it',
    CW / 2,
    142,
    CW - PAD * 2,
  )

  if (cards.length === 0) {
    g.fillStyle = 'rgba(255, 255, 255, 0.9)'
    g.font = `600 52px ${FONT}`
    g.fillText('No resolutions yet.', CW / 2, FACE_H / 2 + 20)
    g.fillStyle = '#ffd76a'
    g.font = `500 40px ${FONT}`
    g.fillText('Be the first: walk under the rain tree and press E.', CW / 2, FACE_H / 2 + 90, CW - PAD * 2)
  }

  g.textAlign = 'left'
  cards.forEach((card, i) => {
    const col = i % COLS
    const row = Math.floor(i / COLS)
    const x = PAD + col * (CARD_W + GAP)
    const y = HEADER_H + row * (CARD_H + GAP)
    roundRect(g, x, y, CARD_W, CARD_H, 18)
    g.fillStyle = i === 0 ? 'rgba(255, 215, 106, 0.16)' : 'rgba(255, 255, 255, 0.07)'
    g.fill()
    g.lineWidth = 3
    g.strokeStyle = i === 0 ? 'rgba(255, 215, 106, 0.7)' : 'rgba(255, 255, 255, 0.16)'
    g.stroke()

    g.fillStyle = '#ffffff'
    g.font = `600 ${TEXT_PX}px ${FONT}`
    card.lines.forEach((line, k) => {
      g.fillText(line, x + CARD_PAD, y + CARD_PAD + TEXT_PX + k * LINE_H, CARD_W - CARD_PAD * 2)
    })
    g.fillStyle = '#ffd76a'
    g.font = `500 ${NAME_PX}px ${FONT}`
    g.fillText(`— ${card.name}`, x + CARD_PAD, y + CARD_H - CARD_PAD + 4, CARD_W - CARD_PAD * 2)
  })
}

/** Rewrites a box's uvs: its ±z faces show the text face, the rest the wood. */
function mapBox(geometry: BoxGeometry, textFaces: boolean): BoxGeometry {
  const uv = geometry.getAttribute('uv') as BufferAttribute
  // BoxGeometry (one segment each way) is 6 faces of 4 vertices, in the order
  // +x, -x, +y, -y, +z, -z.
  for (let face = 0; face < 6; face++) {
    const text = textFaces && face >= 4
    for (let k = 0; k < 4; k++) {
      const i = face * 4 + k
      const u = uv.getX(i)
      const v = uv.getY(i)
      if (text) uv.setXY(i, u, V_SPLIT + v * (1 - V_SPLIT))
      else uv.setXY(i, 0.05 + u * 0.9, 0.1 * V_SPLIT + v * 0.8 * V_SPLIT)
    }
  }
  uv.needsUpdate = true
  return geometry
}

function buildGeometry(): BufferGeometry {
  const { width, height, depth, bottom, post } = BOARD
  const panel = mapBox(new BoxGeometry(width, height, depth), true)
  panel.translate(0, bottom + height / 2, 0)
  const postH = bottom + height + 0.12
  const parts: BufferGeometry[] = [panel]
  for (const side of [-1, 1]) {
    const p = mapBox(new BoxGeometry(post, postH, post), false)
    p.translate(side * (width / 2 + post / 2), postH / 2, 0)
    parts.push(p)
  }
  // A cap along the top, so the panel reads as a sign and not a screen.
  const cap = mapBox(new BoxGeometry(width + post * 2 + 0.1, 0.1, depth + 0.1), false)
  cap.translate(0, bottom + height + 0.05, 0)
  parts.push(cap)
  const merged = mergeGeometries(parts)
  for (const part of parts) part.dispose()
  if (!merged) throw new Error('[ResolutionBoard] could not merge the sign')
  return merged
}

export default function ResolutionBoard({ night }: { night: number }) {
  const parts = useMemo(() => {
    const canvas = document.createElement('canvas')
    canvas.width = CW
    canvas.height = CH
    const texture = new CanvasTexture(canvas)
    texture.colorSpace = SRGBColorSpace
    texture.anisotropy = 4
    const material = new MeshLambertMaterial({
      map: texture,
      emissiveMap: texture,
      emissive: '#ffffff',
      emissiveIntensity: 0.3,
    })
    return { canvas, texture, material, geometry: buildGeometry() }
  }, [])

  useEffect(
    () => () => {
      parts.texture.dispose()
      parts.material.dispose()
      parts.geometry.dispose()
    },
    [parts],
  )

  const seen = useRef({ version: -1, key: '\u0000' })
  // Held by reference: the frame loop writes through it (see RainTree.tsx).
  const partsRef = useRef(parts)

  useFrame(() => {
    const { canvas, texture, material } = partsRef.current
    // Brighter by night so it reads in the dark; by day the sun lights it.
    material.emissiveIntensity = 0.28 + 0.62 * night
    const memo = seen.current
    if (memo.version === activityState.version) return
    memo.version = activityState.version
    const key = `${boardKey(activityState.stars)}#${activityState.stars.length}`
    if (key === memo.key) return
    memo.key = key
    const g = canvas.getContext('2d')
    if (!g) return
    g.font = `600 ${TEXT_PX}px ${FONT}`
    const cards = layoutBoard(
      activityState.stars,
      CARD_W - CARD_PAD * 2,
      (text) => g.measureText(text).width,
    )
    drawBoard(g, cards, activityState.stars.length)
    drawWood(g)
    texture.needsUpdate = true
  })

  return (
    <mesh
      geometry={parts.geometry}
      material={parts.material}
      position={[BOARD.x, 0, BOARD.z]}
      rotation={[0, BOARD.yaw, 0]}
      castShadow={false}
      receiveShadow={false}
    />
  )
}
