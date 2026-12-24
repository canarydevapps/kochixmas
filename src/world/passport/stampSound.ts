/**
 * The stamp's thump, and a small chime for the full set.
 *
 * Synthesised on the shared audio engine's context and routed through its
 * `sfx` bus, so it obeys the mute button and the sound sliders like every
 * other sound in the world. If the visitor has not turned sound on, there is
 * no running context and this does nothing -- it never starts audio itself.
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

/** A soft rubber-stamp thump: a low knock plus a short papery tick. */
export function playStampThump(): void {
  const out = output()
  if (!out) return
  const { ctx, bus } = out
  const now = ctx.currentTime

  // The knock: a sine dropping from 150 Hz to 55 Hz in a tenth of a second.
  const knock = ctx.createOscillator()
  knock.type = 'sine'
  knock.frequency.setValueAtTime(150, now)
  knock.frequency.exponentialRampToValueAtTime(55, now + 0.1)
  const knockGain = ctx.createGain()
  knockGain.gain.setValueAtTime(0.0001, now)
  knockGain.gain.exponentialRampToValueAtTime(0.35, now + 0.006)
  knockGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18)
  knock.connect(knockGain).connect(bus)
  knock.start(now)
  knock.stop(now + 0.2)

  // The paper: 40 ms of band-passed noise.
  const length = Math.floor(ctx.sampleRate * 0.04)
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length)
  const noise = ctx.createBufferSource()
  noise.buffer = buffer
  const band = ctx.createBiquadFilter()
  band.type = 'bandpass'
  band.frequency.value = 1800
  band.Q.value = 0.8
  const noiseGain = ctx.createGain()
  noiseGain.gain.value = 0.12
  noise.connect(band).connect(noiseGain).connect(bus)
  noise.start(now)
}

/** Three rising bell notes for completing the passport. */
export function playSetChime(): void {
  const out = output()
  if (!out) return
  const { ctx, bus } = out
  const start = ctx.currentTime + 0.05
  const notes = [659.25, 830.61, 987.77, 1318.5]
  notes.forEach((frequency, index) => {
    const at = start + index * 0.11
    const osc = ctx.createOscillator()
    osc.type = 'triangle'
    osc.frequency.value = frequency
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.0001, at)
    gain.gain.exponentialRampToValueAtTime(0.09, at + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.7)
    osc.connect(gain).connect(bus)
    osc.start(at)
    osc.stop(at + 0.75)
  })
}
