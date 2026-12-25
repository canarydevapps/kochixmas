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

import {
  BackSide,
  DoubleSide,
  FrontSide,
  MeshDepthMaterial,
  PCFShadowMap,
  PCFSoftShadowMap,
  WebGLRenderTarget,
  type Camera,
  type Side,
} from 'three'
import type { Material, Object3D, Scene, Texture, WebGLRenderer } from 'three'
import { fixDisabled } from '../perf/switches'
import { reportStage } from '../loading/progress'
import { isStaging, stagedFraction } from '../loading/staging'
import { programCensus } from '../perf/programCensus'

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
 * Milliseconds of texture uploading per frame while the first batch of
 * programs compiles. The main thread has nothing else to do then; the slice
 * only keeps the countdown and the loading line ticking smoothly.
 */
const UPLOAD_SLICE_MS = 24

/**
 * A User Timing mark, so the wait shows up by name in DevTools' Performance
 * panel and can be read back with `performance.getEntriesByName`.
 */
function mark(name: string, detail?: unknown): void {
  if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
    performance.mark(name, detail === undefined ? undefined : { detail })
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

/**
 * The scene's lights as three counts them for a program key: by type, shadow
 * and spot map. Two equal signatures compile to the same lit programs.
 */
/**
 * What, besides the material object itself, picks an object's program
 * variant, folded into one number. Includes the switches a component may set
 * in an effect AFTER the material was first compiled -- MEASURED: the terrain
 * turns its ground materials double-sided in a `useEffect`, and the first
 * frame then compiled the 9 s ground program itself.
 */
function variantSignature(object: Object3D): number {
  const o = object as Drawable & { instanceColor?: unknown }
  const m = o.material
  let sig = o.instanceColor ? 1 : 0
  for (const x of Array.isArray(m) ? m : m ? [m] : []) {
    const f = x as Material & { vertexColors?: boolean; flatShading?: boolean; fog?: boolean }
    sig =
      (sig * 31 +
        x.version * 64 +
        x.side * 16 +
        (f.vertexColors ? 8 : 0) +
        (f.flatShading ? 4 : 0) +
        (x.alphaTest > 0 ? 2 : 0) +
        (x.toneMapped ? 1 : 0) +
        (f.fog ? 128 : 0)) %
      2147483647
  }
  return sig
}

export function lightSignature(scene: Object3D): string {
  const counts = new Map<string, number>()
  scene.traverseVisible((object) => {
    const light = object as Object3D & { isLight?: boolean; castShadow: boolean; map?: unknown }
    if (light.isLight !== true) return
    const key = `${light.type}${light.castShadow ? '+shadow' : ''}${light.map ? '+map' : ''}`
    counts.set(key, (counts.get(key) ?? 0) + 1)
  })
  return [...counts].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, n]) => `${k}:${n}`).join(',')
}

export class ShaderWarmup {
  private readonly renderer: WebGLRenderer
  private readonly label: string | undefined
  /** Each drawable we have started compiling, and the material it had then. */
  private readonly seen = new WeakMap<Object3D, Material | Material[]>()
  private readonly seenSig = new WeakMap<Object3D, number>()
  /** Drawables whose programs may still be compiling. */
  private pending: Object3D[] = []
  /** What `prepare` took out of the frame, for `release` to put back. */
  private readonly held: Held[] = []
  private readonly fresh: Object3D[] = []
  private readonly introspected = new WeakSet<object>()
  private readonly off = fixDisabled('warmup')
  private firstBatchDone = false
  private censusExposed = false
  private waitingSince = 0
  /** Textures of the first batch, uploaded while the driver compiles. */
  private readonly uploads: Texture[] = []
  private readonly queued = new WeakSet<Texture>()
  /** `/?nofix=preupload`: leave every upload to the first frame, as before. */
  private readonly preupload = !fixDisabled('preupload')

