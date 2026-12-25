/**
 * The beach toys' little sounds, synthesised: a rubber duck's squeak, a beach
 * ball's hollow bonk, a small splash. They ride the world's audio context and
 * play only when the visitor has sound on (the world ships muted), exactly
 * like the stall games' (`stallgames/sounds.ts`). No files.
 */
import { getAudioEngine } from '../../../audio/AudioEngine'

const VOLUME = 0.2

function context(): AudioContext | null {
  const engine = getAudioEngine()
  if (!engine.running || engine.getMix().muted) return null
  return engine.context
}

/** Never more than one of each per this many ms. */
const GAP_MS = 70
const last = { squeak: 0, bonk: 0, splash: 0 }

function allowed(kind: keyof typeof last): boolean {
  const now = performance.now()
  if (now - last[kind] < GAP_MS) return false
  last[kind] = now
  return true
}

/** A rubber duck squeezed: a quick rising-then-falling reedy whistle. */
export function playSqueak(level = 1): void {
  const ctx = context()
  if (!ctx || level <= 0.02 || !allowed('squeak')) return
  const t = ctx.currentTime
  const osc = ctx.createOscillator()
  osc.type = 'square'
  const pitch = 1250 + Math.random() * 250
  osc.frequency.setValueAtTime(pitch * 0.8, t)
  osc.frequency.exponentialRampToValueAtTime(pitch * 1.25, t + 0.05)
  osc.frequency.exponentialRampToValueAtTime(pitch * 0.9, t + 0.16)
  const filter = ctx.createBiquadFilter()
  filter.type = 'bandpass'
  filter.frequency.value = pitch * 1.1
  filter.Q.value = 4
  const gain = ctx.createGain()
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(VOLUME * 1.6 * level, t + 0.015)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.19)
  osc.connect(filter)
  filter.connect(gain)
  gain.connect(ctx.destination)
  osc.start(t)
  osc.stop(t + 0.22)
  osc.onended = () => {
    osc.disconnect()
    filter.disconnect()
    gain.disconnect()
  }
}

/** A beach ball struck: a soft hollow bonk, lower for a harder hit. */
export function playBonk(level = 1): void {
  const ctx = context()
  if (!ctx || level <= 0.02 || !allowed('bonk')) return
  const t = ctx.currentTime
  const osc = ctx.createOscillator()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(260 + Math.random() * 40, t)
  osc.frequency.exponentialRampToValueAtTime(140, t + 0.12)
  const gain = ctx.createGain()
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(VOLUME * 1.4 * Math.min(1, level), t + 0.006)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16)
  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.start(t)
  osc.stop(t + 0.2)
  osc.onended = () => {
    osc.disconnect()
    gain.disconnect()
  }
}

let noise: AudioBuffer | null = null

/** Something light landing in the water. */
export function playSplash(level = 1): void {
  const ctx = context()
  if (!ctx || level <= 0.02 || !allowed('splash')) return
  if (!noise || noise.sampleRate !== ctx.sampleRate) {
    const length = Math.floor(ctx.sampleRate * 0.3)
    noise = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = noise.getChannelData(0)
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1
  }
  const t = ctx.currentTime
  const src = ctx.createBufferSource()
  src.buffer = noise
  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(2600, t)
  filter.frequency.exponentialRampToValueAtTime(500, t + 0.25)
  const gain = ctx.createGain()
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(VOLUME * Math.min(1, level), t + 0.01)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28)
  src.connect(filter)
  filter.connect(gain)
  gain.connect(ctx.destination)
  src.start(t)
  src.stop(t + 0.3)
  src.onended = () => {
    src.disconnect()
    filter.disconnect()
    gain.disconnect()
  }
}
