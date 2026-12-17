/**
 * Scratch harness for the rain tree. Mounts the tree and nothing else, so its
 * shaders can be compiled and looked at in a browser without waiting on the
 * whole festival. Delete when done — it is not part of the app.
 *
 *   /treecheck.html?view=under    standing two metres under the canopy
 *   /treecheck.html?view=trunk    at the foot of the bole
 *   /treecheck.html?view=air      the signed-off aerial framing
 *   &hour=23  &theme=0..4
 */
import { Canvas, useThree } from '@react-three/fiber'
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import RainTree from './world/RainTree'
import { computeDaylightForHour } from './world/daylight'

const params = new URLSearchParams(location.search)
const hour = Number(params.get('hour') ?? 23)
const view = params.get('view') ?? 'under'

const VIEWS: Record<string, { pos: [number, number, number]; look: [number, number, number] }> = {
  under: { pos: [6, 1.7, 9], look: [0, 16, 0] },
  trunk: { pos: [7.5, 1.6, 0], look: [0, 5, 0] },
  rim: { pos: [34, 1.7, 8], look: [0, 14, 0] },
  air: { pos: [30, 26, 108], look: [0, 14, 0] },
}

function Probe() {
  const { gl, scene, camera } = useThree()
  useEffect(() => {
    const hud = document.getElementById('hud')!
    let frames = 0
    let last = performance.now()
    let fps = 0
    const tick = () => {
      frames++
      const now = performance.now()
      if (now - last > 500) {
        fps = (frames * 1000) / (now - last)
        frames = 0
        last = now
      }
      const i = gl.info
      hud.textContent =
        `view ${view}  hour ${hour}\n` +
        `draw calls ${i.render.calls}\n` +
        `triangles  ${i.render.triangles}\n` +
        `points     ${i.render.points}\n` +
        `lines      ${i.render.lines}\n` +
        `programs   ${i.programs?.length ?? 0}\n` +
        `geometries ${i.memory.geometries}  textures ${i.memory.textures}\n` +
        `fps        ${fps.toFixed(0)}`
      // Hand the numbers to the page so a script can read them without OCR.
      ;(window as unknown as Record<string, unknown>).__treecheck = {
        calls: i.render.calls,
        triangles: i.render.triangles,
        points: i.render.points,
        lines: i.render.lines,
        programs: i.programs?.length ?? 0,
        geometries: i.memory.geometries,
        textures: i.memory.textures,
        fps,
        // NOT gl.getContext().getError() per frame: that forces a synchronous
        // flush of the GPU pipeline and brings the whole page to a halt.
        sceneChildren: scene.children.length,
        cameraY: (camera as { position: { y: number } }).position.y,
      }
      requestAnimationFrame(tick)
    }
    const id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [gl, scene, camera])
  return null
}

function Rig() {
  const { camera } = useThree()
  useEffect(() => {
    const v = VIEWS[view] ?? VIEWS.under
    camera.position.set(...v.pos)
    camera.lookAt(...v.look)
  }, [camera])
  return null
}

function App() {
  const [d] = useState(() => computeDaylightForHour(hour))
  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      camera={{ fov: 50, near: 0.1, far: 700 }}
      // Only so the frame can be read back out of the canvas from the console;
      // never do this in the app.
      gl={{ preserveDrawingBuffer: true }}
    >
      <color attach="background" args={[d.skyColor]} />
      <ambientLight intensity={d.ambientIntensity} color={d.hemiSkyColor} />
      <hemisphereLight
        intensity={d.hemiIntensity}
        color={d.hemiSkyColor}
        groundColor={d.hemiGroundColor}
      />
      <directionalLight
        castShadow
        position={d.lightPosition}
        intensity={d.sunIntensity}
        color={d.sunColor}
      />
      {/* A stand-in for the ground, so the dapple pool has something to land on. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[120, 48]} />
        <meshStandardMaterial color="#5d6b45" roughness={1} />
      </mesh>
      <RainTree night={d.nightFactor} />
      <Rig />
      <Probe />
    </Canvas>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