  /**
   * `label`, when given, names two User Timing marks for the first batch:
   * `<label>:shaders-start` and `<label>:shaders-ready`. Only the world
   * passes one, so a second canvas using this class cannot bury its marks.
   */
  constructor(renderer: WebGLRenderer, label?: string) {
    this.renderer = renderer
    this.label = label
    /*
     * three's shader error check reads three info logs and the link status of
     * every program the first time it is used: four synchronous round trips
     * to the GPU process each, which wait behind whatever that process is
     * doing. MEASURED, production build, cold: 2.0 s of the opening's main
     * thread (getProgramInfoLog 1.3 s, getShaderInfoLog 0.7 s) for ~105
     * programs that all compiled. The world turns it off; a development
     * build still reports a broken shader, a few seconds after the world is
     * up, from `checkLater` -- see below.
     */
    if (label && !fixDisabled('shadercheck') && renderer.debug) {
      renderer.debug.checkShaderErrors = false
      if (import.meta.env.DEV) this.checkLater()
    }
  }

  /**
   * Development builds only: every few seconds, when the page is idle, ask
   * each program not yet checked whether it linked, and log the driver's
   * messages for any that did not -- what three's own check would have said,
   * off the opening's critical path.
   */
  private checkLater(): void {
    const checked = new WeakSet<object>()
    const gl = this.renderer.getContext()
    const idle = (fn: () => void) =>
      typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 0)
    const sweep = () => {
      if (this.firstBatchDone && !gl.isContextLost()) {
        for (const p of this.renderer.info.programs ?? []) {
          if (checked.has(p)) continue
          const ready = (p as unknown as ProgramInternals).isReady
          if (typeof ready === 'function' && !ready.call(p)) continue
          checked.add(p)
          const internals = p as unknown as { program: WebGLProgram; vertexShader: WebGLShader; fragmentShader: WebGLShader; name: string }
          if (gl.getProgramParameter(internals.program, gl.LINK_STATUS) !== false) continue
          console.error(
            `[ShaderWarmup] shader program "${internals.name}" failed to link.\n` +
              `program: ${gl.getProgramInfoLog(internals.program) ?? ''}\n` +
              `vertex: ${gl.getShaderInfoLog(internals.vertexShader) ?? ''}\n` +
              `fragment: ${gl.getShaderInfoLog(internals.fragmentShader) ?? ''}`,
          )
        }
      }
      setTimeout(() => idle(sweep), 5000)
    }
    setTimeout(() => idle(sweep), 5000)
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

    if (this.label && !this.censusExposed) {
      // `window.__worldProgramReport()`: which materials ask for which program
      // (perf/programCensus.ts). Read-only; costs nothing until called.
      this.censusExposed = true
      const g = globalThis as { __worldProgramReport?: () => unknown }
      g.__worldProgramReport = () => programCensus(this.renderer, scene)
      ;(globalThis as { __worldProgramKeys?: () => string[] }).__worldProgramKeys = () =>
        (this.renderer.info.programs ?? []).map((p) => (p as unknown as { cacheKey: string }).cacheKey)
    }

    const { seen, fresh } = this
    fresh.length = 0
    scene.traverse((object) => {
      if (!isDrawable(object)) return
      const material = object.material
      if (material === undefined || material === null) return
      // Before the first frame, also a program-changing edit made after the
      // object was first compiled: `needsUpdate` on its material, or an
      // instance colour buffer added on first `setColorAt`. Missed, each was a
      // program the first frame compiled synchronously.
      if (this.firstBatchDone) {
        if (seen.get(object) === material) return
      } else {
        const sig = variantSignature(object)
        if (seen.get(object) === material && this.seenSig.get(object) === sig) return
        this.seenSig.set(object, sig)
      }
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

      this.compileFresh(scene, compile)
      if (this.pending.length === 0) {
        this.waitingSince = now
        if (!this.firstBatchDone && this.label) mark(`${this.label}:shaders-start`)
      }
      for (const object of fresh) this.pending.push(object)
      if (!this.firstBatchDone && this.preupload) for (const object of fresh) this.queueTextures(object)
      fresh.length = 0
    }

    if (
      this.pending.length > 0 &&
      // While parts of the world are still mounting (loading/StagedMount.tsx)
      // the first batch is not finished, however ready its programs so far.
      (this.firstBatchDone || !isStaging()) &&
      (this.allProgramsReady() || now - this.waitingSince > GIVE_UP_AFTER_MS) &&
      !this.recompiledForLights(scene, compile, now)
    ) {
      this.pending.length = 0
      if (!this.firstBatchDone) {
        this.firstBatchDone = true
        if (this.label) {
          // `detail.programs`: how many programs the opening waited on.
          this.shadowTarget?.dispose()
          this.shadowTarget = null
          this.readyPrograms = new Set(this.renderer.info.programs ?? [])
          const programs = this.renderer.info.programs?.length ?? 0
          mark(`${this.label}:shaders-ready`, { programs })
          ;(globalThis as { __worldPrograms?: number }).__worldPrograms = programs
          reportStage('shaders', 1)
        }
      }
    }

    if (!this.firstBatchDone) {
      // Keep the count moving while parts are still mounting, too.
      if (isStaging() && this.pending.length > 0) this.allProgramsReady()
      /*
       * Not while parts are still mounting. A texture upload is a call into
       * the GPU process, which is busy compiling, and it waits there: MEASURED,
       * 7.9 s of texSubImage2D stalls inside the staged build, holding up the
       * parts still to mount. Once everything is in, the main thread is idle
       * again and waiting there costs nothing.
       */
      if (!isStaging()) this.uploadSome()
      return false
    }

    for (const object of this.pending) {
      const mask = object.layers.mask
      if (mask === 0) continue
      this.held.push({ object, mask })
      object.layers.mask = 0
    }
    return true
  }

