/**
 * Turning a `PerfReport` into something a person can read, in a console or in
 * a commit message.
 *
 * Deliberately plain text rather than `console.table`: a table in devtools
 * cannot be copied into a report, and the whole point of this harness is that
 * the numbers end up somewhere other than the browser they were taken in.
 */

import type { PerfReport } from './probe.ts'
import { round } from './stats.ts'
import { asMegabytes } from './memory.ts'
import {
  demandFor,
  project,
  NIGHT_BLOOM_BYTES_PER_PIXEL,
  type DeviceClass,
} from './budget.ts'

export function formatReport(report: PerfReport): string {
  const out: string[] = []
  const { context, calibration, frame, draws } = report

  out.push('=== canary-world frame measurement ===')
  out.push(`GPU            ${context.gpu}`)
  out.push(
    `Buffer         ${context.drawingBuffer[0]}x${context.drawingBuffer[1]} ` +
      `(${context.megapixels} Mpx, dpr ${context.dpr}), css ${context.cssSize[0]}x${context.cssSize[1]}`,
  )
  out.push(
    `Shadows        ${context.shadowMap.enabled ? 'on' : 'off'}, hour=${context.hour ?? 'live'}`,
  )
  out.push(
    `GPU timing     ${context.gpuTimingAvailable ? 'EXT_disjoint_timer_query_webgl2' : 'UNAVAILABLE'}`,
  )
  out.push('')

  out.push('--- calibration baseline (fixed workload, same seconds) ---')
  out.push(
    `  before ${calibration.before.median} ms (n=${calibration.before.n})   ` +
      `after ${calibration.after.median} ms (n=${calibration.after.n})`,
  )
  out.push(
    `  BASELINE = ${calibration.ms} ms   drift ${(calibration.drift * 100).toFixed(0)}%   ` +
      `${calibration.trustworthy ? 'stable' : 'UNSTABLE -- machine load changed'}`,
  )
  out.push(`  fill yardstick ${calibration.fragmentsPerMs.toLocaleString()} fragments/ms`)
  out.push('')

  out.push('--- frame ---')
  out.push(
    `  GPU     median ${frame.gpu.median} ms   p05 ${frame.gpu.p05}   p95 ${frame.gpu.p95}   ` +
      `(n=${frame.gpu.n})  = ${frame.gpuBaselines} baselines`,
  )
  out.push(
    `  CPU     median ${frame.cpu.median} ms   p05 ${frame.cpu.p05}   p95 ${frame.cpu.p95}`,
  )
  out.push(
    `  interval median ${frame.interval.median} ms  (vsync-capped: NOT headroom)`,
  )
  out.push(
    `  draws   ${draws.calls} calls, ${draws.triangles.toLocaleString()} triangles, ` +
      `${draws.programs} programs, ${draws.geometries} geometries, ${draws.textures} textures`,
  )
  out.push('')

  out.push('--- CPU per useFrame system (ms, median) ---')
  for (const system of report.systems) {
    out.push(
      `  ${pad(system.cpu.median, 7)}  p95 ${pad(system.cpu.p95, 7)}  ` +
        `calls ${pad(system.calls, 5)}  ${system.label}`,
    )
  }
  out.push(`  ${pad(round(report.systems.reduce((a, s) => a + s.cpu.median, 0), 3), 7)}  TOTAL`)
  out.push('')

  const memory = report.memory
  out.push('--- scene memory (estimated; render targets NOT included) ---')
  out.push(
    `  ${asMegabytes(memory.textureBytes).padStart(8)}  ${memory.textureCount} textures` +
      (memory.largestTexture
        ? `, largest ${memory.largestTexture[0]}x${memory.largestTexture[1]} ` +
          `at ${asMegabytes(memory.largestTexture[2])}`
        : ''),
  )
  out.push(
    `  ${asMegabytes(memory.geometryBytes).padStart(8)}  ${memory.geometryCount} geometries ` +
      '(vertex and index buffers)',
  )
  out.push(`  ${asMegabytes(memory.instanceBytes).padStart(8)}  instance matrices and colours`)
  out.push(`  ${asMegabytes(memory.totalBytes).padStart(8)}  TOTAL`)
  out.push('')

  if (report.attribution.length > 0) {
    out.push('--- GPU per subtree (A/B on alternate frames; colour + shadow together) ---')
    out.push(
      '  Draw and triangle deltas are exact. The milliseconds are a difference of two\n' +
        '  medians and carry the noise of both, so read the ORDER, not the figures.',
    )
    for (const entry of report.attribution) {
      const ms = Number.isNaN(entry.gpuMs) ? '    n/a' : pad(entry.gpuMs, 7)
      const base = Number.isNaN(entry.gpuBaselines) ? '   n/a' : pad(entry.gpuBaselines, 6)
      out.push(
        `  #${String(entry.index).padStart(2)}  ${ms} ms  ${base} base  ` +
          `${pad(entry.calls, 4)} calls  ${pad(entry.triangles, 9)} tris  ${entry.label}`,
      )
    }
    out.push('')
  }

  out.push('--- scene census (triangles include instancing) ---')
  out.push(
    '  `#n` is the index among the scene\'s direct children, i.e. mount order in\n' +
      '  Scene.tsx, which is how an anonymous Group is identified.',
  )
  for (const node of report.census) {
    if (node.drawables === 0 && node.lights === 0) continue
    out.push(
      `  #${String(node.index).padStart(2)}  ${pad(node.triangles, 9)} tris  ` +
        `${pad(node.drawables, 4)} draw  ${pad(node.instances, 6)} inst  ` +
        `${pad(node.shadowCasters, 4)} shad  ${pad(node.lights, 3)} light  ` +
        `${pad(node.materials, 3)} mat  ${node.label}`,
    )
  }

  if (report.warnings.length > 0) {
    out.push('')
    out.push('--- warnings ---')
    for (const warning of report.warnings) out.push(`  ! ${warning}`)
  }

  return out.join('\n')
}

