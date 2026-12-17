/**
 * Projecting this scene onto a phone we do not have.
 *
 * READ THIS BEFORE QUOTING ANY NUMBER OUT OF THIS FILE. Nothing here is a
 * measurement. It is arithmetic over three throughput limits -- memory
 * bandwidth, fill rate and triangle rate -- using device figures that are
 * NAMEPLATE SPECIFICATIONS, not benchmarks. The honest use of it is:
 *
 *   - to find which of the three limits this scene is nearest to, because the
 *     fix for a bandwidth problem and the fix for a triangle problem are
 *     different work and you want to know which one you are doing;
 *   - to size the gap. "Comfortably inside" and "three times over" are
 *     conclusions arithmetic can support. "47 fps" is not, and this file will
 *     not produce one.
 *
 * A real phone measurement beats every line of this and should replace it the
 * moment anyone can run the page on a handset. Until then, a projection that
 * shows its working is better than a guess that does not.
 *
 * WHY BANDWIDTH FIRST. Mobile GPUs are tile-based deferred renderers. They are
 * built around not paying for bandwidth: geometry is binned, a tile of colour
 * and depth lives in on-chip memory, and only the resolved tile is written out.
 * A forward-rendered scene plays to that strength. A FULL-SCREEN PASS DOES THE
 * OPPOSITE: it reads a whole render target back in and writes a whole one out,
 * at main-memory bandwidth, every frame, and the tiler cannot help. On a phone
 * sharing a 12-17 GB/s LPDDR4X bus with the CPU, that is why post-processing is
 * the first thing to measure and usually the first thing to cut.
 */

import { round } from './stats.ts'

/**
 * A class of device, in throughput terms. The three numbers are all the model
 * needs and all of them are approximations.
 */
export type DeviceClass = {
  name: string
  /**
   * Bytes per second the GPU can actually move to and from main memory.
   * Expect roughly 60% of the memory system's nameplate figure to be available
   * to the GPU -- the CPU, display scan-out and camera want the rest.
   */
  bandwidthBytesPerSecond: number
  /**
   * Fragments per second the GPU can shade, for a shader of this scene's
   * complexity. NOT the ROP rate from a spec sheet, which assumes a trivial
   * shader; a lit `MeshStandardMaterial` with a shadow lookup is several times
   * more expensive per fragment than that figure implies.
   */
  fragmentsPerSecond: number
  /**
   * Fragments per second for a DEPTH-ONLY pass -- the shadow map. Much higher
   * than the shaded rate: no texture fetches, no lighting, no colour write,
   * and on a tiler the depth buffer never leaves on-chip memory. Roughly four
   * times, which is why using the shaded rate for the shadow line made the
   * shadow map look like the dominant cost when it is not.
   */
  depthFragmentsPerSecond: number
  /** Triangles per second through the vertex stage and the binner. */
  trianglesPerSecond: number
  /**
   * Pixels in the DRAWING BUFFER this app gets on the device -- not the
   * panel's pixel count, which is the number people quote and the wrong one.
   *
   * A 1080x2400 handset reports roughly 360x800 CSS pixels at a device pixel
   * ratio near 3. `App.tsx` clamps `dpr` to `[1, 2]`, so the buffer is about
   * 720x1600 and the app never renders the panel's full 2.59 Mpx. Using the
   * panel figure would overstate every fill and bandwidth line by 2.25x and
   * send someone cutting resolution that was never being rendered.
   */
  drawingBufferPixels: number
}

/**
 * A 2022-2024 midrange handset: Snapdragon 6-series / Dimensity 700-900 class,
 * Adreno 619-644 or Mali-G57 class, LPDDR4X.
 *
 * Every figure is a conservative reading of that class's published
 * specifications, deliberately on the pessimistic side, because a festival
 * phone is warm, on battery saver, and three apps deep.
 */
export const MIDRANGE_ANDROID: DeviceClass = {
  name: 'Mid-range Android (Adreno 619 / Mali-G57 class, LPDDR4X)',
  // ~14 GB/s nameplate shared bus, ~60% reachable by the GPU.
  bandwidthBytesPerSecond: 8.5e9,
  // ~2 Gpx/s of trivial fill; a lit, shadowed standard material costs roughly
  // 4x that, so budget 500 Mpx/s of real shading.
  fragmentsPerSecond: 5e8,
  depthFragmentsPerSecond: 2e9,
  trianglesPerSecond: 2.5e8,
  // 1080x2400 panel -> ~360x800 CSS px -> 720x1600 at this app's dpr clamp of 2.
  drawingBufferPixels: 720 * 1600,
}