  /*
   * ONE COMPILE CALL PER FRAME, FOR JUST THE NEW OBJECTS. `renderer.compile`
   * walks whatever root it is given for materials, and the target scene for
   * lights. Handing it the whole scene re-derived every program key in the
   * world each time (a second or more on this laptop), which a world mounted
   * part by part (StagedMount) cannot afford once per part; handing it each
   * new object separately walks the scene for lights once per object. So the
   * root is a stand-in whose `traverse` visits exactly this frame's new
   * drawables, once each.
   *
   * Its `traverseVisible` visits nothing, on purpose: when root and scene
   * differ, three ALSO gathers lights from the root, and these objects are
   * already in the scene -- a new body carrying a lamp was counted twice and
   * compiled for a light count the scene never has.
   */
  private readonly batch: Object3D[] = []
  private readonly batchRoot = {
    traverse: (visit: (object: Object3D) => void) => {
      for (const object of this.batch) visit(object)
    },
    traverseVisible: () => {},
  } as unknown as Object3D
  private compiledOnce = false
  /** Light signature the compiles so far were made under; null before any. */
  private compiledLights: string | null = null
  private lightsMoved = false

  private compileFresh(scene: Scene, compile: (root: Object3D) => void): void {
    const lights = lightSignature(scene)
    if (this.compiledLights !== null && lights !== this.compiledLights) this.lightsMoved = true
    this.compiledLights = lights
    if (!this.compiledOnce) {
      this.compiledOnce = true
      compile(scene)
    } else {
      for (const object of this.fresh) this.batch.push(object)
      try {
        compile(this.batchRoot)
      } finally {
        this.batch.length = 0
      }
    }
    if (!this.firstBatchDone) this.compileShadowPrograms(scene, this.fresh)
  }

  /*
   * THE SHADOW PASS'S PROGRAMS. Every shadow caster is also drawn into the
   * shadow map with a depth material three makes inside its shadow pass, so
   * those programs never went through `compile` and the first frame built
   * them synchronously. MEASURED, production build, cold: 7 of the 9 programs
   * the first frame compiled itself were these.
   *
   * three shares a program between any two materials with the same key, so
   * compiling a depth material set up exactly as `WebGLShadowMap`'s
   * `getDepthMaterial` would set it up -- same side, alpha test, map, the
   * caster's own instancing and skinning -- builds the very program the
   * shadow pass will look up. The caster is stood in for by an object that
   * inherits everything from it (`Object.create`) and wears the depth
   * material, so nothing on the real object changes.
   */
  private depthSide = new Map<Side, MeshDepthMaterial>()
  private depthOwn = new WeakMap<Material, MeshDepthMaterial>()
  private shadowTarget: WebGLRenderTarget | null = null

