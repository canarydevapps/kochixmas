/**
 * Compiles shader programs in the background instead of inside a frame.
 *
 * THE PROBLEM, MEASURED. three compiles a material's program the first time
 * the material is drawn, and asks the driver for the result straight away --
 * which blocks until the driver has finished. At night this scene has 16
 * lights, three writes every one of them into every lit fragment shader, and
 * the Direct3D compiler takes 0.8 to 1.5 s for each such program on an Intel
 * UHD laptop. There are 88 programs. So the very first frame of the world
 * froze the page -- not just the canvas: the countdown, the entry panel, every
 * click -- for 22 to 85 seconds on a cold browser cache (six runs, production
 * build, Chrome 159, hardware GL; the spread is how busy the machine was).
 * `getProgramInfoLog` alone accounted for 21.7-85.4 s of it. That was most of
 * "it lags when it opens".
 *
 * MEASURED AFTER, same build, same minute, `?nofix=warmup` against the
 * default, on a machine pinned at 100% CPU by other work: first frame of the
 * world at 104 s with one 84 s freeze, against 33 s with no task longer than
 * the 14 s it takes to build the scene's geometry. On a quiet machine the
 * same change took the first frame from 23-52 s to 13 s.
 *
 * THE FIX. `KHR_parallel_shader_compile` lets a page hand the driver all of
 * its programs at once and poll for completion without blocking. The driver
 * compiles them on its own threads, several at a time, and the main thread
 * stays free. `WebGLRenderer.compile()` starts every program a scene needs
 * without waiting for any of them; this class calls it, then keeps the scene
 * out of the frame until `program.isReady()` says the work is done.
 *
 * TWO CASES, handled differently on purpose:
 *
 *   The first batch   Nothing is drawn at all until every program the scene
 *                     needs has finished. A world assembling itself object by
 *                     object over several seconds looks broken; one reveal
 *                     does not. `prepare()` returns false for this.
 *
 *   Later arrivals    A body, a firework, a lantern mounted after the world is
 *                     up. Only the NEW objects are held back, for only as long
 *                     as their own programs take; everything already on screen
 *                     keeps drawing at full rate. They are held back with
 *                     `layers.mask = 0`, not `visible = false`, because
 *                     `visible` also hides an object's children -- and a light
 *                     hidden that way changes the scene's light COUNT, which
 *                     three keys every lit program on. That would recompile
 *                     the whole world to avoid compiling one object.
 *
 * WHAT IT DOES NOT CATCH. A material whose compile-time parameters change
 * after it has been seen (`needsUpdate`, a different number of lights, the
 * shadow pass's own depth materials) still compiles the old way, inside a
 * frame. Those are small or rare; the 88 above were neither.
 *
 * WITHOUT THE EXTENSION `isReady()` is true immediately, so `prepare()` lets
 * everything through on the first call and the behaviour is exactly what it
 * was before this file existed.
 */

import { PCFShadowMap, PCFSoftShadowMap } from 'three'
import type { Material, Object3D, Scene, WebGLRenderer } from 'three'
import { fixDisabled } from '../perf/switches'

type Drawable = Object3D & { material?: Material | Material[] }

type Held = { object: Object3D; mask: number }

/** The parts of three's `WebGLProgram` this uses that its typings leave out. */
type ProgramInternals = {
  isReady?: () => boolean
  getUniforms?: () => unknown
  getAttributes?: () => unknown
}

/**
 * How long to wait on the driver before giving up and compiling the old way.
 * Long, because the point is to cover a slow machine's cold cache -- the
 * blocking path this replaces took over a minute at its worst. It exists for
 * the cases where no answer is ever coming: a lost context returns null to
 * every query, and a page must not sit on an empty canvas forever because of
 * it.
 */
const GIVE_UP_AFTER_MS = 60_000

/**
 * Above this many new objects in one frame, compile the whole scene in one
 * call rather than once per object. `compile()` walks the scene for its lights
 * every time it is called, so per-object calls are quadratic in a burst.
 */
const WHOLE_SCENE_ABOVE = 12

/**
 * A User Timing mark, so the wait shows up by name in DevTools' Performance
 * panel and can be read back with `performance.getEntriesByName`.
 */
function mark(name: string): void {
  if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
    performance.mark(name)
  }
}

function isDrawable(object: Object3D): object is Drawable {
  const o = object as Object3D & {
    isMesh?: boolean
    isPoints?: boolean
    isLine?: boolean
    isSprite?: boolean
  }
  return o.isMesh === true || o.isPoints === true || o.isLine === true || o.isSprite === true
}

export class ShaderWarmup {
  private readonly renderer: WebGLRenderer
  private readonly label: string | undefined
  /** Each drawable we have started compiling, and the material it had then. */
  private readonly seen = new WeakMap<Object3D, Material | Material[]>()
  /** Drawables whose programs may still be compiling. */
  private pending: Object3D[] = []
  /** What `prepare` took out of the frame, for `release` to put back. */
  private readonly held: Held[] = []
  private readonly fresh: Object3D[] = []
  private readonly introspected = new WeakSet<object>()
  private readonly off = fixDisabled('warmup')
  private firstBatchDone = false
  private waitingSince = 0

