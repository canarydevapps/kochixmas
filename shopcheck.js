import * as THREE from 'three'
import {
  glowFragmentShader, glowVertexShader, lightFragmentShader, lightVertexShader,
} from '/src/world/shops/stallShaders.ts'
import { stallSites } from '/src/world/shops/stallLayout.ts'
import { buildStalls } from '/src/world/shops/stallBuild.ts'
import { buildSignAtlas, createSignMesh, STALL_SIGN_LAYOUT } from '/src/world/shops/signAtlas.ts'

const lines = []
const say = (s) => { lines.push(s); document.getElementById('out').textContent = lines.join('\n') }
const errors = []
const realError = console.error
console.error = (...a) => { errors.push(a.map(String).join(' ')); realError(...a) }
const realWarn = console.warn
console.warn = (...a) => { errors.push('WARN ' + a.map(String).join(' ')); realWarn(...a) }

for (const [name, src] of Object.entries({ lightVertexShader, lightFragmentShader, glowVertexShader, glowFragmentShader })) {
  if (src.includes('tonemapping_pars_fragment')) say('FAIL ' + name + ' includes tonemapping_pars_fragment -- three injects that itself')
  if (src.includes(String.fromCharCode(96))) say('FAIL ' + name + ' contains a backtick')
}

const renderer = new THREE.WebGLRenderer({ antialias: false })
renderer.setSize(480, 320)
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.outputColorSpace = THREE.SRGBColorSpace
document.body.appendChild(renderer.domElement)
const gl = renderer.getContext()
say('GL: ' + gl.getParameter(gl.VERSION))
say('point size range: ' + Array.from(gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)).join('..'))

const market = buildStalls(stallSites(['veli'], 3112), 3112)
say('baked triangles ' + market.triangles + ', emissive points ' + market.lights.count + ', glow quads ' + market.glows.length)

const scene = new THREE.Scene()
// The real night sky colour, so "black" in the readback means a hole and not
// just the clear colour.
scene.background = new THREE.Color('#091733')
const camera = new THREE.PerspectiveCamera(75, 1.5, 0.1, 500)
// Stand at a counter, at eye height, where the player will be: 4.2 m out from
// the stall in the middle of the longest run, looking straight at it.
const sites = stallSites(['veli'], 3112)
const pick = Number(new URLSearchParams(location.search).get('pitch') ?? 2)
const site = sites[pick]
const fx = Math.sin(site.yaw), fz = Math.cos(site.yaw)
camera.position.set(site.position.x + fx * 4.2, 1.7, site.position.z + fz * 4.2)
camera.lookAt(site.position.x, 1.5, site.position.z)
say('standing 4.2 m off pitch ' + pick + ' (' + site.kind + ', ' + site.craft + ') at eye height 1.7 m')

// A stand-in for the terrain, at exactly y = 0 like the real one, in the
// ground shader's night albedo, so the additive pools land on something.
const groundMat = new THREE.MeshStandardMaterial({ color: '#5c6747', roughness: 1 })
const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), groundMat)
ground.rotation.x = -Math.PI / 2
// UNDER THE STALLS, not at the world origin: the market is at x~295, z~1577 in
// survey metres, so a plane centred on 0,0 is 1.6 km away and the additive
// pools glow against bare sky instead of against dust.
ground.position.set(site.position.x, 0, site.position.z)
scene.add(ground)

// Exactly the three materials Stalls.tsx mounts.
const baked = new THREE.Mesh(market.geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.04 }))
scene.add(baked)

const lightGeometry = new THREE.BufferGeometry()
lightGeometry.setAttribute('position', new THREE.BufferAttribute(market.lights.positions, 3))
lightGeometry.setAttribute('aSeed', new THREE.BufferAttribute(market.lights.seeds, 1))
lightGeometry.setAttribute('aSize', new THREE.BufferAttribute(market.lights.sizes, 1))
lightGeometry.setAttribute('aTint', new THREE.BufferAttribute(market.lights.tints, 3))
lightGeometry.setAttribute('aKind', new THREE.BufferAttribute(market.lights.kinds, 1))
const lightMaterial = new THREE.ShaderMaterial({
  vertexShader: lightVertexShader, fragmentShader: lightFragmentShader,
  uniforms: { uTime: { value: 3.2 }, uNight: { value: 1 }, uPixelScale: { value: 320 / Math.tan(75 * Math.PI / 360) } },
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
})
const points = new THREE.Points(lightGeometry, lightMaterial)
points.frustumCulled = false
scene.add(points)

const glowGeometry = new THREE.PlaneGeometry(1, 1)
const tints = new Float32Array(market.glows.length * 3)
const strengths = new Float32Array(market.glows.length)
market.glows.forEach((g, i) => { tints[i*3]=g.tint[0]; tints[i*3+1]=g.tint[1]; tints[i*3+2]=g.tint[2]; strengths[i]=g.strength })
glowGeometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(tints, 3))
glowGeometry.setAttribute('aStrength', new THREE.InstancedBufferAttribute(strengths, 1))
const glowMaterial = new THREE.ShaderMaterial({
  vertexShader: glowVertexShader, fragmentShader: glowFragmentShader,
  uniforms: { uNight: { value: 1 } },
  transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
})
const glows = new THREE.InstancedMesh(glowGeometry, glowMaterial, market.glows.length)
const o = new THREE.Object3D()
market.glows.forEach((g, i) => {
  o.position.set(g.position[0], g.position[1], g.position[2])
  o.rotation.set(g.flat ? -Math.PI/2 : 0, g.yaw, 0, 'YXZ')
  o.scale.set(g.width, g.height, 1)
  o.updateMatrix(); glows.setMatrixAt(i, o.matrix)
})
glows.frustumCulled = false
scene.add(glows)