  private compileShadowPrograms(scene: Scene, objects: readonly Object3D[]): void {
    if (!this.renderer.shadowMap?.enabled || typeof this.renderer.setRenderTarget !== 'function') return
    let camera: Camera | null = null
    scene.traverseVisible((o) => {
      const light = o as Object3D & { isLight?: boolean; castShadow: boolean; isPointLight?: boolean; shadow?: { camera: Camera } }
      if (camera === null && light.isLight && light.castShadow && !light.isPointLight && light.shadow) camera = light.shadow.camera
    })
    if (camera === null) return
    for (const object of objects) {
      const caster = object as Drawable & { isMesh?: boolean; isLine?: boolean; isPoints?: boolean; customDepthMaterial?: Material }
      if (!caster.castShadow || !(caster.isMesh || caster.isLine || caster.isPoints)) continue
      const materials = Array.isArray(caster.material) ? caster.material : caster.material ? [caster.material] : []
      for (const m of materials) {
        if (!m.visible) continue
        const depth = caster.customDepthMaterial ?? this.depthFor(m)
        const stand = Object.create(caster) as Drawable
        stand.material = depth
        this.batch.push(stand)
      }
    }
    if (this.batch.length === 0) return
    const previous = this.renderer.getRenderTarget()
    this.shadowTarget ??= new WebGLRenderTarget(1, 1)
    // The shadow pass draws with no scene (three's empty one), so no fog --
    // and a program is keyed on whether the scene HAS fog, even for a material
    // that ignores it. MEASURED: with the fog left on, all seven depth
    // programs came out one bit different and the first frame built its own.
    const fog = scene.fog
    scene.fog = null
    try {
      // Any render target: the shadow map is one, and three keys a program on
      // "drawing to a target" (linear output, no tone mapping), not on which.
      this.renderer.setRenderTarget(this.shadowTarget)
      this.renderer.compile(this.batchRoot, camera, scene)
    } finally {
      scene.fog = fog
      this.batch.length = 0
      this.renderer.setRenderTarget(previous)
    }
  }

  /** The depth material three's shadow pass would draw `m` with (non-VSM). */
  private depthFor(m: Material): MeshDepthMaterial {
    const src = m as Material & {
      map?: Texture | null; alphaMap?: Texture | null; displacementMap?: Texture | null; displacementScale?: number
      clipShadows?: boolean; clippingPlanes?: unknown[] | null; alphaToCoverage?: boolean
    }
    const side: Side = m.shadowSide ?? ({ [FrontSide]: BackSide, [BackSide]: FrontSide, [DoubleSide]: DoubleSide } as Record<number, Side>)[m.side]
    const own =
      (this.renderer.localClippingEnabled && src.clipShadows === true && Array.isArray(src.clippingPlanes) && src.clippingPlanes.length !== 0) ||
      (!!src.displacementMap && src.displacementScale !== 0) ||
      (!!src.alphaMap && m.alphaTest > 0) ||
      (!!src.map && m.alphaTest > 0) ||
      src.alphaToCoverage === true
    let depth = own ? this.depthOwn.get(m) : this.depthSide.get(side)
    if (depth === undefined) {
      depth = new MeshDepthMaterial()
      if (own) this.depthOwn.set(m, depth)
      else this.depthSide.set(side, depth)
    }
    const d = depth
    depth.side = side
    depth.alphaTest = src.alphaToCoverage === true ? 0.5 : m.alphaTest
    d.alphaMap = src.alphaMap ?? null
    d.map = src.map ?? null
    d.displacementMap = src.displacementMap ?? null
    d.displacementScale = src.displacementScale ?? 1
    depth.clipShadows = m.clipShadows
    depth.clippingPlanes = m.clippingPlanes
    depth.clipIntersection = m.clipIntersection
    return depth
  }

  /**
   * Before the first frame: if a light arrived after some programs were
   * compiled (a part mounted late carried one -- see StagedMount), those
   * programs are for a light count the scene no longer has. Compile the whole
   * scene once more under the real count and wait for that instead of letting
   * the first frame do it synchronously. Returns true while doing so.
   */
  private recompiledForLights(scene: Scene, compile: (root: Object3D) => void, now: number): boolean {
    if (this.firstBatchDone || this.compiledLights === null) return false
    const lights = lightSignature(scene)
    if (!this.lightsMoved && lights === this.compiledLights) return false
    this.lightsMoved = false
    this.compiledLights = lights
    compile(scene)
    this.waitingSince = now
    return true
  }