  /**
   * `label`, when given, names two User Timing marks for the first batch:
   * `<label>:shaders-start` and `<label>:shaders-ready`. Only the world
   * passes one, so a second canvas using this class cannot bury its marks.
   */
  constructor(renderer: WebGLRenderer, label?: string) {
    this.renderer = renderer
    this.label = label
  }

  /** True once the first batch has been drawn-ready at least once. */
  get ready(): boolean {
    return this.firstBatchDone
  }

  /**
   * Call before drawing `scene`.
   *
   * `compile(root)` must start the programs for `root` under exactly the
   * renderer state the draw will use -- render target, tone mapping -- because
   * three keys programs on both. See `NightBloom.compile`.
   *
   * Returns false while the first batch is still compiling: draw nothing this
   * frame. When it returns true, draw, then call `release()`.
   */
  prepare(scene: Scene, compile: (root: Object3D) => void, now = performance.now()): boolean {
    // `/?nofix=warmup`: compile inside the frame, as it was, for an A/B.
    if (this.off) return true

    const { seen, fresh } = this
    fresh.length = 0
    scene.traverse((object) => {
      if (!isDrawable(object)) return
      const material = object.material
      if (material === undefined || material === null) return
      if (seen.get(object) === material) return
      seen.set(object, material)
      fresh.push(object)
    })

    if (fresh.length > 0) {
      /*
       * react-three-fiber asks for PCFSoftShadowMap, which three has retired:
       * its shadow pass rewrites the setting to PCFShadowMap the first time it
       * runs. Programs are keyed on that setting, and compiling ahead of the
       * first frame means compiling ahead of the first shadow pass -- so
       * without making the same rewrite here, every lit program was built
       * once for a filter the scene never uses and then again, inside the
       * first frame, for the one it does. Measured: 76 programs compiled in
       * the background and thrown away, with the full freeze still paid.
       * This is three's own substitution, made one step earlier.
       */
      const shadowMap = this.renderer.shadowMap
      if (shadowMap.type === PCFSoftShadowMap) shadowMap.type = PCFShadowMap

      if (!this.firstBatchDone || fresh.length > WHOLE_SCENE_ABOVE) compile(scene)
      else for (const object of fresh) compile(object)
      if (this.pending.length === 0) {
        this.waitingSince = now
        if (!this.firstBatchDone && this.label) mark(`${this.label}:shaders-start`)
      }
      for (const object of fresh) this.pending.push(object)
      fresh.length = 0
    }

    if (this.pending.length > 0 && (this.allProgramsReady() || now - this.waitingSince > GIVE_UP_AFTER_MS)) {
      this.pending.length = 0
      if (!this.firstBatchDone) {
        this.firstBatchDone = true
        if (this.label) mark(`${this.label}:shaders-ready`)
      }
    }

    if (!this.firstBatchDone) return false

    for (const object of this.pending) {
      const mask = object.layers.mask
      if (mask === 0) continue
      this.held.push({ object, mask })
      object.layers.mask = 0
    }
    return true
  }

  /** Put back whatever `prepare` held out of the frame. Call after drawing. */
  release(): void {
    for (const { object, mask } of this.held) object.layers.mask = mask
    this.held.length = 0
  }

  private allProgramsReady(): boolean {
    const programs = this.renderer.info.programs
    if (programs === null) return true
    for (const program of programs) {
      // `isReady` is what `compileAsync` itself polls; it is not in the typings.
      const ready = (program as unknown as ProgramInternals).isReady
      if (typeof ready === 'function' && !ready.call(program)) return false
    }
    this.introspect()
    return true
  }

  /**
   * Read each finished program's uniforms and attributes NOW, while the
   * driver has nothing else to do, rather than inside the first frame.
   *
   * three reads them lazily, the first time a program is drawn with, and the
   * read is a synchronous round trip to the GPU process: it cannot be answered
   * until that process has worked through everything queued ahead of it. In
   * the first frame that queue holds every vertex buffer and texture upload in
   * the world, so each read stalled the page behind megabytes of uploads that
   * had nothing to do with it -- 1.9 s in all, measured, with one 2.5 KB
   * shader apparently taking 1.2 s to "compile". Here the queue is empty and
   * the same reads are a few milliseconds together; the first frame then
   * queues its uploads without ever having to wait for them.
   */
  private introspect(): void {
    const programs = this.renderer.info.programs
    if (programs === null) return
    for (const program of programs) {
      if (this.introspected.has(program)) continue
      this.introspected.add(program)
      const internals = program as unknown as ProgramInternals
      internals.getUniforms?.call(program)
      internals.getAttributes?.call(program)
    }
  }
}
