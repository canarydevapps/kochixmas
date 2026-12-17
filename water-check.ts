/**
 * Scratch harness: compiles the water shader for real and reports what WebGL
 * says. ONE material, ONE context, no world. Delete when done.
 */
import {
  ACESFilmicToneMapping,
  Mesh,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from 'three'
import { buildWaterGeometry, createWaterMaterial } from './src/world/marine/water/waterSurface'

const out = document.getElementById('out') as HTMLDivElement
const lines: string[] = []
const log = (s: string) => {
  lines.push(s)
  out.textContent = lines.join('\n')
}

const errors: string[] = []
const realError = console.error.bind(console)
console.error = (...args: unknown[]) => {
  errors.push(args.map(String).join(' '))
  realError(...args)
}
const realWarn = console.warn.bind(console)
console.warn = (...args: unknown[]) => {
  errors.push('WARN ' + args.map(String).join(' '))
  realWarn(...args)
}

window.addEventListener('error', (e) => log('UNCAUGHT: ' + (e.error?.stack ?? e.message)))

try {

const renderer = new WebGLRenderer({ antialias: false })
// r3f's default, and the reason the tone-mapping chunk is injected at all.
renderer.toneMapping = ACESFilmicToneMapping
renderer.setSize(640, 400)
document.body.appendChild(renderer.domElement)

const scene = new Scene()
const camera = new PerspectiveCamera(50, 1.6, 0.1, 700)
camera.position.set(0, 1.7, 14)
camera.lookAt(0, 0, -20)

const built = buildWaterGeometry({
  shape: [[[-60, -60], [60, -60], [60, 60], [-60, 60]]],
  focus: [0, 0],
})
const material = createWaterMaterial({ night: 1, reflectorCapacity: 24 })
scene.add(new Mesh(built.geometry, material))

renderer.render(scene, camera)
renderer.render(scene, camera)

const gl = renderer.getContext()
const program = (material as unknown as { program?: { program: WebGLProgram } }).program
log(`triangles: ${built.geometry.getIndex()!.count / 3}`)
log(`draw calls: ${renderer.info.render.calls}`)
log(`programs: ${renderer.info.programs?.length ?? -1}`)
if (program) {
  log(`link status: ${gl.getProgramParameter(program.program, gl.LINK_STATUS)}`)
  const info = gl.getProgramInfoLog(program.program)
  log(`program log: ${info ? info.trim() : '(empty)'}`)
}
log(`gl error: ${gl.getError()}`)
log(`console.error/warn captured: ${errors.length}`)
for (const e of errors) log('  ' + e.slice(0, 400))
log(errors.length === 0 ? 'RESULT: CLEAN' : 'RESULT: PROBLEMS')
;(window as unknown as { shaderCheck: unknown }).shaderCheck = {
  errors,
  calls: renderer.info.render.calls,
  programs: renderer.info.programs?.length ?? -1,
  linked: program ? gl.getProgramParameter(program.program, gl.LINK_STATUS) : null,
}

} catch (e) {
  log('THREW: ' + ((e as Error).stack ?? String(e)))
}
