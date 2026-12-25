/**
 * The Columbus ride plot, as the world shows it while nothing is built: survey
 * paint on the ground -- the reserved plot, the fence line, the swing arc's
 * clearance (tinted) with its swing axis, the boat's resting outline, the
 * A-frame footings and the loading apron (tinted). TWO meshes, two draw
 * calls, no shadows, no collision. No ride.
 *
 * See `./plot.ts` for where and why, and `./plotGeometry.ts` for the marks.
 */

import { memo, useEffect, useMemo } from 'react'
import { BufferGeometry, DoubleSide, Float32BufferAttribute } from 'three'

import { COLUMBUS_PLOT } from './plot'
import { buildColumbusPlotLayers, type PlotLayer } from './plotGeometry'

function toGeometry(layer: PlotLayer): BufferGeometry {
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(layer.positions, 3))
  g.setAttribute('color', new Float32BufferAttribute(layer.colors, 3))
  const normals = new Float32Array(layer.positions.length)
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1
  g.setAttribute('normal', new Float32BufferAttribute(normals, 3))
  g.computeBoundingSphere()
  return g
}

function ColumbusPlot() {
  const { lines, tint } = useMemo(() => {
    const layers = buildColumbusPlotLayers()
    return { lines: toGeometry(layers.lines), tint: toGeometry(layers.tint) }
  }, [])
  useEffect(
    () => () => {
      lines.dispose()
      tint.dispose()
    },
    [lines, tint],
  )

  if (COLUMBUS_PLOT.status === 'built') return null
  return (
    <group name="columbus-plot">
      <mesh geometry={tint} renderOrder={1}>
        <meshLambertMaterial
          vertexColors
          transparent
          opacity={0.32}
          depthWrite={false}
          side={DoubleSide}
          polygonOffset
          polygonOffsetFactor={-2}
          polygonOffsetUnits={-2}
        />
      </mesh>
      <mesh geometry={lines} renderOrder={2}>
        <meshLambertMaterial
          vertexColors
          side={DoubleSide}
          polygonOffset
          polygonOffsetFactor={-3}
          polygonOffsetUnits={-3}
        />
      </mesh>
    </group>
  )
}

export default memo(ColumbusPlot)