/** A current flagship, for contrast. Same caveats. */
export const FLAGSHIP_ANDROID: DeviceClass = {
  name: 'Flagship Android (Adreno 750 class, LPDDR5X)',
  bandwidthBytesPerSecond: 4.0e10,
  fragmentsPerSecond: 4e9,
  depthFragmentsPerSecond: 1.6e10,
  trianglesPerSecond: 2e9,
  // 1440x3200 panel -> ~480x1067 CSS px -> 960x2134 at a dpr clamp of 2.
  drawingBufferPixels: 960 * 2134,
}

/** What the scene asks of a device, per frame. */
export type FrameDemand = {
  /** Drawing-buffer pixels. */
  pixels: number
  /** Triangles through the vertex stage, instancing included. */
  triangles: number
  /** Draw calls, colour and shadow passes together. */
  drawCalls: number
  /**
   * Full-screen render-target traffic in bytes: every read and every write
   * that post-processing adds. See `postTrafficBytes`.
   */
  postBytes: number
  /** Shadow-map texels rendered per frame, if shadows are on. */
  shadowTexels: number
}

export type BudgetLine = {
  limit: string
  /** Milliseconds of the frame this limit alone accounts for. */
  ms: number
  /** Share of a 16.7 ms frame. */
  shareOf60Hz: number
  /** Share of a 33.3 ms frame. */
  shareOf30Hz: number
  note: string
}

export type Projection = {
  device: string
  demand: FrameDemand
  lines: BudgetLine[]
  /** Sum of the lines. A floor on the frame, not a prediction of it. */
  floorMs: number
  /**
   * The arithmetic's verdict, in words, because a single number would imply a
   * precision this method does not have.
   */
  verdict: string
}

/**
 * Bytes of main-memory traffic a full-screen chain costs per frame.
 *
 * The model: every render target is written once and read once per pass it
 * takes part in, at `bytesPerPixel` for its format. Half-float RGBA is 8 bytes
 * a pixel, which is the figure that makes an HDR scene target expensive -- a
 * 1.5 Mpx half-float colour buffer is 12 MB to write and 12 MB to read back,
 * 24 MB a frame before a single blur tap.
 *
 * Conservative in one direction and optimistic in another: it ignores texture
 * cache hits between neighbouring taps (which help a lot on a blur), and it
 * ignores depth and stencil traffic (which hurt). Treat it as the right order
 * of magnitude.
 */
export function postTrafficBytes(input: {
  /** Full-resolution passes that read and write the whole frame. */
  fullScreenPasses: number
  framePixels: number
  frameBytesPerPixel: number
  /** Pixels in the reduced-resolution blur chain, summed over its passes. */
  mipPixels: number
  mipBytesPerPixel: number
}): number {
  const full = input.fullScreenPasses * input.framePixels * input.frameBytesPerPixel * 2
  const mips = input.mipPixels * input.mipBytesPerPixel * 2
  return full + mips
}

/** Project a measured demand onto a device class. */
export function project(demand: FrameDemand, device: DeviceClass): Projection {
  const bandwidthMs = (demand.postBytes / device.bandwidthBytesPerSecond) * 1000
  const fillMs = (demand.pixels / device.fragmentsPerSecond) * 1000
  const shadowMs = (demand.shadowTexels / device.depthFragmentsPerSecond) * 1000
  const triangleMs = (demand.triangles / device.trianglesPerSecond) * 1000
  /*
   * Draw-call cost is CPU, not GPU, and on a phone it is the browser's
   * single-threaded GL command submission. 20 us per call is the figure that
   * matches published WebGL numbers on this class of device; it is the one
   * line here that is a rule of thumb rather than a division.
   */
  const callMs = demand.drawCalls * 0.02

  const lines: BudgetLine[] = [
    line('Post-processing bandwidth', bandwidthMs,
      'Full-screen reads and writes. The tiler cannot help with these.'),
    line('Scene fill', fillMs,
      'One shaded fragment per drawing-buffer pixel, overdraw not counted.'),
    line('Shadow map', shadowMs,
      'Depth-only at ~4x the shaded fill rate. Re-rendered EVERY frame while ' +
        'shadowMap.autoUpdate is true, which is three\'s default.'),
    line('Triangle throughput', triangleMs,
      'Vertex stage and binning. Instanced geometry counted per instance.'),
    line('Draw-call submission (CPU)', callMs,
      'Browser-side GL command cost, ~20 us a call. Runs alongside the GPU.'),
  ].sort((a, b) => b.ms - a.ms)

  const floorMs = round(bandwidthMs + fillMs + shadowMs + triangleMs, 2)

  return {
    device: device.name,
    demand,
    lines,
    floorMs,
    verdict: verdictFor(floorMs, lines),
  }
}

