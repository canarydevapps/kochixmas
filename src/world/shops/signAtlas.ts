/**
 * Hand-painted shop boards, all of them in one texture.
 *
 * Fort Kochi's streets are lined with painted signboards — enamel-on-ply, a
 * flat colour field with the trade in Malayalam and the name in English (or
 * the other way round). This builds every board a scene needs into a single
 * atlas canvas and hands back the UV rect for each one, so a hundred signs are
 * one texture, one material and one instanced draw call.
 *
 * Only plain lettering is ever drawn. No logo, mark, wordmark or brand styling
 * is reproduced — a real shop's name appears as text on a painted board and
 * nothing more, the same way a street photograph would record it.
 */

import {
  CanvasTexture,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedMesh,
  Object3D,
  PlaneGeometry,
  ShaderMaterial,
  SRGBColorSpace,
  Vector4,
} from 'three'
import { MALAYALAM_FONT_STACK } from '../../lib/malayalamText'

export type SignRequest = {
  /** First line — usually the name. */
  line1: string
  /** Optional second line — usually the trade, in the other script. */
  line2?: string
  /** Board colour. */
  board: string
  /** Lettering colour. */
  ink: string
}

export type SignAtlas = {
  texture: CanvasTexture
  /** UV rect per sign: (u, v, width, height) in texture space. */
  rects: readonly Vector4[]
  /** Aspect ratio (width / height) of a cell, so quads are not stretched. */
  aspect: number
  dispose: () => void
}

/**
 * The shopfront atlas: 96 cells on a 2048 canvas, which is what 63 painted
 * frontages at their real surveyed positions need.
 */
const SHOPFRONT_LAYOUT = { width: 2048, height: 2048, columns: 4, rows: 24 } as const
export const SIGN_CAPACITY = SHOPFRONT_LAYOUT.columns * SHOPFRONT_LAYOUT.rows

/**
 * The stall atlas, which is a DIFFERENT shape and a different size on purpose.
 *
 * A stall board is a 2.3 m x 0.46 m strip over the counter, so its cells want an
 * aspect near 5, not the frontage atlas's 6. And the market needs twelve
 * boards, not ninety-six: on the 2048 canvas that was 16 MB of texture memory
 * to paint a dozen strips, which a mid-range Android pays for in the worst
 * possible place -- first load, over festival wifi. 1024 x 614 (six rows of
 * the same 512 x 102 cells; the softy and kulfi boards took the sixth) is
 * 2.5 MB and the boards are still 512 texels wide, which at 3 m is about one
 * screen pixel per texel.
 */
export const STALL_SIGN_LAYOUT = { width: 1024, height: 614, columns: 2, rows: 6 } as const

export type SignLayout = {
  readonly width: number
  readonly height: number
  readonly columns: number
  readonly rows: number
}

/**
 * Malayalam first in the stack. Devices that ship the script (every Android
 * and Windows machine in the region) render it; the rest fall back to Latin
 * and still read as a painted board rather than as broken glyphs, because the
 * English line carries the name either way.
 */
const FONT_STACK = MALAYALAM_FONT_STACK

function fitText(
  context: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  startSize: number,
  weight: number,
): number {
  let size = startSize
  for (let i = 0; i < 6; i++) {
    context.font = `${weight} ${size}px ${FONT_STACK}`
    const width = context.measureText(text).width
    if (width <= maxWidth) break
    size *= Math.max(maxWidth / width, 0.6)
  }
  return size
}

export function buildSignAtlas(
  signs: readonly SignRequest[],
  layout: SignLayout = SHOPFRONT_LAYOUT,
): SignAtlas {
  const CELL_WIDTH = layout.width / layout.columns
  const CELL_HEIGHT = layout.height / layout.rows
  const canvas = document.createElement('canvas')
  canvas.width = layout.width
  canvas.height = layout.height
  const context = canvas.getContext('2d')
  const rects: Vector4[] = []

  const count = Math.min(signs.length, layout.columns * layout.rows)
  for (let i = 0; i < count; i++) {
    const sign = signs[i]
    const column = i % layout.columns
    const row = Math.floor(i / layout.columns)
    const x = column * CELL_WIDTH
    const y = row * CELL_HEIGHT

    if (context) {
      context.save()
      context.beginPath()
      context.rect(x + 2, y + 2, CELL_WIDTH - 4, CELL_HEIGHT - 4)
      context.clip()

      // Board, then a painted border a shade darker, then the lettering.
      context.fillStyle = sign.board
      context.fillRect(x + 2, y + 2, CELL_WIDTH - 4, CELL_HEIGHT - 4)
      context.strokeStyle = sign.ink
      context.globalAlpha = 0.35
      context.lineWidth = 4
      context.strokeRect(x + 10, y + 8, CELL_WIDTH - 20, CELL_HEIGHT - 16)
      context.globalAlpha = 1

      context.fillStyle = sign.ink
      context.textAlign = 'center'
      context.textBaseline = 'middle'

      const centre = x + CELL_WIDTH / 2
      const inner = CELL_WIDTH - 44
      if (sign.line2) {
        const size1 = fitText(context, sign.line1, inner, CELL_HEIGHT * 0.46, 700)
        context.font = `700 ${size1}px ${FONT_STACK}`
        context.fillText(sign.line1, centre, y + CELL_HEIGHT * 0.38)
        const size2 = fitText(context, sign.line2, inner, CELL_HEIGHT * 0.3, 400)
        context.font = `400 ${size2}px ${FONT_STACK}`
        context.globalAlpha = 0.85
        context.fillText(sign.line2, centre, y + CELL_HEIGHT * 0.72)
        context.globalAlpha = 1
      } else {
        const size = fitText(context, sign.line1, inner, CELL_HEIGHT * 0.58, 700)
        context.font = `700 ${size}px ${FONT_STACK}`
        context.fillText(sign.line1, centre, y + CELL_HEIGHT * 0.52)
      }
      context.restore()
    }

    rects.push(
      new Vector4(
        x / layout.width,
        // Canvas y is top-down and UV v is bottom-up, so flip the row.
        1 - (y + CELL_HEIGHT) / layout.height,
        CELL_WIDTH / layout.width,
        CELL_HEIGHT / layout.height,
      ),
    )
  }

  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4

  return {
    texture,
    rects,
    aspect: CELL_WIDTH / CELL_HEIGHT,
    dispose() {
      texture.dispose()
    },
  }
}

