/**
 * Concrete tetrapod breakwater along the promenade's sea wall.
 *
 * ONE InstancedMesh, one draw call, built once. No shadows cast, no useFrame.
 * Mount with no transform: placement is in world metres. Below the railing
 * and the wall top, so it adds no walkable surface.
 */

import { useEffect, useMemo } from 'react'
import { Color, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3 } from 'three'
import { buildTetrapodGeometry, planTetrapods } from './breakwaterPlan'

const CONCRETE = new Color('#8f8d88')

export default function Breakwater() {
  const mesh = useMemo(() => {
    const blocks = planTetrapods()
    const geometry = buildTetrapodGeometry()
    const material = new MeshStandardMaterial({ color: '#ffffff', roughness: 0.96, metalness: 0 })
    // Wet, darker concrete near and below the waterline. Cheap: one varying.
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vBwY;')
        .replace(
          '#include <project_vertex>',
          '#include <project_vertex>\n#ifdef USE_INSTANCING\nvBwY = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).y;\n#else\nvBwY = (modelMatrix * vec4(transformed, 1.0)).y;\n#endif',
        )
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vBwY;')
        .replace(
          '#include <color_fragment>',
          '#include <color_fragment>\ndiffuseColor.rgb *= mix(0.5, 1.0, smoothstep(-2.5, -1.4, vBwY));',
        )
    }
    const instanced = new InstancedMesh(geometry, material, blocks.length)
    const m = new Matrix4()
    const p = new Vector3()
    const q = new Quaternion()
    const s = new Vector3()
    const c = new Color()
    blocks.forEach((b, i) => {
      p.set(b.x, b.y, b.z)
      q.set(b.q[0], b.q[1], b.q[2], b.q[3])
      s.setScalar(b.scale)
      m.compose(p, q, s)
      instanced.setMatrixAt(i, m)
      instanced.setColorAt(i, c.copy(CONCRETE).multiplyScalar(b.tone))
    })
    instanced.instanceMatrix.needsUpdate = true
    if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true
    instanced.computeBoundingSphere()
    instanced.castShadow = false
    instanced.receiveShadow = true
    instanced.matrixAutoUpdate = false
    instanced.updateMatrix()
    instanced.name = 'breakwater-tetrapods'
    return instanced
  }, [])

  useEffect(
    () => () => {
      mesh.geometry.dispose()
      ;(mesh.material as MeshStandardMaterial).dispose()
      mesh.dispose()
    },
    [mesh],
  )

  return <primitive object={mesh} />
}
