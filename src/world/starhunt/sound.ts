/**
 * The star's chime: two soft bell notes, and a short rising run for all twelve.
 *
 * Synthesised on the shared audio engine's context and routed through its
 * `sfx` bus, so it obeys the mute button and the sound sliders like every
 * other sound in the world. If the visitor has not turned sound on there is no
 * running context and this does nothing: it never starts audio itself.
 */

import { getAudioEngine } from '../../audio/AudioEngine'

function output(): { ctx: AudioContext; bus: AudioNode } | null {
  const engine = getAudioEngine()
  const ctx = engine.context
  if (!ctx || ctx.state !== 'running') return null
  const bus = engine.busNode('sfx')
  if (!bus) return null
  return { ctx, bus }
}

function bell(ctx: AudioContext, bus: AudioNode, frequency: number, at: number, peak: number, length: number): void {
  const osc = ctx.createOscillator()
  osc.type = 'sine'
  osc.frequency.value = frequency
  // A quiet octave partial gives the sine a little glassiness.
  const shimmer = ctx.createOscillator()
  shimmer.type = 'sine'
  shimmer.frequency.value = frequency * 2.01
  const shimmerGain = ctx.createGain()
  shimmerGain.gain.value = 0.25
  const gain = ctx.createGain()
  gain.gain.setValueAtTime(0.0001, at)
  gain.gain.exponentialRampToValueAtTime(peak, at + 0.008)
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length)
  osc.connect(gain)
  shimmer.connect(shimmerGain).connect(gain)
  gain.connect(bus)
  osc.start(at)
  shimmer.start(at)
  osc.stop(at + length + 0.05)
  shimmer.stop(at + length + 0.05)
}

/** One star found: a light two-note chime. */
export function playStarChime(): void {
  const out = output()
  if (!out) return
  const now = out.ctx.currentTime + 0.01
  bell(out.ctx, out.bus, 1318.5, now, 0.06, 0.55)
  bell(out.ctx, out.bus, 1975.5, now + 0.09, 0.045, 0.7)
}

/** All twelve: a short rising run. */
export function playStarFinderChime(): void {
  const out = output()
  if (!out) return
  const start = out.ctx.currentTime + 0.35
  const notes = [1046.5, 1318.5, 1568.0, 2093.0]
  notes.forEach((frequency, index) => bell(out.ctx, out.bus, frequency, start + index * 0.12, 0.06, 0.9))
}
