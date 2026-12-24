/**
 * The lighthouse plot, as the world shows it while nothing is built: a chalk
 * survey ring on the grass round the reserved ground. ONE mesh, one draw call,
 * no shadows, no lights -- the owner asked for the plot to be fixed, not for a
 * lighthouse. When the tower is built it replaces this.
 *
 * See `./plot.ts` for where and why.
 */

import { memo } from 'react'
import { DoubleSide } from 'three'

import { LIGHTHOUSE_PLOT } from './plot'

/** Width of the painted line, metres. */
const LINE = 0.3

function LighthousePlot() {
  if (LIGHTHOUSE_PLOT.status === 'built') return null
  return (
    <mesh
      position={[LIGHTHOUSE_PLOT.x, 0.04, LIGHTHOUSE_PLOT.z]}
      rotation={[-Math.PI / 2, 0, 0]}
      renderOrder={1}
      name="lighthouse-plot"
    >
      <ringGeometry args={[LIGHTHOUSE_PLOT.radius - LINE, LIGHTHOUSE_PLOT.radius, 64]} />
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

export default memo(LighthousePlot)