// The hand-lettered boards, which need a canvas and so cannot be checked in
// Node at all -- this is the only place they get compiled and drawn.
const atlas = buildSignAtlas(market.signRequests, STALL_SIGN_LAYOUT)
const signs = createSignMesh(atlas, market.boards)
signs.update(1, 3.2)
scene.add(signs.mesh)
say('sign atlas ' + STALL_SIGN_LAYOUT.width + 'x' + STALL_SIGN_LAYOUT.height + ' carrying ' + market.signRequests.length + ' painted boards on ' + market.boards.length + ' frontages')

// The people. Numerically checked in Node; this is the only place they are
// actually drawn before the scene mounts them.
try {
const RIG = await import('/src/world/stage/humanRig.ts')
const VW = await import('/src/world/shops/vendorWork.ts')
const LAY = await import('/src/world/shops/stallLayout.ts')
const { createRng } = await import('/src/world/layout.ts')
const parts = RIG.createFigureParts(40, { cylinders: 120, spheres: 80, boxes: 40 })
scene.add(parts.group)
const prng = createRng(3112 * 7919 + 13)
const pal = []
for (let i = 0; i < 64; i++) pal.push(VW.stallPalette(prng))
const TIME = Number(new URLSearchParams(location.search).get('t') ?? 3.2)
const vframe = VW.createVendorFrame()
const vpose = RIG.createPose()
parts.begin()
let drawn = 0
market.vendors.forEach((v) => {
  if (Math.hypot(v.x - camera.position.x, v.z - camera.position.z) > 16) return
  parts.sink.setPlacement(v.x, 0, v.z, v.yaw)
  VW.poseVendor(vpose, sites[v.stall].craft, TIME, v.phase, vframe)
  RIG.writeFigure(parts.sink, vpose, pal[v.palette % pal.length])
  VW.drawVendorProps(parts.sink, vpose, sites[v.stall].craft, vframe)
  drawn++
})
market.customers.forEach((cst) => {
  if (Math.hypot(cst.x - camera.position.x, cst.z - camera.position.z) > 16) return
  const st = LAY.STALL_STATIONS[cst.station]
  parts.sink.setPlacement(cst.x, 0, cst.z, cst.yaw)
  const carries = cst.station === 0
  VW.poseCustomer(vpose, st.role, TIME, cst.phase, 0, carries)
  RIG.writeFigure(parts.sink, vpose, pal[cst.palette % pal.length])
  VW.drawCustomerProps(parts.sink, vpose, st.role, carries, VW.phoneIsOut(st.role, TIME, cst.phase))
  drawn++
})
parts.end()
say('figures drawn within 16 m: ' + drawn + '  (vendor activity this instant: ' + vframe.activity + ')')
} catch (e) { say('FIGURES THREW: ' + (e && e.stack ? e.stack : String(e))) }

scene.add(new THREE.AmbientLight(0xbd8a53, 2.4))
scene.add(new THREE.HemisphereLight(0xbd8a53, 0x8a6a42, 2.1))

renderer.render(scene, camera)
renderer.render(scene, camera)
const info = renderer.info
say('draw calls this frame: ' + info.render.calls + '   triangles: ' + info.render.triangles + '   points: ' + info.render.points)
say('programs compiled: ' + renderer.info.programs.length)
const err = gl.getError()
say('gl.getError(): ' + err + (err === 0 ? ' (NO_ERROR)' : ' <-- PROBLEM'))

// Is anything actually drawn, or is the frame empty? Read the framebuffer back.
const pixels = new Uint8Array(480 * 320 * 4)
gl.readPixels(0, 0, 480, 320, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
let lit = 0, sum = 0, max = 0
for (let i = 0; i < pixels.length; i += 4) {
  const l = 0.2126*pixels[i] + 0.7152*pixels[i+1] + 0.0722*pixels[i+2]
  sum += l; if (l > 12) lit++; if (l > max) max = l
}
const n = pixels.length / 4
say('framebuffer: mean luminance ' + (sum/n/255*100).toFixed(1) + '%, peak ' + (max/255*100).toFixed(1) + '%, non-black pixels ' + (lit/n*100).toFixed(1) + '%')
say(errors.length ? 'CONSOLE ERRORS:\n' + errors.join('\n') : 'no console errors or warnings')
// How much of the frame is readable rather than black, and how warm it is.
let warm = 0, dark = 0
for (let i = 0; i < pixels.length; i += 4) {
  const l = 0.2126*pixels[i] + 0.7152*pixels[i+1] + 0.0722*pixels[i+2]
  if (l < 0.04 * 255) dark++
  if (pixels[i] > pixels[i+2] + 12) warm++
}
say('pixels below the 4% "reads as black" line: ' + (dark/n*100).toFixed(1) + '%')
say('pixels that read WARM (red above blue): ' + (warm/n*100).toFixed(1) + '%')
say((err === 0 && errors.length === 0 && true && dark === 0) ? 'RESULT: shaders OK' : 'RESULT: LOOK AT THIS')