const signVertexShader = /* glsl */ `
  attribute vec4 aUvRect;
  attribute float aGlow;

  varying vec2 vLocal;
  varying vec4 vRect;
  varying float vGlow;

  void main() {
    vLocal = uv;
    vRect = aUvRect;
    vGlow = aGlow;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`

const signFragmentShader = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uNight;
  uniform float uTime;

  varying vec2 vLocal;
  varying vec4 vRect;
  varying float vGlow;

  void main() {
    // A board is painted on BOTH faces, the right way round on each: seen from
    // behind (the back of a stall, a shop board from up the street) the quad's
    // u runs right-to-left, so flip it there or the lettering reads mirrored.
    // Same quad, same draw call; only the texel lookup changes.
    vec2 local = gl_FrontFacing ? vLocal : vec2(1.0 - vLocal.x, vLocal.y);
    vec4 board = texture2D(uMap, local * vRect.zw + vRect.xy);

    // By day the sun reads the board; at night a tube light over it does, and
    // half the tubes in Fort Kochi hum and flicker.
    float flicker = 0.94 + 0.06 * sin(uTime * 37.0 + vGlow * 91.0);
    float lit = mix(1.0, (0.55 + 0.75 * vGlow) * flicker, uNight);

    gl_FragColor = vec4(board.rgb * lit, 1.0);
  }
`

export type SignBoard = {
  /** Index into the atlas. */
  sign: number
  position: [number, number, number]
  yaw: number
  /** Board width in metres; height follows the atlas aspect. */
  width: number
  /** 0..1 how well lit this board is at night. */
  glow: number
}

export type SignMesh = {
  mesh: InstancedMesh
  update: (night: number, time: number) => void
  dispose: () => void
}

/**
 * One instanced mesh carrying every board in a scene. The per-instance
 * `aUvRect` picks the board out of the atlas, so all of them share a single
 * material and a single draw call.
 */
export function createSignMesh(atlas: SignAtlas, boards: readonly SignBoard[]): SignMesh {
  const geometry = new PlaneGeometry(1, 1)
  const rects = new Float32Array(boards.length * 4)
  const glows = new Float32Array(boards.length)

  boards.forEach((board, i) => {
    const rect = atlas.rects[board.sign % Math.max(atlas.rects.length, 1)]
    if (rect) {
      rects[i * 4] = rect.x
      rects[i * 4 + 1] = rect.y
      rects[i * 4 + 2] = rect.z
      rects[i * 4 + 3] = rect.w
    }
    glows[i] = board.glow
  })

  geometry.setAttribute('aUvRect', new InstancedBufferAttribute(rects, 4))
  geometry.setAttribute('aGlow', new InstancedBufferAttribute(glows, 1))

  const material = new ShaderMaterial({
    vertexShader: signVertexShader,
    fragmentShader: signFragmentShader,
    side: DoubleSide,
    uniforms: {
      uMap: { value: atlas.texture },
      uNight: { value: 1 },
      uTime: { value: 0 },
    },
  })

  const mesh = new InstancedMesh(geometry, material, Math.max(boards.length, 1))
  mesh.frustumCulled = false

  // Boards never move, so the instance matrices are written exactly once.
  const placement = new Object3D()
  boards.forEach((board, i) => {
    placement.position.set(board.position[0], board.position[1], board.position[2])
    placement.rotation.set(0, board.yaw, 0)
    placement.scale.set(board.width, board.width / atlas.aspect, 1)
    placement.updateMatrix()
    mesh.setMatrixAt(i, placement.matrix)
  })
  mesh.instanceMatrix.needsUpdate = true

  return {
    mesh,
    update(night, time) {
      material.uniforms.uNight.value = night
      material.uniforms.uTime.value = time
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}
