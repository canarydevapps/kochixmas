/**
 * The wooden boundary fence round each land. See `plan.ts` for where it runs
 * and why, and `build.ts` for what every piece looks like.
 *
 * COST: four draw calls in all -- one InstancedMesh of posts and one of boards
 * per land, so each land's fence is frustum-culled on its own -- one shared
 * material, one small canvas texture, and no per-frame work. The only thing
 * that ever changes after mount is the material's faint night lift, and only
 * when `night` does.
 *
 * Mounted in WORLD metres with no transform: every post was placed in the
 * frame the player walks in, which is the frame its collision is in.
 */

import { useEffect, useMemo } from 'react'
import {
  BoxGeometry,
  CanvasTexture,
  Color,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedMesh,
  MeshStandardMaterial,
  SRGBColorSpace,
  StaticDrawUsage,
  type BufferGeometry,
} from 'three'

import { buildFenceInstances, type FenceInstances } from './build'

/**
 * A pale, streaky timber grain, multiplied over the instance colour. Streaks
 * run along u; the post geometry has its UVs turned so that is up the post.
 */
function grainTexture(): CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 32
  const g = canvas.getContext('2d')
  if (!g) return null
  g.fillStyle = '#f2f2f2'
  g.fillRect(0, 0, 256, 32)
  let seed = 7
  const rnd = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  for (let i = 0; i < 46; i += 1) {
    const y0 = rnd() * 32
    const shade = Math.floor(150 + rnd() * 90)
    g.strokeStyle = `rgba(${shade - 20},${shade - 30},${shade - 40},${0.25 + rnd() * 0.35})`
    g.lineWidth = 0.6 + rnd() * 1.6
    g.beginPath()
    for (let x = 0; x <= 256; x += 16) {
      const y = y0 + Math.sin(x * 0.02 + i) * (0.6 + rnd() * 0.8)
      if (x === 0) g.moveTo(x, y)
      else g.lineTo(x, y)
    }
    g.stroke()
  }
  // A few knots.
  for (let i = 0; i < 4; i += 1) {
    g.fillStyle = 'rgba(110,85,60,0.45)'
    g.beginPath()
    g.ellipse(20 + rnd() * 216, 4 + rnd() * 24, 3 + rnd() * 3, 1.5 + rnd(), 0, 0, Math.PI * 2)
    g.fill()
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

/** Darker towards the foot: damp, splashed earth. `yOf` maps a vertex to 0..1 up the piece. */
function weather(geometry: BufferGeometry, yOf: (y: number) => number, low: number): void {
  const pos = geometry.getAttribute('position')
  const colors: number[] = []
  for (let i = 0; i < pos.count; i += 1) {
    const t = Math.min(1, Math.max(0, yOf(pos.getY(i))))
    const k = low + (1 - low) * Math.min(1, t * 4)
    colors.push(k, k, k)
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
}

/** Unit post, base at the origin, grain running up it. */
function postGeometry(): BoxGeometry {
  const geometry = new BoxGeometry(1, 1, 1)
  geometry.translate(0, 0.5, 0)
  const uv = geometry.getAttribute('uv')
  for (let i = 0; i < uv.count; i += 1) {
    const u = uv.getX(i)
    uv.setXY(i, uv.getY(i), u)
  }
  weather(geometry, (y) => y, 0.6)
  return geometry
}

/** Unit plank along x, centred, its middle sagging a fifth of its depth. */
function boardGeometry(): BoxGeometry {
  const geometry = new BoxGeometry(1, 1, 1, 2, 1, 1)
  const pos = geometry.getAttribute('position')
  for (let i = 0; i < pos.count; i += 1) {
    if (Math.abs(pos.getX(i)) < 1e-4) pos.setY(i, pos.getY(i) - 0.2)
  }
  geometry.computeVertexNormals()
  weather(geometry, (y) => y + 0.5, 0.86)
  return geometry
}

function instanced(geometry: BufferGeometry, material: MeshStandardMaterial, data: FenceInstances): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, data.count)
  mesh.instanceMatrix = new InstancedBufferAttribute(data.matrices, 16)
  mesh.instanceMatrix.setUsage(StaticDrawUsage)
  mesh.instanceColor = new InstancedBufferAttribute(data.colors, 3)
  mesh.instanceColor.setUsage(StaticDrawUsage)
  mesh.computeBoundingSphere()
  mesh.computeBoundingBox()
  mesh.matrixAutoUpdate = false
  mesh.updateMatrix()
  return mesh
}

export type BoundaryFenceProps = {
  /** 0 by day, 1 at full night. */
  night?: number
}

export default function BoundaryFence({ night = 0 }: BoundaryFenceProps) {
  const built = useMemo(() => {
    const material = new MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      roughness: 0.92,
      metalness: 0,
      map: grainTexture(),
      emissive: new Color('#3a2a1a'),
      emissiveIntensity: 0,
    })
    const post = postGeometry()
    const board = boardGeometry()
    const meshes: InstancedMesh[] = []
    for (const land of buildFenceInstances()) {
      const posts = instanced(post, material, land.posts)
      posts.name = `fence-posts-${land.id}`
      const boards = instanced(board, material, land.boards)
      boards.name = `fence-boards-${land.id}`
      meshes.push(posts, boards)
    }
    return { material, post, board, meshes }
  }, [])

  // At night the existing lamps light the fence only where they reach, and
  // timber reads as a black line everywhere else. A faint warm lift keeps the
  // fence legible as a fence without adding a light.
  useEffect(() => {
    built.material.emissiveIntensity = 0.55 * Math.min(1, Math.max(0, night))
  }, [built, night])

  useEffect(
    () => () => {
      built.material.map?.dispose()
      built.material.dispose()
      built.post.dispose()
      built.board.dispose()
      for (const mesh of built.meshes) mesh.dispose()
    },
    [built],
  )

  return (
    <group name="boundary-fence">
      {built.meshes.map((mesh) => (
        <primitive key={mesh.name} object={mesh} />
      ))}
    </group>
  )
}