  /** Put back whatever `prepare` held out of the frame. Call after drawing. */
  release(): void {
    for (const { object, mask } of this.held) object.layers.mask = mask
    this.held.length = 0
    if (this.label && this.firstBatchDone && this.readyPrograms !== null) {
      /*
       * `<label>:late-programs`: programs the first drawn frame had to build
       * itself, synchronously -- each one a stall the warmup missed. Zero is
       * the target; the names say where to look when it is not.
       */
      const ready = this.readyPrograms
      this.readyPrograms = null
      const late = (this.renderer.info.programs ?? []).filter((p) => !ready.has(p))
      // The programs themselves, for the console: `__worldLatePrograms[0].cacheKey`.
      ;(globalThis as { __worldLatePrograms?: unknown[] }).__worldLatePrograms = late
      mark(`${this.label}:late-programs`, {
        count: late.length,
        names: late
          .map((p) => {
            const { name, cacheKey } = p as unknown as { name: string; cacheKey: string }
            // A ShaderMaterial's program has no name; its key starts with its source.
            return name || cacheKey.replace(/\s+/g, ' ').slice(0, 90)
          })
          .slice(0, 40),
      })
    }
  }

  /** Programs that existed when the first batch was declared ready; see `release`. */
  private readyPrograms: Set<unknown> | null = null

  /*
   * TEXTURE UPLOADS, MOVED OFF THE FIRST FRAME. three uploads a texture the
   * first time something drawn uses it, so every texture in the world went up
   * inside the first frame: MEASURED, production build, cold load, Intel UHD
   * laptop -- 3.3 s of `texSubImage2D` in one 4.2 s long task, AFTER the
   * shaders were ready, with the canvas still empty. The main thread sits idle
   * for the whole shader wait, so the uploads are done there instead, a few
   * per frame, through `renderer.initTexture` -- three's own upload, with the
   * same parameters the draw would have used, so nothing on screen changes.
   * A texture whose image has not arrived yet is skipped by three exactly as
   * the draw would skip it, and uploaded by the draw when it does arrive.
   */
  private queueTextures(object: Object3D): void {
    const material = (object as Drawable).material
    if (material === undefined) return
    for (const m of Array.isArray(material) ? material : [material]) {
      const record = m as unknown as Record<string, unknown>
      for (const key in record) this.queueTexture(record[key])
      const uniforms = record.uniforms as Record<string, { value?: unknown }> | undefined
      if (uniforms && typeof uniforms === 'object') {
        for (const key in uniforms) this.queueTexture(uniforms[key]?.value)
      }
    }
  }

  private queueTexture(value: unknown): void {
    const t = value as (Texture & { isRenderTargetTexture?: boolean; isVideoTexture?: boolean }) | null
    if (t === null || typeof t !== 'object' || t.isTexture !== true) return
    if (t.isRenderTargetTexture === true || t.isVideoTexture === true || this.queued.has(t)) return
    this.queued.add(t)
    this.uploads.push(t)
  }

  /** Upload queued textures for at most a slice of this frame. */
  private uploadSome(): void {
    const until = performance.now() + UPLOAD_SLICE_MS
    while (this.uploads.length > 0 && performance.now() < until) {
      const t = this.uploads.pop()!
      try {
        this.renderer.initTexture(t)
      } catch {
        // Left for the draw to upload, as before.
      }
    }
  }

  private allProgramsReady(): boolean {
    const programs = this.renderer.info.programs
    if (programs === null) return true
    /*
     * Counted rather than stopping at the first unfinished one, so the opening
     * screen's loading line can show how far the driver has got
     * (loading/progress.ts, stage 'shaders'). `isReady` is a non-blocking poll
     * of COMPLETION_STATUS_KHR, so asking every program costs microseconds.
     */
    let waiting = 0
    for (const program of programs) {
      // `isReady` is what `compileAsync` itself polls; it is not in the typings.
      const ready = (program as unknown as ProgramInternals).isReady
      if (typeof ready === 'function' && !ready.call(program)) waiting++
    }
    if (!this.firstBatchDone && this.label && programs.length > 0) {
      const done = programs.length - waiting
      // While parts are still mounting the total is still growing, so the
      // fraction is scaled by how much of the world is in.
      reportStage('shaders', (done / programs.length) * stagedFraction(), [done, programs.length])
    }
    if (waiting > 0) return false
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
