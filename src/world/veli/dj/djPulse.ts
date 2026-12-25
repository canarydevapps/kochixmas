/**
 * The playing song's own pulse, measured off the PA by `audio/djMusic.ts`
 * (an AnalyserNode on the song, bass band) and read by the beat clock, so a
 * playlist song WITHOUT a `bpm` field still makes the lights, the wall, the
 * DJ and the crowd hit on its kick. Module state, no three.js, no DOM.
 */

const pulse = {
  /** 0..1 kick envelope: jumps on an onset, decays over ~a beat. */
  punch: 0,
  /** 0..1 slow loudness, for energy. */
  level: 0,
  /** performance.now()-ish ms of the last write; stale after 400 ms. */
  at: -1e9,
}

export function writeSongPulse(punch: number, level: number, nowMs: number): void {
  pulse.punch = punch < 0 ? 0 : punch > 1 ? 1 : punch
  pulse.level = level < 0 ? 0 : level > 1 ? 1 : level
  pulse.at = nowMs
}

/** The song's pulse, or null when no song is being measured right now. */
export function readSongPulse(nowMs: number): { punch: number; level: number } | null {
  return nowMs - pulse.at < 400 ? pulse : null
}

/**
 * Onset detector over successive bass-band energies. Pure, for the tests:
 * an onset is energy rising well above its own recent average.
 */
export function createOnsetFollower(): (energy: number, dt: number) => { punch: number; level: number; onset: boolean } {
  let average = 0
  let punch = 0
  let level = 0
  let refractory = 0
  return (energy, dt) => {
    const e = energy < 0 ? 0 : energy
    refractory = Math.max(0, refractory - dt)
    const onset = refractory === 0 && e > 0.02 && e > average * 1.35 + 0.01
    if (onset) {
      punch = 1
      refractory = 0.18
    } else {
      punch *= Math.exp(-dt / 0.16)
    }
    average += (e - average) * Math.min(1, dt / 0.35)
    level += (Math.min(1, e * 1.6) - level) * Math.min(1, dt / 1.5)
    return { punch, level, onset }
  }
}
