/**
 * The giant wheel plot, as the world shows it while nothing is built: chalk
 * survey lines on the grass -- the reserved plot's outline, and inside it the
 * base the wheel's legs and boarding platform will stand on. ONE mesh, one
 * draw call, no shadows. No wheel.
 *
 * See `./plot.ts` for where and why.
 */

import { memo, useEffect, useMemo } from 'react'
import { BufferGeometry, DoubleSide, Float32BufferAttribute } from 'three'

import { GIANT_WHEEL_PLOT, fromGiantWheelFrame } from './plot'

/** Width of a painted line, metres. */
const LINE = 0.35
/** Height above the ground, metres. */
const Y = 0.04

/** Flat quads for the four sides of a rectangle `hl` x `hw` in the plot frame. */
function outline(hl: number, hw: number, out: number[]): void {
  const quad = (u0: number, v0: number, u1: number, v1: number) => {
    const a = fromGiantWheelFrame(u0, v0)
    const b = fromGiantWheelFrame(u1, v0)
    const c = fromGiantWheelFrame(u1, v1)
    const d = fromGiantWheelFrame(u0, v1)
    out.push(a[0], Y, a[1], b[0], Y, b[1], c[0], Y, c[1], a[0], Y, a[1], c[0], Y, c[1], d[0], Y, d[1])
  }
  quad(-hl, -hw, hl, -hw + LINE)
  quad(-hl, hw - LINE, hl, hw)
  quad(-hl, -hw + LINE, -hl + LINE, hw - LINE)
  quad(hl - LINE, -hw + LINE, hl, hw - LINE)
}

function GiantWheelPlot() {
  const geometry = useMemo(() => {
    const positions: number[] = []
    outline(GIANT_WHEEL_PLOT.length / 2, GIANT_WHEEL_PLOT.width / 2, positions)
    outline(GIANT_WHEEL_PLOT.baseLength / 2, GIANT_WHEEL_PLOT.baseWidth / 2, positions)
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(positions, 3))
    const normals = new Float32Array(positions.length)
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1
    g.setAttribute('normal', new Float32BufferAttribute(normals, 3))
    g.computeBoundingSphere()
    return g
  }, [])
  useEffect(() => () => geometry.dispose(), [geometry])

  if (GIANT_WHEEL_PLOT.status === 'built') return null
  return (
    <mesh geometry={geometry} renderOrder={1} name="giant-wheel-plot">
      <meshLambertMaterial
        color="#ece6d2"
        side={DoubleSide}
        polygonOffset
        polygonOffsetFactor={-2}
        polygonOffsetUnits={-2}
      />
    </mesh>
  )
}

export default memo(GiantWheelPlot)
