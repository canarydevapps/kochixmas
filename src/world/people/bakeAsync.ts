/**
 * Bake the people's skin rows on worker threads.
 *
 * MEASURED, production build, Intel UHD laptop: baking all fifteen figures on
 * the main thread took 4 s on a quiet machine and 15 s on a busy one -- in the
 * middle of the world's own load, blocking the page while it ran. The bake is
 * pure arithmetic on typed arrays (bake.ts), so it moves to workers as it is;
 * the main thread only copies each figure's inputs out (about a megabyte) and
 * receives its rows back by transfer, with no copy.
 *
 * Where workers are unavailable (unit tests, a locked-down browser) or one
 * fails, the same function runs inline, exactly as before.
 */

import { bakeSkinRows, type BakeInput, type BakeOutput } from './bake'

type Reply = { id: number; out?: BakeOutput; error?: string }

type Job = {
  resolve: (out: BakeOutput) => void
  reject: (error: Error) => void
}

/** Two is enough to halve the wait without starving the world's own load. */
const POOL_SIZE = 2

/**
 * A small pool of bake workers, for one load. Call `dispose()` when the load
 * is done so the threads go away; jobs still in flight are baked inline.
 */
export class BakePool {
  private readonly workers: Worker[] = []
  private readonly jobs = new Map<number, Job & { input: BakeInput }>()
  /** Which jobs each worker holds, so a worker that dies can hand them back. */
  private readonly held = new Map<Worker, Set<number>>()
  private next = 0
  private turn = 0

  constructor(size = POOL_SIZE) {
    if (typeof Worker === 'undefined') return
    try {
      for (let i = 0; i < size; i++) {
        const worker = new Worker(new URL('./bake.worker.ts', import.meta.url), { type: 'module' })
        worker.onmessage = (event: MessageEvent<Reply>) => this.settle(event.data)
        // A worker that cannot start (bad URL, CSP) fails every job it holds
        // over to the inline bake rather than leaving the figures unbaked.
        worker.onerror = () => this.fallBack(worker)
        this.workers.push(worker)
      }
    } catch {
      this.dispose()
    }
  }

  bake(input: BakeInput): Promise<BakeOutput> {
    if (this.workers.length === 0) return Promise.resolve(bakeSkinRows(input))
    const id = this.next++
    const worker = this.workers[this.turn++ % this.workers.length]
    const portable = portableCopy(input)
    return new Promise<BakeOutput>((resolve, reject) => {
      this.jobs.set(id, { resolve, reject, input })
      let ids = this.held.get(worker)
      if (ids === undefined) {
        ids = new Set()
        this.held.set(worker, ids)
      }
      ids.add(id)
      worker.postMessage({ id, input: portable }, transferables(portable))
    })
  }

  dispose(): void {
    for (const worker of this.workers) worker.terminate()
    this.workers.length = 0
    this.held.clear()
    // Anything still pending is baked here rather than lost.
    for (const [id, job] of this.jobs) {
      this.jobs.delete(id)
      this.inline(job)
    }
  }

  private settle(reply: Reply): void {
    const job = this.jobs.get(reply.id)
    if (job === undefined) return
    this.jobs.delete(reply.id)
    if (reply.out !== undefined) job.resolve(reply.out)
    else this.inline(job)
  }

  private fallBack(worker: Worker): void {
    const ids = this.held.get(worker) ?? new Set<number>()
    this.held.delete(worker)
    worker.terminate()
    const index = this.workers.indexOf(worker)
    if (index >= 0) this.workers.splice(index, 1)
    for (const id of ids) {
      const job = this.jobs.get(id)
      if (job === undefined) continue
      this.jobs.delete(id)
      this.inline(job)
    }
  }

  private inline(job: Job & { input: BakeInput }): void {
    try {
      job.resolve(bakeSkinRows(job.input))
    } catch (error) {
      job.reject(error instanceof Error ? error : new Error(String(error)))
    }
  }
}

/**
 * The input with every typed array cut down to its own buffer. The originals
 * are views into the shared clip file and the figure's mesh file; posting a
 * view structured-clones its WHOLE buffer, so fifteen figures would each have
 * shipped the 2 MB clip file seventeen times over.
 */
function portableCopy(input: BakeInput): BakeInput {
  return {
    parents: [...input.parents],
    rest: input.rest.slice(),
    bind: input.bind.slice(),
    leg: input.leg,
    clips: input.clips.map((clip) => ({
      frames: clip.frames,
      leg: clip.leg,
      quat: clip.quat.slice(),
      root: clip.root.slice(),
    })),
  }
}

function transferables(input: BakeInput): Transferable[] {
  const out: Transferable[] = [input.rest.buffer as ArrayBuffer, input.bind.buffer as ArrayBuffer]
  for (const clip of input.clips) {
    out.push(clip.quat.buffer as ArrayBuffer, clip.root.buffer as ArrayBuffer)
  }
  return out
}