function pad(value: number, width: number): string {
  return String(value).padStart(width)
}

/**
 * The arithmetic projection onto a device class, printed with its inputs.
 *
 * Kept separate from `formatReport` on purpose: that function prints only
 * things that were measured, and this one prints only things that were
 * calculated from assumptions. Mixing them would let a nameplate specification
 * be read as an observation, which is the specific mistake this whole module
 * is written to avoid.
 */
export function formatProjection(
  report: PerfReport,
  device: DeviceClass,
  postBytesPerPixel: number = NIGHT_BLOOM_BYTES_PER_PIXEL,
): string {
  const demand = demandFor(
    {
      pixels: report.context.drawingBuffer[0] * report.context.drawingBuffer[1],
      triangles: report.draws.triangles,
      drawCalls: report.draws.calls,
      // Read off the renderer rather than assumed: three stores the map size on
      // the light, and the probe records whether shadows are on at all.
      shadowMapSize: report.context.shadowMapSize,
      shadowsEnabled: report.context.shadowMap.enabled,
    },
    device,
    postBytesPerPixel,
  )
  const projection = project(demand, device)

  const out: string[] = []
  out.push('--- PROJECTION (arithmetic, NOT a measurement) ---')
  out.push(`  device   ${projection.device}`)
  out.push(
    `  demand   ${(demand.pixels / 1e6).toFixed(2)} Mpx buffer, ` +
      `${demand.triangles.toLocaleString()} triangles, ${demand.drawCalls} draw calls,`,
  )
  out.push(
    `           ${(demand.postBytes / 1e6).toFixed(1)} MB/frame of post-processing traffic, ` +
      `${(demand.shadowTexels / 1e6).toFixed(2)} Mtexel shadow map`,
  )
  out.push('')
  for (const line of projection.lines) {
    out.push(
      `  ${line.ms.toFixed(2).padStart(7)} ms  ${(line.shareOf60Hz * 100)
        .toFixed(0)
        .padStart(4)}% of 60 Hz  ${(line.shareOf30Hz * 100).toFixed(0).padStart(4)}% of 30 Hz  ` +
        `${line.limit}`,
    )
    out.push(`                                               ${line.note}`)
  }
  out.push('')
  out.push(`  FLOOR    ${projection.floorMs} ms (GPU limits only; the CPU line runs alongside)`)
  out.push(`  VERDICT  ${projection.verdict}`)
  out.push('')
  out.push(
    '  Every device figure above is a nameplate specification, not a benchmark. No\n' +
      '  frame rate here has been seen on a handset, and none should be quoted as if\n' +
      '  it had. What the arithmetic can support is WHICH limit is nearest and by how\n' +
      '  wide a factor.',
  )
  return out.join('\n')
}
