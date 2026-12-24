/**
 * Little synthesised sounds for the stall games: a balloon pop, a ring's clink
 * on a bottle, a toy gun's click, a prize jingle.
 *
 * They ride the world's own audio context and play only when the visitor has
 * turned sound on (the world ships muted), so there is no second "enable
 * sound" rule to drift out of step with the first. No files to download.
 */
import { getAudioEngine } from '../../audio/AudioEngine'

const VOLUME = 0.22

function context(): AudioContext | null {
  const engine = getAudioEngine()
  if (!engine.running || engine.getMix().muted) return null
  return engine.context
}

let noise: AudioBuffer | null = null

function noiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noise && noise.sampleRate === ctx.sampleRate) return noise
  const length = Math.floor(ctx.sampleRate * 0.25)
  noise = ctx.createBuffer(1, length, ctx.sampleRate)
  const data = noise.getChannelData(0)
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1
  return noise
}

function envelope(ctx: AudioContext, peak: number, attack: number, decay: number): GainNode {
  const gain = ctx.createGain()
  const now = ctx.currentTime
  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.exponentialRampToValueAtTime(peak, now + attack)
  gain.gain.exponentialRampToValueAtTime(0.0001, now + attack + decay)
  gain.connect(ctx.destination)
  return gain
}

/** A balloon bursting: a sharp band of noise. */
export function playPop(): void {
  const ctx = context()
  if (!ctx) return
  const src = ctx.createBufferSource()
  src.buffer = noiseBuffer(ctx)
  const filter = ctx.createBiquadFilter()
  filter.type = 'bandpass'
  filter.frequency.value = 1400 + Math.random() * 600
  filter.Q.value = 0.8
  const gain = envelope(ctx, VOLUME * 1.6, 0.003, 0.12)
  src.connect(filter)
  filter.connect(gain)
  src.start()
  src.stop(ctx.currentTime + 0.2)
  src.onended = () => {
    src.disconnect()
    filter.disconnect()
    gain.disconnect()
  }
}

/** A short tone; the building block of the clink, the click and the jingle. */
function tone(ctx: AudioContext, frequency: number, at: number, length: number, level: number, type: OscillatorType = 'sine'): void {
  const osc = ctx.createOscillator()
  osc.type = type
  osc.frequency.value = frequency
  const gain = ctx.createGain()
  const start = ctx.currentTime + at
  gain.gain.setValueAtTime(0.0001, start)
  gain.gain.exponentialRampToValueAtTime(level, start + 0.005)
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length)
  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.start(start)
  osc.stop(start + length + 0.02)
  osc.onended = () => {
    osc.disconnect()
    gain.disconnect()
  }
}

/** A ring dropping over a bottle neck. */
export function playClink(): void {
  const ctx = context()
  if (!ctx) return
  tone(ctx, 2350, 0, 0.35, VOLUME)
  tone(ctx, 3120, 0.01, 0.25, VOLUME * 0.5)
}

/** A ring landing on the table, or rattling on a rim. */
export function playThud(): void {
  const ctx = context()
  if (!ctx) return
  tone(ctx, 180, 0, 0.12, VOLUME * 0.8, 'triangle')
}

/** The toy gun's spring. */
export function playShot(): void {
  const ctx = context()
  if (!ctx) return
  tone(ctx, 900, 0, 0.05, VOLUME * 0.6, 'square')
}

/** A prize. */
export function playJingle(): void {
  const ctx = context()
  if (!ctx) return
  tone(ctx, 784, 0, 0.18, VOLUME)
  tone(ctx, 988, 0.12, 0.18, VOLUME)
  tone(ctx, 1319, 0.24, 0.3, VOLUME)
}
