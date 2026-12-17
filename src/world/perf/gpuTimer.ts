/**
 * GPU wall-clock for one frame, via `EXT_disjoint_timer_query_webgl2`.
 *
 * WHY NOT `performance.now()` AROUND `renderer.render()`
 *
 * WebGL commands are queued, not executed. `gl.drawElements` returns long
 * before the GPU has touched a pixel, so timing the JavaScript that issues the
 * draws tells you the cost of *issuing* them and nothing about the cost of
 * *doing* them. A scene can be 0.4 ms of CPU and 14 ms of GPU, and a CPU timer
 * reports 0.4. That is the single most common way a browser profile lies about
 * a 3D scene, and it is exactly the lie that matters on a phone, where the
 * GPU is the part that runs out first.
 *
 * `EXT_disjoint_timer_query_webgl2` is the only thing in a browser that gives
 * real GPU elapsed time. It is a *pair of fences* in the command stream, so:
 *
 *   - The result is not available on the frame you asked for it. We poll on
 *     later frames and the caller gets samples some frames behind. Fine for
 *     steady-state measurement; useless for a per-frame adaptive budget.
 *   - Exactly ONE `TIME_ELAPSED_EXT` query may be active at a time. Nesting is
 *     a GL error, so you cannot time the scene and the bloom inside the same
 *     frame with two queries. To attribute cost to a subsystem you measure the
 *     whole frame with it and without it and subtract -- which is what
 *     `probe.ts` does.
 *   - The GPU clock can be *disjointed* by a context switch, a power-state
 *     change or a driver reset. The extension flags this with
 *     `GPU_DISJOINT_EXT`, and a disjointed sample is garbage, not merely
 *     noisy. We throw those away and count them, because a measurement run
 *     that silently dropped 60% of its samples is a measurement you should not
 *     quote.
 *
 * ONE QUERY PER CONTEXT, NOT PER TIMER. The "exactly one active query" rule is
 * a property of the GL context, not of this class, and that distinction cost a
 * wedged browser tab to learn. Two `GpuTimer` instances on one context -- which
 * is exactly what you get when a measurement run is abandoned and restarted --
 * each think their own query is the only one. The second `beginQuery` raises a
 * GL error, its `endQuery` is then mismatched, and the queries it is waiting on
 * never resolve: `pending` grows without bound, `poll()` walks a longer array
 * every frame, and the page grinds to a halt looking exactly like a GPU
 * problem. So the active query is tracked PER CONTEXT below, and `pending` is
 * capped. Both are cheap; both prevent a failure mode that is very hard to read
 * from the outside.
 *
 * AVAILABILITY. Chrome and Edge expose it on desktop; Firefox does not;
 * Safari does not; Chrome on Android exposes it on some drivers and not
 * others, and often only behind the same flag that gates
 * `WEBGL_debug_renderer_info`. Treat `available === false` as normal and fall
 * back to draw-call and triangle counts, which are exact and free.
 */

/** A resolved GPU timing sample, in milliseconds. */
export type GpuSample = {
  /** GPU elapsed time for the span, in ms. */
  ms: number
  /** The frame index the span was opened on. */
  frame: number
}

type Pending = {
  query: WebGLQuery
  frame: number
}

export class GpuTimer {
  private readonly gl: WebGL2RenderingContext
  private readonly ext: { GPU_DISJOINT_EXT: number } | null
  private readonly pending: Pending[] = []
  private readonly free: WebGLQuery[] = []
  private active: WebGLQuery | null = null
  private frame = 0

  /**
   * The index `begin()` will stamp on the next span.
   *
   * Public because it is the ONLY way to match a sample to the state of the
   * scene when it was taken. `GpuSample.frame` counts from this timer's
   * construction and never resets, so a caller that wants to label frames --
   * "this one had the crowd hidden" -- has to key its own records by the same
   * absolute number. A caller that keys them by a phase-local counter instead
   * silently files every sample under the wrong label; that bug produced an
   * attribution table in which every subtree appeared to cost the entire
   * frame, because one of the two buckets was empty and its median was zero.
   */
  get frameIndex(): number {
    return this.frame
  }

