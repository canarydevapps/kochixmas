/**
 * THE FIREWORKS WERE SILENT.
 *
 * `useSpatialAudio` has published `api.firework(burst)` since the audio engine
 * was written, and `fireworkDelay.ts` behind it schedules the bang for
 * `distance / 343` seconds after the flash — the single cheapest trick in the
 * whole mix. Nothing ever called it. A grep for `audio.firework(` outside
 * `src/audio/` returned one hit, and it was a comment in
 * `ThirdPersonController.tsx` observing that the hook was published and then
 * written by nobody.
 *
 * These tests do not check that `publishBurst` is DEFINED. A test that a
 * function exists is worth nothing here — that was already true while the sky
 * was silent. They check that it is CALLED, by driving the real
 * `FireworksEngine` through the real midnight show and catching what comes out.
 *
 * WHAT BREAKS WHAT, on purpose:
 *
 *  - delete the `publishBurst(...)` line at the end of `#break` in
 *    `world/sky/engine.ts` → "the engine announces every visible break" and
 *    "bursts arrive in WORLD metres" both fail.
 *  - drop `origin` from the engine options, or stop adding it back in `#break`
 *    → "bursts arrive in WORLD metres" fails: the bursts land ~300 m from the
 *    barges, which is the bang coming from the wrong side of the bay.
 *  - delete the `useEffect(() => onBurst(...))` in `audio/useSpatialAudio.ts`
 *    → "the audio layer subscribes to the sky" fails.
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { FireworksEngine } from '../../src/world/sky/engine'
import { FIREWORK_BARGES } from '../../src/world/sky/show'
import { burstListenerCount, onBurst, publishBurst } from '../../src/world/sky/burstBus'

const sourceOf = (relative: string) =>
  readFileSync(fileURLToPath(new URL(`../../src/${relative}`, import.meta.url)), 'utf8')

/** The rain tree, which is where Scene.tsx mounts the fireworks group. */
const TREE_ORIGIN: readonly [number, number] = [294.9, 1576.8]

type Caught = { x: number; z: number; size?: number }

/**
 * Run the engine across the moment and collect every burst it announces.
 *
 * Fixed 1/60 steps rather than one big jump: `advance` clamps its delta to
 * 0.05 s precisely so a backgrounded tab cannot fast-forward the finale into a
 * single frame, so a test that stepped in whole seconds would simply not get
 * the show.
 */
function runShow(
  origin: readonly [number, number] | undefined,
  from: number,
  to: number,
): Caught[] {
  const engine = new FireworksEngine({
    maxParticles: 9000,
    maxSmoke: 260,
    seed: 31122026,
    // The surveyed barges, converted into the group's local space exactly as
    // Fireworks.tsx does it.
    barges: FIREWORK_BARGES.map(
      ([x, z]) => [x - (origin?.[0] ?? 0), z - (origin?.[1] ?? 0)] as [number, number],
    ),
    waterLevel: -2.4,
    origin,
  })

  const caught: Caught[] = []
  const off = onBurst((b) => caught.push({ x: b.x, z: b.z, size: b.size }))
  try {
    const dt = 1 / 60
    for (let t = from; t <= to; t += dt) engine.advance(dt, t, 1)
  } finally {
    off()
  }
  return caught
}

