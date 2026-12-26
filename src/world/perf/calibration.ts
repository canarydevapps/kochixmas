/**
 * A fixed, portable GPU workload, so a measurement taken on a busy machine
 * still means something.
 *
 * THE PROBLEM THIS SOLVES. This project is built by many agents at once on one
 * desktop. A GPU timing taken while four of them are running Vite builds and a
 * fifth is driving a second WebGL tab is inflated -- the bloom work on this
 * repo was measured at 2.59 ms against a 1.04 ms calibration baseline, which
 * is to say the box was running four to five times slow at the time. An
 * absolute millisecond figure from such a run is worthless. A RATIO to a known
 * workload measured in the same seconds is not: it survives the contention,
 * and it also survives being compared to a different GPU later.
 *
 * SO: before and after every real measurement we render a known amount of
 * fragment work and time it the same way. Report
 *
 *     cost_in_baselines = measured_ms / baseline_ms
 *
 * and anyone with the baseline on their own hardware can turn it back into
 * milliseconds for that hardware. The absolute ms is still reported, clearly
 * labelled as this machine, this minute.
 *
 * WHAT THE WORKLOAD IS. A fixed 512x512 off-screen target, filled
 * `CALIBRATION_PASSES` times by a shader that does a fixed number of `sin`
 * calls per fragment. Deliberately ALU-bound rather than bandwidth-bound:
 * bandwidth is what we are usually measuring (bloom, full-screen passes), and
 * a yardstick must not be made of the same material as the thing it measures,
 * or contention on the memory bus moves both together and the ratio hides it.
 *
 * IT IS ALSO DELIBERATELY TINY, and it took two goes to get that right. 512x512
 * x 4 passes is ~1.05 Mpx of shading at 16 `sin` calls each. It started at
 * 24 passes x 48 iterations, which on a contended Intel UHD 630 -- four tabs
 * of this world open at once -- cost so much per frame that the browser
 * throttled the page's timers and the tab became unresponsive. A calibration
 * workload must be small enough to be invisible: it is a ruler, and a ruler
 * that bends the thing it measures is not one.
 *
 * The size is also why `warm()` does not call `gl.finish()` any more. `finish()`
 * blocks the MAIN THREAD until the GPU queue drains, and with a heavy workload
 * queued that is a visible freeze. Two ordinary frames achieve the same
 * warm-up without stopping the page.
 */

import {
  BufferAttribute,
  BufferGeometry,
  GLSL3,
  Mesh,
  NoToneMapping,
  OrthographicCamera,
  RawShaderMaterial,
  Scene,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three'

/** Edge of the calibration target, px. Fixed on purpose -- see the header. */
export const CALIBRATION_SIZE = 512
/** How many times the target is filled per calibration run. */
export const CALIBRATION_PASSES = 4
/** `sin` calls per fragment. */
export const CALIBRATION_ITERATIONS = 16

/** Total fragments shaded by one calibration run. */
export const CALIBRATION_FRAGMENTS =
  CALIBRATION_SIZE * CALIBRATION_SIZE * CALIBRATION_PASSES

/*
 * NO `#version 300 es` IN THIS SOURCE, and this cost a silent wrong answer, so
 * it is worth the paragraph. three prepends `#define SHADER_TYPE ...` and
 * `#define SHADER_NAME ...` to EVERY shader, a `RawShaderMaterial` included.
 * GLSL requires `#version` to be the first non-comment line, so writing it in
 * the source puts it on line 3 and the compile fails with
 *
 *     ERROR: 0:3: 'version' : #version directive must occur before anything
 *     else, except for comments and white space
 *
 * three reports that to the console and carries on, so the draw silently does
 * nothing -- and a calibration workload that draws nothing reports a very fast
 * machine and makes every ratio built on it far too large. It read as 32
 * Gfragments/s on an Intel UHD 630, which is where the harness's self-test
 * caught it. `glslVersion: GLSL3` is the supported way: three emits the
 * version string itself, ahead of its own defines.
 */
const VERTEX = `
in vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }
`

/*
 * The loop bound is a compile-time constant and the accumulator feeds the
 * output, so no driver can fold this away -- which a loop over a uniform
 * bound, or a result that is never read, absolutely would be. A calibration
 * workload that got optimised out would report a suspiciously fast machine and
 * make every ratio built on it too large.
 */
const FRAGMENT = `
precision highp float;
uniform float uSeed;
out vec4 fragColor;
void main() {
  float acc = uSeed;
  for (int i = 0; i < ${CALIBRATION_ITERATIONS}; i++) {
    acc += sin(acc + gl_FragCoord.x * 0.01 + float(i));
  }
  fragColor = vec4(fract(acc), 0.0, 0.0, 1.0);
}
`

/**
 * Owns the calibration scene. Build once per renderer and keep it: creating
 * and compiling it inside a measurement would put a shader compile inside the
 * number you are trying to read.
 */
export class Calibration {
  private readonly renderer: WebGLRenderer
  private readonly target: WebGLRenderTarget
  private readonly scene = new Scene()
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly material: RawShaderMaterial
  private readonly mesh: Mesh
  private seed = 0

  constructor(renderer: WebGLRenderer) {
    this.renderer = renderer
    this.target = new WebGLRenderTarget(CALIBRATION_SIZE, CALIBRATION_SIZE, {
      depthBuffer: false,
      stencilBuffer: false,
    })

    const geometry = new BufferGeometry()
    geometry.setAttribute(
      'position',
      // Three numbers a corner: three's bounding sphere reads z, and NaN without it.
      new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
    )
    this.material = new RawShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { uSeed: { value: 0 } },
      depthTest: false,
      depthWrite: false,
      glslVersion: GLSL3,
    })
    this.mesh = new Mesh(geometry, this.material)
    this.mesh.frustumCulled = false
    this.scene.add(this.mesh)
  }

  /**
   * Issue one calibration run's worth of draws. Call between a
   * `GpuTimer.begin()` and `end()`; this does NOT time itself, because the
   * point is to be timed by the same clock as the real measurement.
   *
   * The renderer's state cache and render target are restored, so this is safe
   * to run in the middle of a frame.
   */
  issue(): void {
    const previousTarget = this.renderer.getRenderTarget()
    const previousTone = this.renderer.toneMapping
    this.renderer.toneMapping = NoToneMapping
    this.renderer.setRenderTarget(this.target)
    for (let i = 0; i < CALIBRATION_PASSES; i++) {
      // A fresh seed each pass so the driver cannot cache the result of the
      // previous one, and an accumulator the next pass depends on.
      this.seed = (this.seed + 0.618) % 1
      this.material.uniforms.uSeed.value = this.seed
      this.renderer.render(this.scene, this.camera)
    }
    this.renderer.setRenderTarget(previousTarget)
    this.renderer.toneMapping = previousTone
  }

  /**
   * Compile the shader and warm the target. Run once, well before measuring:
   * the first `issue()` on a cold pipeline includes a shader compile that can
   * be tens of milliseconds and is not fragment work at all.
   */
  warm(): void {
    // Twice, rather than once plus a `finish()`: see the note in the header.
    // The first `issue()` compiles the program, the second proves it is warm.
    this.issue()
    this.issue()
  }

  dispose(): void {
    this.target.dispose()
    this.material.dispose()
    this.mesh.geometry.dispose()
  }
}