  /** Samples thrown away because the GPU clock was disjointed. */
  disjointCount = 0
  /** Spans never opened because a query was already in flight. */
  skippedCount = 0
  /** Queries abandoned because the backlog hit `MAX_PENDING`. */
  droppedCount = 0

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as
      | { GPU_DISJOINT_EXT: number }
      | null
  }

  /** False on Firefox, Safari and many Android drivers. Not an error. */
  get available(): boolean {
    return this.ext !== null
  }

  /**
   * Open a timing span. No-op when the extension is missing, and a counted
   * no-op when a span is already open -- see the nesting note above.
   */
  begin(): void {
    if (!this.ext) return
    // Per-context, not per-instance: see the header. `this.active` alone would
    // let a second timer on the same context issue an illegal nested query.
    if (this.active || activeOnContext.get(this.gl) !== undefined) {
      this.skippedCount++
      return
    }
    /*
     * A backlog means results are not coming back -- a lost context, or a
     * mismatched begin/end somewhere. Opening more queries into it only makes
     * `poll()` slower every frame, which is how this turns into a frozen tab
     * rather than a missing number.
     */
    if (this.pending.length >= MAX_PENDING) {
      this.droppedCount++
      return
    }
    const query = this.free.pop() ?? this.gl.createQuery()
    if (!query) return
    this.active = query
    activeOnContext.set(this.gl, query)
    this.gl.beginQuery(TIME_ELAPSED, query)
  }

  /** Close the open span, if any. */
  end(): void {
    if (!this.ext || !this.active) return
    this.gl.endQuery(TIME_ELAPSED)
    this.pending.push({ query: this.active, frame: this.frame })
    this.active = null
    activeOnContext.delete(this.gl)
    this.frame++
  }

  /**
   * Collect whatever has resolved since the last call. Call this once a frame;
   * results arrive a handful of frames late.
   */
  poll(out: GpuSample[] = []): GpuSample[] {
    out.length = 0
    if (!this.ext) return out
    const { gl } = this
    const disjoint = gl.getParameter(this.ext.GPU_DISJOINT_EXT) as boolean

    let write = 0
    for (let i = 0; i < this.pending.length; i++) {
      const entry = this.pending[i]
      const ready = gl.getQueryParameter(
        entry.query,
        gl.QUERY_RESULT_AVAILABLE,
      ) as boolean
      if (!ready) {
        // Keep it; results come back in order, but a stall on one does not
        // mean a later one is unresolved, so we compact rather than break.
        this.pending[write++] = entry
        continue
      }
      if (disjoint) {
        this.disjointCount++
      } else {
        const ns = gl.getQueryParameter(entry.query, gl.QUERY_RESULT) as number
        out.push({ ms: ns / 1e6, frame: entry.frame })
      }
      this.free.push(entry.query)
    }
    this.pending.length = write
    return out
  }

  /** Release every query object. Safe to call twice. */
  dispose(): void {
    if (this.active) {
      this.gl.endQuery(TIME_ELAPSED)
      this.free.push(this.active)
      this.active = null
      activeOnContext.delete(this.gl)
    }
    for (const entry of this.pending) this.gl.deleteQuery(entry.query)
    for (const query of this.free) this.gl.deleteQuery(query)
    this.pending.length = 0
    this.free.length = 0
  }
}

/**
 * `GL_TIME_ELAPSED_EXT`. The enum lives on the extension object in the WebGL1
 * extension and on the context in the WebGL2 one, where it is simply a numeric
 * constant that `WebGL2RenderingContext` does not declare in TypeScript's lib.
 */
const TIME_ELAPSED = 0x88bf

/**
 * The query currently open on each context. The GL rule is per context, so the
 * bookkeeping has to be too -- a `WeakMap` so a lost context is collectable.
 */
const activeOnContext = new WeakMap<WebGL2RenderingContext, WebGLQuery>()

/**
 * How many unresolved queries to tolerate before refusing to open more. Results
 * come back within a handful of frames in normal operation, so anything beyond
 * a second's worth means something is wrong rather than merely slow.
 */
const MAX_PENDING = 64

/** True when the context can be timed at all. Cheap; does not create queries. */
export function gpuTimingAvailable(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  return (
    typeof WebGL2RenderingContext !== 'undefined' &&
    gl instanceof WebGL2RenderingContext &&
    gl.getExtension('EXT_disjoint_timer_query_webgl2') !== null
  )
}