function line(limit: string, ms: number, note: string): BudgetLine {
  return {
    limit,
    ms: round(ms, 2),
    shareOf60Hz: round(ms / 16.67, 2),
    shareOf30Hz: round(ms / 33.33, 2),
    note,
  }
}

function verdictFor(floorMs: number, lines: readonly BudgetLine[]): string {
  const worst = lines[0]
  const dominant = `${worst.limit} dominates at ${worst.ms} ms of the ${floorMs} ms floor`
  if (floorMs < 11) {
    return `${dominant}. Arithmetic leaves room at 60 Hz, with margin for the work this model does not count (overdraw, texture cache misses, thermal throttling).`
  }
  if (floorMs < 22) {
    return `${dominant}. 60 Hz is not supportable by this arithmetic; 30 Hz has room. Lock the frame rate rather than letting it hunt.`
  }
  if (floorMs < 40) {
    return `${dominant}. 30 Hz is marginal before overdraw and throttling are counted. Reduce the dominant limit before adding anything.`
  }
  return `${dominant}. This arithmetic does not reach 30 Hz. The dominant limit has to come down by a factor, not a percentage.`
}

/**
 * Build a `FrameDemand` from a measured report, scaled to a device's screen.
 *
 * THE SCALING IS THE WHOLE POINT, and it is also the step most likely to be got
 * wrong. Fill cost and post-processing traffic are per PIXEL, so they move with
 * the drawing buffer; triangles and draw calls are per OBJECT and do not move
 * with it at all. Multiplying everything by the pixel ratio would overstate a
 * phone's triangle cost by three or four times and send someone off to
 * decimate geometry that was never the problem.
 *
 * A phone's drawing buffer is usually SMALLER than a desktop browser window,
 * not larger, despite the denser panel: a 1080x2400 handset reports about
 * 360x800 CSS pixels, and this app clamps `dpr` to 2, so the buffer is roughly
 * 720x1600 = 1.15 Mpx against a desktop window's 1.5 Mpx or more. Phones are
 * slower at a smaller frame, which is why fill is rarely the headline and
 * bandwidth usually is.
 *
 * `postBytesPerPixel` is the per-pixel traffic the post chain adds, which has
 * to be worked out from the chain itself rather than measured -- for this
 * project's night bloom it is 20 bytes: an 8-byte half-float scene target
 * written, the same read back by the bright pass, and read again by the
 * composite, less the 4-byte canvas write that would have happened anyway.
 */
export function demandFor(
  measured: {
    /** Drawing-buffer pixels the measurement was taken at. */
    pixels: number
    triangles: number
    drawCalls: number
    shadowMapSize: number
    shadowsEnabled: boolean
  },
  device: DeviceClass,
  postBytesPerPixel: number,
): FrameDemand {
  const pixels = device.drawingBufferPixels
  return {
    pixels,
    triangles: measured.triangles,
    drawCalls: measured.drawCalls,
    postBytes: pixels * postBytesPerPixel,
    shadowTexels: measured.shadowsEnabled ? measured.shadowMapSize ** 2 : 0,
  }
}

/**
 * Per-pixel traffic this project's night bloom adds, in bytes.
 *
 * Derived, not measured, and the derivation is short enough to check: the
 * scene goes to a half-float RGBA target (8 bytes written per pixel), the
 * bright pass reads all of it (8 bytes), the composite reads all of it again
 * (8 bytes), and the canvas write at the end (4 bytes) would have happened
 * anyway, so it is not an addition. 8 + 8 + 8 = 24, less nothing, except that
 * without the pass the scene would still have written 4 bytes to the canvas --
 * so the chain's addition over a plain forward render is 8 + 8 + 8 - 4 = 20.
 *
 * The pinned 360 px mip chain adds about a ninth on top of the full-resolution
 * part; `postTrafficBytes` counts it exactly when you want that precision.
 */
export const NIGHT_BLOOM_BYTES_PER_PIXEL = 20