describe('the sky announces its bursts to the ears', () => {
  it('the bus is safe with nobody listening', () => {
    // The normal case: the audio engine is only mounted once a visitor is in
    // the world, and the sky runs from page load. This must not throw and must
    // not cost anything.
    expect(burstListenerCount()).toBe(0)
    expect(() => publishBurst({ x: 1, z: 2, size: 1 })).not.toThrow()
  })

  it('a throwing subscriber cannot take down the frame loop that published', () => {
    // `publishBurst` is called from inside `useFrame`. A mixer that throws must
    // not stop the world drawing.
    const off = onBurst(() => {
      throw new Error('bad consumer')
    })
    try {
      expect(() => publishBurst({ x: 0, z: 0 })).not.toThrow()
    } finally {
      off()
    }
    expect(burstListenerCount()).toBe(0)
  })

  it('unsubscribing really unsubscribes', () => {
    const seen: number[] = []
    const off = onBurst((b) => seen.push(b.x))
    publishBurst({ x: 7, z: 0 })
    off()
    publishBurst({ x: 9, z: 0 })
    expect(seen).toEqual([7])
  })

  it('the engine announces every visible break', () => {
    // The wall of shells at T-0 and the half-minute after it.
    const caught = runShow(TREE_ORIGIN, -8, 24)

    // NEGATIVE CONTROL. With the `publishBurst` line removed from `#break` this
    // is 0, which is exactly the state the project shipped in.
    expect(caught.length).toBeGreaterThan(20)

    // Every burst carries a usable shell size — `fireworkDelay` trims level by
    // it, and an undefined size would silently become 1 for a 1.35 shell.
    for (const b of caught) {
      expect(Number.isFinite(b.x)).toBe(true)
      expect(Number.isFinite(b.z)).toBe(true)
      expect(b.size).toBeGreaterThan(0.5)
      expect(b.size).toBeLessThan(1.5)
    }
  })

  it('the count of announced bursts matches the frames the engine reported', () => {
    // `frame.breaks` is the engine's own count of cues that went off. If the
    // two disagree, either a break is silent or something is announcing a bang
    // for a shell that never broke.
    const engine = new FireworksEngine({
      maxParticles: 9000,
      maxSmoke: 260,
      seed: 31122026,
      barges: FIREWORK_BARGES.map(([x, z]) => [x, z] as [number, number]),
      waterLevel: -2.4,
    })
    let reported = 0
    let announced = 0
    const off = onBurst(() => {
      announced += 1
    })
    try {
      const dt = 1 / 60
      for (let t = -8; t <= 24; t += dt) reported += engine.advance(dt, t, 1).breaks
    } finally {
      off()
    }
    expect(reported).toBeGreaterThan(20)
    expect(announced).toBe(reported)
  })

  it('bursts arrive in WORLD metres, not the mounting group’s local space', () => {
    /*
     * THE BUG THIS PROJECT ALREADY PAID FOR ONCE, in a different frame.
     *
     * The engine works in local space — correct, the buffers go straight into a
     * group's geometry. `fireworkDelay.ts` measures against `engine.pose`,
     * which is world survey metres. Announce a break without converting and
     * every bang is reported from ~1.7 km away: the shells go off over the
     * harbour and you hear them from inland, five seconds late.
     *
     * Asserted by MEASUREMENT against the surveyed barges, not by re-deriving
     * the same sum the engine does.
     */
    const caught = runShow(TREE_ORIGIN, -8, 24)
    expect(caught.length).toBeGreaterThan(20)

    const nearestBargeDistance = (b: Caught) =>
      Math.min(...FIREWORK_BARGES.map(([bx, bz]) => Math.hypot(b.x - bx, b.z - bz)))

    // Shells drift and break high, so they are not ON the barge — but a break
    // is within a shell's drift of the barge that fired it, which is tens of
    // metres, not the 1.7 km that the tree origin is from the water.
    const worst = Math.max(...caught.map(nearestBargeDistance))
    expect(worst).toBeLessThan(120)

    /*
     * And the round trip, which is the actual claim: the SAME show, mounted at
     * the tree (barges pushed into local space, breaks pushed back out) and
     * mounted at the origin (barges left in world space, nothing to push), must
     * announce the same world positions. Same seed, same cues, two different
     * frames — if the engine stops converting, these diverge by the full 1.6 km
     * between the rain tree and the survey origin.
     */
    const atOrigin = runShow(undefined, -8, 24)
    expect(atOrigin.length).toBe(caught.length)
    const worstDrift = Math.max(
      ...caught.map((b, i) => Math.hypot(b.x - atOrigin[i].x, b.z - atOrigin[i].z)),
    )
    /*
     * Not exactly zero, and the size of the gap is worth writing down:
     * MEASURED at 1.5 cm. The particle pool is `Float32Array`, so a shell
     * simulated 1.6 km from its own local origin carries single-precision
     * rounding at that magnitude through ~300 integration steps. It is a real
     * cost of mounting the fireworks group at the rain tree rather than at the
     * survey origin, and for a bang it is 1.5 cm / 343 m/s = 44 microseconds,
     * which is nothing.
     *
     * The budget is 10 cm. The bug it is guarding against is 1.6 km.
     */
    expect(worstDrift).toBeLessThan(0.1)
  })
})

describe('the audio layer subscribes to the sky', () => {
  /*
   * A source-level assertion, as the second line of defence. The behavioural
   * half above proves the engine PUBLISHES; proving the hook SUBSCRIBES would
   * mean mounting React with a WebAudio context, which this machine cannot
   * afford today. So the wiring fact is pinned textually instead: it is a
   * one-line effect and a one-line deletion, and this is what notices.
   */
  const hook = sourceOf('audio/useSpatialAudio.ts')

  it('imports the bus', () => {
    expect(hook).toMatch(/import\s*\{\s*onBurst\s*\}\s*from\s*'\.\.\/world\/sky\/burstBus'/)
  })

  it('subscribes on mount and routes the burst to the firework scheduler', () => {
    expect(hook).toMatch(/useEffect\(\(\)\s*=>\s*onBurst\(/)
    expect(hook).toMatch(/onBurst\(\(burst\)\s*=>\s*api\.firework\(burst\)\)/)
  })

  it('still exposes the api the subscription calls', () => {
    // If `firework` is renamed or dropped the subscription above is dead code,
    // and nothing else in the project would notice.
    expect(hook).toMatch(/firework:\s*\(burst\)\s*=>\s*fireworks\.burst\(burst\)/)
  })

  it('the engine file still contains the publish call', () => {
    // The blunt one. Deleting the line is the regression; this is the tripwire.
    const engine = sourceOf('world/sky/engine.ts')
    expect(engine).toMatch(/publishBurst\(\{\s*x:\s*x\s*\+\s*this\.originX/)
  })
})
