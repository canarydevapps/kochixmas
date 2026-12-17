/**
 * How much graphics memory the scene is holding, in bytes.
 *
 * WHY IT IS AN ESTIMATE AND NOT A READING. WebGL will not tell you. There is
 * no `gl.getParameter(MEMORY_USED)`; `renderer.info.memory` gives you the
 * NUMBER of geometries and textures and nothing about their size, and
 * `WEBGL_debug_renderer_info` gives you a driver string. So this walks the
 * scene and adds up what the formats imply, which is the best anyone can do
 * from inside a page.
 *
 * WHY IT MATTERS MORE ON A PHONE THAN THE FRAME TIME. A mid-range Android has
 * no dedicated video memory: textures and vertex buffers live in the same
 * LPDDR4X the operating system, the browser and every background app are
 * using, and Chrome on Android will drop a WebGL context -- the whole canvas
 * goes black and `webglcontextlost` fires -- rather than let a tab push the
 * device into swap. A scene that is 40 MB of textures is not slow, it is
 * fragile, and the failure is total rather than gradual. That is a different
 * kind of risk from a low frame rate and is worth knowing separately.
 *
 * WHAT IS COUNTED
 *
 *   textures    width x height x bytes-per-texel, x 1.333 when mipmapped,
 *               because a full mip chain is a third again on top of level 0.
 *   geometry    every attribute's byte length, plus the index buffer.
 *   targets     render targets are NOT in the scene graph and so are NOT
 *               counted here -- the bloom chain's half-float scene target is
 *               the biggest single allocation in this app and `bloom.ts` is
 *               where it is accounted for. This figure is scene content only,
 *               and says so.
 */

import {
  AlphaFormat,
  ByteType,
  FloatType,
  HalfFloatType,
  IntType,
  RedFormat,
  RGBAFormat,
  RGFormat,
  ShortType,
  UnsignedByteType,
  UnsignedIntType,
  UnsignedShortType,
} from 'three'
import type { Object3D, Texture } from 'three'

export type MemoryEstimate = {
  /** Scene textures, bytes, mip chains included. */
  textureBytes: number
  /** Distinct textures counted. Shared ones are counted once. */
  textureCount: number
  /** The largest single texture, as `[width, height, bytes]`. */
  largestTexture: [number, number, number] | null
  /** Vertex and index buffers, bytes. */
  geometryBytes: number
  /** Distinct geometries counted. */
  geometryCount: number
  /** Instance matrices and colours: 64 and 12 bytes an instance. */
  instanceBytes: number
  /** The three above, added. Render targets are not included -- see the header. */
  totalBytes: number
}

/*
 * Bytes per channel and channels per texel, taken from three's own constants
 * rather than written out as numbers. The first draft of this file hard-coded
 * them and got two wrong -- `FloatType` and `HalfFloatType` are 1015 and 1016
 * and the table had them transposed, which would have reported a half-float
 * texture at twice its size. Importing the constants makes that class of
 * mistake impossible and survives a three.js upgrade renumbering them.
 */
const BYTES_BY_TYPE = new Map<number, number>([
  [UnsignedByteType, 1],
  [ByteType, 1],
  [ShortType, 2],
  [UnsignedShortType, 2],
  [IntType, 4],
  [UnsignedIntType, 4],
  [HalfFloatType, 2],
  [FloatType, 4],
])

/**
 * Channels implied by three's format constants. Only the ones this project
 * uses are listed; anything else falls back to four, which errs high -- the
 * right direction for a memory estimate.
 */
const CHANNELS_BY_FORMAT = new Map<number, number>([
  [RGBAFormat, 4],
  [RedFormat, 1],
  [RGFormat, 2],
  [AlphaFormat, 1],
])

export function estimateMemory(root: Object3D): MemoryEstimate {
  const textures = new Set<Texture>()
  const geometries = new Set<object>()
  let textureBytes = 0
  let geometryBytes = 0
  let instanceBytes = 0
  let largestTexture: [number, number, number] | null = null

  root.traverse((object) => {
    const node = object as Object3D & {
      isMesh?: boolean
      isPoints?: boolean
      isLine?: boolean
      count?: number
      instanceMatrix?: unknown
      instanceColor?: unknown
      geometry?: {
        attributes?: Record<string, { array?: { byteLength?: number } }>
        index?: { array?: { byteLength?: number } } | null
      }
      material?: unknown
    }
    if (node.isMesh !== true && node.isPoints !== true && node.isLine !== true) return

    const geometry = node.geometry
    if (geometry && !geometries.has(geometry)) {
      geometries.add(geometry)
      for (const attribute of Object.values(geometry.attributes ?? {})) {
        geometryBytes += attribute.array?.byteLength ?? 0
      }
      geometryBytes += geometry.index?.array?.byteLength ?? 0
    }

    if (typeof node.count === 'number') {
      // three allocates the matrix buffer at the mesh's declared capacity, not
      // at how many instances are currently drawn, so `count` is the right
      // multiplier only because r3f sizes these meshes to their capacity.
      if (node.instanceMatrix) instanceBytes += node.count * 64
      if (node.instanceColor) instanceBytes += node.count * 12
    }

    for (const texture of texturesOf(node.material)) {
      if (textures.has(texture)) continue
      textures.add(texture)
      const bytes = textureSize(texture)
      textureBytes += bytes
      const image = texture.image as { width?: number; height?: number } | undefined
      const width = image?.width ?? 0
      const height = image?.height ?? 0
      if (largestTexture === null || bytes > largestTexture[2]) {
        largestTexture = [width, height, bytes]
      }
    }
  })

  return {
    textureBytes,
    textureCount: textures.size,
    largestTexture,
    geometryBytes,
    geometryCount: geometries.size,
    instanceBytes,
    totalBytes: textureBytes + geometryBytes + instanceBytes,
  }
}

function texturesOf(material: unknown): Texture[] {
  const list = Array.isArray(material) ? material : [material]
  const found: Texture[] = []
  for (const entry of list) {
    if (entry === null || typeof entry !== 'object') continue
    for (const value of Object.values(entry as Record<string, unknown>)) {
      if (isTexture(value)) found.push(value)
      // Uniforms hold textures a level deeper, which is where every
      // hand-written shader in this project keeps them.
      if (value !== null && typeof value === 'object' && 'value' in value) {
        const inner = (value as { value: unknown }).value
        if (isTexture(inner)) found.push(inner)
      }
    }
  }
  return found
}

function isTexture(value: unknown): value is Texture {
  return (
    value !== null &&
    typeof value === 'object' &&
    (value as { isTexture?: boolean }).isTexture === true
  )
}

function textureSize(texture: Texture): number {
  const image = texture.image as { width?: number; height?: number } | undefined
  const width = image?.width ?? 0
  const height = image?.height ?? 0
  if (width === 0 || height === 0) return 0
  const channels = CHANNELS_BY_FORMAT.get(texture.format) ?? 4
  const bytesPerChannel = BYTES_BY_TYPE.get(texture.type) ?? 1
  const level0 = width * height * channels * bytesPerChannel
  // A full mip chain adds 1/3 on top of level 0, in the limit.
  return texture.generateMipmaps ? Math.round(level0 * 4 / 3) : level0
}

/** Bytes as MB, to one decimal. For reports, not for arithmetic. */
export function asMegabytes(bytes: number): string {
  return `${(bytes / 1e6).toFixed(1)} MB`
}
