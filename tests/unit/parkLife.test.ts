import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  CANAL_ARM_EAST,
  CANAL_ARM_WEST,
  CANAL_EDGE_Z,
  PARK_BOUNDS,
  WALKWAY_ARM_SOUTH,
  distanceToOutline,
  isInsideOutline,
  parkArea,
  parkToWorld,
  worldToPark,
} from '../../src/world/veli/park/outline'
import { PLAY_ZONES, activityAt, zonePopulation } from '../../src/world/veli/park/playZones'
import { VELI_TO_WORLD, veliToWorld } from '../../src/world/veli/frame'
import { PLACES } from '../../src/audio/site'
import { SOURCES } from '../../src/audio/sources'
import { EFFIGY_SITE } from '../../src/world/pappanji/islandBurnSite'
import {
  CANAL_WATCH_SPOTS,
  CROWDING_CEILING,
  EDGE_MARGIN,
  FAMILY_SPOTS,
  PAPPANJI_IN_PARK,
  PARK_LIFE_HEADS,
  PARK_LIFE_REPORT,
  PARK_LIFE_SPOTS,
  PARK_LIFE_ZONES,
} from '../../src/world/veli/parkLife'
import {
  CHATTER_EMITTERS,
  CHILDREN_EMITTERS,
  PARK_AUDIBLE_EMITTERS,
  PARK_EMITTERS,
  PARK_SOUND_REPORT,
  PARK_ZONE_SPOTS,
  SILENT_SOURCES,
  STAND_IN_SOURCES,
  SWING_EMITTERS,
  parkAudibilityAt,
  parkGainAt,
  proximityAt,
} from '../../src/world/veli/parkSounds'

/**
 * THE PARK'S SOUNDS AND ITS PEOPLE, MOVED INTO THE L.
 *
 * Everything here is checked in code because this machine has twice run out of
 * memory today and there is no browser and no dev server in this loop. Where a
 * claim can only be made about a wiring site rather than about a value, the
 * test reads the wiring site's SOURCE, exactly as `audioDefaults.test.ts` does
 * and for the same reason: nothing type-checks differently when it regresses.
 */

const root = join(import.meta.dirname, '..', '..')
const read = (p: string) => readFileSync(join(root, p), 'utf8')

/**
 * The park's footprint BEFORE it was reshaped into the L, survey metres.
 *
 * Taken from the hand-copied extent that `audio/site.ts` records in its own
 * comment as the rectangle it used to carry — `{ west: 318, east: 357,
 * north: 1528, south: 1660 }`. It is written down here, once, on purpose: it
 * is the thing the negative control has to be able to see, and there is
 * nothing left in the codebase that still publishes it.
 */
const OLD_FOOTPRINT = { west: 318, east: 357, north: 1528, south: 1660 } as const

/** Inside the old rectangle and NOT in the L: the ground that was vacated. */
function onVacatedGround(x: number, z: number): boolean {
  const inOld =
    x >= OLD_FOOTPRINT.west &&
    x <= OLD_FOOTPRINT.east &&
    z >= OLD_FOOTPRINT.north &&
    z <= OLD_FOOTPRINT.south
  return inOld && !isInsideOutline(x, z)
}

describe('what was placed', () => {
  it('reports its own counts', () => {
    // eslint-disable-next-line no-console
    console.log('[park life]', JSON.stringify(PARK_LIFE_REPORT))
    // eslint-disable-next-line no-console
    console.log('[park sound]', JSON.stringify(PARK_SOUND_REPORT))
    expect(PARK_LIFE_SPOTS.length).toBe(FAMILY_SPOTS.length + CANAL_WATCH_SPOTS.length)
    expect(PARK_EMITTERS.length).toBe(
      CHATTER_EMITTERS.length + CHILDREN_EMITTERS.length + SWING_EMITTERS.length,
    )
    expect(FAMILY_SPOTS.length).toBeGreaterThan(0)
    expect(CANAL_WATCH_SPOTS.length).toBeGreaterThan(0)
  })

  it('gives every emitter a key the engine can diff on, and a source that exists', () => {
    const keys = new Set<string>()
    for (const e of PARK_EMITTERS) {
      expect(SOURCES[e.sourceId], `no such source: ${e.sourceId}`).toBeDefined()
      expect(keys.has(e.key), `duplicate emitter key ${e.key}`).toBe(false)
      keys.add(e.key)
      expect(Number.isFinite(e.x) && Number.isFinite(e.z) && Number.isFinite(e.y)).toBe(true)
      expect(e.baseGain).toBeGreaterThan(0)
      expect(e.baseGain).toBeLessThanOrEqual(1)
    }
    const ids = new Set(PARK_LIFE_SPOTS.map((s) => s.id))
    expect(ids.size, 'duplicate spot ids').toBe(PARK_LIFE_SPOTS.length)
  })
})

describe('inside the L, not inside its bounding box', () => {
  /*
   * `PARK_BOUNDS` is culling only and the L is concave, so a box test places
   * people in the canal and on the walkway. This asserts the real predicate.
   */
  it('puts every NPC spot inside the outline, with a margin, and reports the worst', () => {
    let worst = Number.POSITIVE_INFINITY
    let worstId = ''
    for (const s of PARK_LIFE_SPOTS) {
      expect(
        isInsideOutline(s.x, s.z),
        `${s.id} at park (${s.x.toFixed(1)}, ${s.z.toFixed(1)}) is outside the outline`,
      ).toBe(true)
      const d = distanceToOutline(s.x, s.z)
      if (d < worst) {
        worst = d
        worstId = s.id
      }
    }
    // eslint-disable-next-line no-console
    console.log(`[park life] worst NPC clearance inside the outline: ${worst.toFixed(2)} m (${worstId})`)
    // Canal watchers stand nearest the edge on purpose — that is the frontage.
    expect(worst).toBeGreaterThan(1)
  })

  it('puts every emitter inside the outline, converting WORLD back to PARK to do it', () => {
    let worst = Number.POSITIVE_INFINITY
    let worstKey = ''
    for (const e of PARK_EMITTERS) {
      // THE FRAME, stated: `e.x/e.z` are WORLD metres (that is what the engine
      // wants); `isInsideOutline` only answers about PARK/Veli metres.
      const [px, pz] = worldToPark(e.x, e.z)
      expect(
        isInsideOutline(px, pz),
        `${e.key} at world (${e.x.toFixed(1)}, ${e.z.toFixed(1)}) = park (${px.toFixed(1)}, ${pz.toFixed(1)}) is outside the outline`,
      ).toBe(true)
      const d = distanceToOutline(px, pz)
      if (d < worst) {
        worst = d
        worstKey = e.key
      }
    }
    /*
     * FINDING, reported rather than papered over: the worst clearance is a
     * piece of PLAY EQUIPMENT sitting within a few centimetres of the park's
     * own boundary, and the children's emitter is at the kit on purpose — a
     * children's voice has to come from the thing the children are on. Moving
     * the emitter off the kit to buy margin would be inventing a position. The
     * kit's own placement is the park contents agent's; this only has to be
     * INSIDE.
     */
    // eslint-disable-next-line no-console
    console.log(`[park sound] worst emitter clearance inside the outline: ${worst.toFixed(2)} m (${worstKey})`)
    expect(worst).toBeGreaterThan(0)
  })

  it('agrees with the scene about which offset carries the park onto the site', () => {
    /*
     * The market's people were never drawn for the project's whole life because
     * a per-frame LOD compared Veli survey metres against world metres. Both
     * conversions this module uses are asserted to be the same one offset.
     */
    const a = parkToWorld(300, 1600)
    const b = veliToWorld(300, 1600)
    expect(a[0]).toBeCloseTo(b[0], 9)
    expect(a[1]).toBeCloseTo(b[1], 9)
    // eslint-disable-next-line no-console
    console.log(`[frames] VELI_TO_WORLD = (${VELI_TO_WORLD[0]}, ${VELI_TO_WORLD[1]})`)
    for (const s of PARK_LIFE_SPOTS) {
      expect(s.worldX).toBeCloseTo(parkToWorld(s.x, s.z)[0], 9)
      expect(s.worldZ).toBeCloseTo(parkToWorld(s.x, s.z)[1], 9)
    }
  })

  it('leaves the canal bank open — nothing of this module stands on it', () => {
    // 20.0 m of bank west of the canal arm plus a 5.2 m berm. It is outside the
    // outline, so anything there would already have failed above; this says why
    // it is empty rather than leaving that to be inferred.
    const bankWest = CANAL_ARM_WEST - 25.2
    for (const s of PARK_LIFE_SPOTS) {
      if (s.z > CANAL_EDGE_Z + 20) continue
      expect(s.x, `${s.id} is out on the open bank`).toBeGreaterThanOrEqual(CANAL_ARM_WEST)
    }
    expect(isInsideOutline(bankWest, CANAL_EDGE_Z + 6)).toBe(false)
  })
})

describe('the canal frontage looks at the Pappanji', () => {
  /*
   * ASSERTED AS WHERE THEY LOOK, not as a yaw. The effigy's own facing bug was
   * found exactly this way: the old figure was pointing roughly 180 degrees
   * from where everyone assumed, and every test that compared one computed
   * heading against another computed the same way passed throughout.
   */
  it('walks a sight line out of each watcher and hits the figure', () => {
    expect(CANAL_WATCH_SPOTS.length).toBeGreaterThan(3)
    // The effigy, imported from the island's contract and converted once.
    expect(PAPPANJI_IN_PARK[0]).toBeCloseTo(EFFIGY_SITE.x - VELI_TO_WORLD[0], 9)
    expect(PAPPANJI_IN_PARK[1]).toBeCloseTo(EFFIGY_SITE.z - VELI_TO_WORLD[1], 9)

    let worstMiss = 0
    for (const s of CANAL_WATCH_SPOTS) {
      const range = Math.hypot(PAPPANJI_IN_PARK[0] - s.x, PAPPANJI_IN_PARK[1] - s.z)
      // March the ray they are facing out to the figure's range and measure how
      // far it passes from the axis. `facing` is a SURVEY heading: the step is
      // (cos facing, sin facing) in (x, z).
      const hitX = s.x + Math.cos(s.facing) * range
      const hitZ = s.z + Math.sin(s.facing) * range
      const miss = Math.hypot(hitX - PAPPANJI_IN_PARK[0], hitZ - PAPPANJI_IN_PARK[1])
      worstMiss = Math.max(worstMiss, miss)
      expect(
        miss,
        `${s.id} looks ${miss.toFixed(1)} m wide of the Pappanji at ${range.toFixed(1)} m`,
      ).toBeLessThan(EFFIGY_SITE.baseRadius)
      // And it is IN FRONT, not behind: the sign test the facing bug failed.
      const toward =
        Math.cos(s.facing) * (PAPPANJI_IN_PARK[0] - s.x) +
        Math.sin(s.facing) * (PAPPANJI_IN_PARK[1] - s.z)
      expect(toward, `${s.id} faces away from the Pappanji`).toBeGreaterThan(0)
    }
    // eslint-disable-next-line no-console
    console.log(
      `[canal watch] ${CANAL_WATCH_SPOTS.length} spots, worst sight line miss ${worstMiss.toFixed(3)} m, ` +
        `figure ${EFFIGY_SITE.height} m tall at park (${PAPPANJI_IN_PARK[0].toFixed(1)}, ${PAPPANJI_IN_PARK[1].toFixed(1)})`,
    )
  })

  it('a watcher turned round fails this test', () => {
    // The negative control for the control: flip one facing by PI and the sight
    // line must miss. Without this, "miss < baseRadius" could be passing for a
    // reason that has nothing to do with the heading.
    const s = CANAL_WATCH_SPOTS[0]
    const flipped = s.facing + Math.PI
    const range = Math.hypot(PAPPANJI_IN_PARK[0] - s.x, PAPPANJI_IN_PARK[1] - s.z)
    const miss = Math.hypot(
      s.x + Math.cos(flipped) * range - PAPPANJI_IN_PARK[0],
      s.z + Math.sin(flipped) * range - PAPPANJI_IN_PARK[1],
    )
    expect(miss).toBeGreaterThan(EFFIGY_SITE.baseRadius)
  })

  it('stays at the frontage as midnight comes, while the families thin out', () => {
    const watch = PARK_LIFE_ZONES.filter((z) => z.id.startsWith('canal-watch-'))
    const family = PARK_LIFE_ZONES.filter((z) => z.id.startsWith('family-'))
    const heads = (zs: typeof PARK_LIFE_ZONES, phase: number) =>
      zs.reduce((n, z) => n + zonePopulation(z, phase), 0)
    expect(heads(watch, 1)).toBeGreaterThanOrEqual(heads(watch, 0))
    expect(heads(family, 1)).toBeLessThan(heads(family, 0))
    // eslint-disable-next-line no-console
    console.log(
      `[phase] frontage ${heads(watch, 0)} -> ${heads(watch, 1)} heads, ` +
        `families ${heads(family, 0)} -> ${heads(family, 1)}`,
    )
  })
})

describe('density is re-derived, not scaled', () => {
  it('keeps the whole park under a ceiling derived from its own area', () => {
    const insideZones = PLAY_ZONES.filter((z) => isInsideOutline(z.center[0], z.center[2]))
    const zoneHeads = insideZones.reduce((n, z) => n + z.capacity, 0)
    const total = zoneHeads + PARK_LIFE_HEADS
    // eslint-disable-next-line no-console
    console.log(
      `[density] area ${parkArea().toFixed(0)} m^2, ceiling ${CROWDING_CEILING} heads; ` +
        `play zones inside the L ${insideZones.length}/${PLAY_ZONES.length} = ${zoneHeads} heads, ` +
        `this module ${PARK_LIFE_HEADS} heads, total ${total} ` +
        `(${(parkArea() / Math.max(1, total)).toFixed(1)} m^2 a head)`,
    )
    expect(total).toBeLessThanOrEqual(CROWDING_CEILING)
  })

  it('does not double-count the parents the play zones already place', () => {
    // A family knot must not sit on top of a watching ring: those are the same
    // adults seen twice. 6 m is two standing circles plus a gap.
    for (const s of FAMILY_SPOTS) {
      for (const z of PLAY_ZONES) {
        if (!isInsideOutline(z.center[0], z.center[2])) continue
        const d = Math.hypot(s.x - z.center[0], s.z - z.center[2])
        // No overlapping standing circles: an overlap is the same adults
        // counted twice, in two places, by two agents.
        expect(d, `${s.id} is ${d.toFixed(1)} m from ${z.id}`).toBeGreaterThan(
          s.radius + z.radius,
        )
      }
    }
  })
})

describe('proximity', () => {
  it('is audible in the park and inaudible across the canal, with gains', () => {
    const phase = 0.25
    // Inside: at each family knot, which is where the chatter is.
    for (const s of FAMILY_SPOTS) {
      const g = parkAudibilityAt(s.worldX, s.worldZ, phase)
      expect(g, `${s.id} is inaudible standing on it`).toBeGreaterThan(0.1)
    }
    // Across the canal: on the island, where the Pappanji stands. The canal is
    // the thing the park is on the far side of, so this is the real test.
    const acrossGain = parkAudibilityAt(EFFIGY_SITE.x, EFFIGY_SITE.z, phase)
    // And on the far (north) bank beyond it.
    const farBank = parkAudibilityAt(EFFIGY_SITE.x, EFFIGY_SITE.z - 40, phase)
    // eslint-disable-next-line no-console
    console.log(
      `[proximity @ phase ${phase}] on a family knot ` +
        FAMILY_SPOTS.map((s) => parkAudibilityAt(s.worldX, s.worldZ, phase).toFixed(3)).join('/') +
        `, at the Pappanji ${acrossGain.toFixed(3)}, 40 m past it ${farBank.toFixed(3)}`,
    )
    expect(acrossGain, 'the park carries across the canal to the island').toBeLessThan(0.05)
    expect(farBank, 'the park is heard on the far bank').toBe(0)
  })

  it('empties as the night wears on, off the park\'s own curve', () => {
    const s = FAMILY_SPOTS[0]
    const early = parkAudibilityAt(s.worldX, s.worldZ, 0)
    const late = parkAudibilityAt(s.worldX, s.worldZ, 1)
    expect(late).toBeLessThan(early)
    expect(parkGainAt(0.4)).toBeCloseTo(activityAt(0.4), 12)
    // eslint-disable-next-line no-console
    console.log(`[phase] park audibility on a knot: ${early.toFixed(3)} at dusk -> ${late.toFixed(3)} at midnight`)
  })

  it('uses the engine\'s own distance law, not a second one', () => {
    const e = CHATTER_EMITTERS[0]
    const def = SOURCES[e.sourceId]
    expect(proximityAt(e, e.x, e.z)).toBe(1)
    expect(proximityAt(e, e.x + def.near, e.z)).toBe(1)
    expect(proximityAt(e, e.x + def.far, e.z)).toBe(0)
    expect(proximityAt(e, e.x + (def.near + def.far) / 2, e.z)).toBeCloseTo(0.5, 6)
  })
})

describe('silence is declared, and checked against sources.ts', () => {
  it('every emitter marked silent really is, and every one marked audible really is', () => {
    for (const e of PARK_EMITTERS) {
      const def = SOURCES[e.sourceId]
      const reallySilent = def.url === null && def.placeholder === null
      expect(
        e.silentToday,
        `${e.sourceId}: declared ${e.silentToday ? 'silent' : 'audible'} but sources.ts says ` +
          `url=${def.url} placeholder=${def.placeholder}`,
      ).toBe(reallySilent)
    }
    // eslint-disable-next-line no-console
    console.log(
      `[park sound] audible ${PARK_AUDIBLE_EMITTERS.length}/${PARK_EMITTERS.length}; ` +
        `silent sources [${SILENT_SOURCES.join(', ')}]; stand-ins [${STAND_IN_SOURCES.join(', ')}]`,
    )
  })

  it('names the swings as silent and the children as a stand-in, because they are', () => {
    expect(SILENT_SOURCES).toContain('park_swing_creak')
    expect(STAND_IN_SOURCES).toContain('park_children')
    // The stand-in claim is itself checked: a stand-in is a source with no
    // recording that borrows somebody else's placeholder.
    const children = SOURCES['park_children']
    expect(children.url).toBeNull()
    expect(children.placeholder).toBe('crowd_murmur')
    // And the manifest says so in words, so a reader of the table is not misled.
    expect(read('src/audio/sources.ts')).toMatch(/park_children[\s\S]{0,2000}?STAND-IN/)
  })

  it('pushes nothing that cannot be heard, and grows on its own when it can be', () => {
    for (const e of PARK_AUDIBLE_EMITTERS) expect(e.silentToday).toBe(false)
    expect(PARK_AUDIBLE_EMITTERS.length).toBe(
      PARK_EMITTERS.filter((e) => !e.silentToday).length,
    )
    // There is still NO water-splash source anywhere in the project. Absent,
    // not a placeholder. Pinned so that the gap is visible rather than assumed.
    expect(Object.keys(SOURCES).some((k) => k.includes('splash'))).toBe(false)
  })
})

describe('the old position is clear — and the rest of the world is not', () => {
  it('leaves no park sound and no park NPC on the ground the park vacated', () => {
    const strays: string[] = []
    for (const s of PARK_LIFE_SPOTS) if (onVacatedGround(s.x, s.z)) strays.push(s.id)
    for (const e of PARK_EMITTERS) {
      const [px, pz] = worldToPark(e.x, e.z)
      if (onVacatedGround(px, pz)) strays.push(e.key)
    }
    expect(strays, `still on the old footprint: ${strays.join(', ')}`).toEqual([])
  })

  it('NEGATIVE CONTROL: the same check catches a spot put back at the old centre', () => {
    /*
     * The old emitter's exact position: the centre of `PARK_BOUNDS`, which is
     * what `PLACES.park` still is. If this ever stops being caught, the check
     * above has stopped being able to see the thing it exists to see.
     */
    const [px, pz] = worldToPark(PLACES.park.x, PLACES.park.z)
    expect(isInsideOutline(px, pz), 'the bbox centre is inside the L now?').toBe(false)
    expect(onVacatedGround(px, pz)).toBe(true)
    // eslint-disable-next-line no-console
    console.log(
      `[old position] PLACES.park = world (${PLACES.park.x.toFixed(1)}, ${PLACES.park.z.toFixed(1)}) ` +
        `= park (${px.toFixed(1)}, ${pz.toFixed(1)}), ${distanceToOutline(px, pz).toFixed(2)} m outside the outline`,
    )
    // Two more points on the vacated ground, so the control is not one lucky
    // sample: the old rectangle's west strip and its south end.
    expect(onVacatedGround(319, 1600)).toBe(true)
    expect(onVacatedGround(330, 1658)).toBe(true)
  })

  it('removes the park emitter from its old position in the hook, and keeps every other one', () => {
    const src = read('src/audio/useSpatialAudio.ts')
    // Gone: the single park emitter and its hand-fitted busyness curve.
    expect(src, 'the old park emitter is still pushed').not.toMatch(/key:\s*'park'/)
    expect(src, 'PLACES.park is still being emitted from').not.toMatch(/x:\s*PLACES\.park\.x/)
    expect(src).not.toMatch(/0\.65\s*-\s*0\.45\s*\*\s*phase/)
    // Wired: the L's emitters, off the park's own curve.
    expect(src).toMatch(/PARK_AUDIBLE_EMITTERS/)
    expect(src).toMatch(/parkGainAt\(phase\)/)
    // THE OTHER HALF. Nothing else lost its voice on the way through.
    for (const key of ["key: 'bed'", "key: 'canopy'", 'water:', 'floor:', 'stalls:', 'crowd:', "key: 'pappanji'"]) {
      expect(src, `${key} is no longer pushed`).toContain(key)
    }
    for (const id of ['bed_open', 'rain_tree_bells', 'water_lap', 'sea_waves', 'crowd_murmur', 'pappanji_fire']) {
      expect(src, `${id} is no longer emitted`).toContain(id)
    }
  })

  it('moves the park ZONE off the bounding-box centre too', () => {
    const src = read('src/audio/zones.ts')
    expect(src).not.toMatch(/x:\s*PLACES\.park\.x/)
    expect(src).toMatch(/spots:\s*PARK_ZONE_SPOTS/)
    expect(PARK_ZONE_SPOTS.length).toBeGreaterThan(0)
    for (const spot of PARK_ZONE_SPOTS) {
      const [px, pz] = worldToPark(spot.x, spot.z)
      expect(isInsideOutline(px, pz), 'a park zone spot is outside the park').toBe(true)
    }
    // The other zones are untouched.
    for (const id of ['dance_floor', 'tree_ground', 'promenade', 'bridge', 'open']) {
      expect(src).toContain(`id: '${id}'`)
    }
  })
})

describe('the world still ships muted', () => {
  /*
   * Re-asserted from this file, not deferred to `audioDefaults.test.ts`.
   * Adding sources is exactly how a muted world stops being one, and this
   * change adds two and wires four emitters.
   */
  it('DEFAULT_MIX is still muted and nothing here arms a gesture unlock', () => {
    const engine = read('src/audio/AudioEngine.ts')
    const decl = /const DEFAULT_MIX: MixState = \{([^}]*)\}/.exec(engine)
    expect(decl).not.toBeNull()
    expect(decl![1]).toMatch(/muted:\s*true/)
    expect(read('src/App.tsx')).toMatch(/useSpatialAudio\(\{\s*autoUnlock:\s*false\s*\}\)/)
    // And nothing in this change calls into the engine at module load.
    for (const p of ['src/world/veli/parkSounds.ts', 'src/world/veli/parkLife.ts']) {
      expect(read(p)).not.toMatch(/getAudioEngine|setMuted|\.unlock\(/)
    }
  })
})

describe('what a frame costs', () => {
  it('is a fixed, small number of pushes and distance tests', () => {
    /*
     * NO FPS IS CLAIMED. No phone has ever run this, and the honest number is
     * the work, not a frame time: the hook rebuilds emitters at 22 Hz, and this
     * change replaces 1 push with `PARK_AUDIBLE_EMITTERS.length`. Every
     * position is computed once at module load — the per-frame path reads
     * `baseGain` and multiplies.
     */
    expect(PARK_AUDIBLE_EMITTERS.length).toBeLessThanOrEqual(12)
    // eslint-disable-next-line no-console
    console.log(
      `[cost] per 22 Hz tick: ${PARK_AUDIBLE_EMITTERS.length} emitter pushes (was 1), ` +
        `${PARK_EMITTERS.length - PARK_AUDIBLE_EMITTERS.length} silent and never pushed; ` +
        `${PARK_ZONE_SPOTS.length} zone circles in zoneWeights (was 1 of radius 58); ` +
        `0 allocations — the list is built once at module load`,
    )
    // The hook must not rebuild the list per tick.
    const src = read('src/audio/useSpatialAudio.ts')
    expect(src).not.toMatch(/PARK_AUDIBLE_EMITTERS\.(map|filter|slice)/)
  })

  it('keeps crowd_murmur inside its own voice cap', () => {
    // crowd_murmur is capped at maxVoices 6 and already has ten emitters on it
    // (four dance floor, five stalls, the park). The park's share must not be
    // able to starve the floor on its own.
    expect(SOURCES['crowd_murmur'].maxVoices).toBe(6)
    expect(CHATTER_EMITTERS.length).toBeLessThanOrEqual(6)
  })
})

describe('findings that are not fixed here, pinned so they cannot be lost', () => {
  it('COUNTS the gait integrations: consumePlants has no callers', () => {
    /*
     * `audio/footsteps.ts` documents that its stand-alone `update` steps a gait
     * rig OF ITS OWN with `updateGaitRig`, while `world/avatar/animations.ts`
     * steps the avatar's rig with the same function — so a walking frame
     * integrates the gait TWICE, and `consumePlants` exists to replace the
     * audio copy and has never been called.
     *
     * Counted, not read off a flag. NOT FIXED HERE: wiring it needs the
     * avatar's live rig published out of the Canvas (a `localPose`-style
     * mailbox), which lands in `world/avatar/**` and `Scene.tsx` — neither of
     * them this agent's this cycle. Reported.
     */
    const files = [
      'src/audio/footsteps.ts',
      'src/world/avatar/animations.ts',
      'src/audio/useSpatialAudio.ts',
    ]
    const callSites = files
      .map((f) => ({ f, n: (read(f).match(/\bupdateGaitRig\(/g) ?? []).length }))
      .filter((e) => e.n > 0)
    const integrations = callSites.reduce((n, e) => n + e.n, 0)
    const consumers = files.reduce(
      (n, f) => n + (read(f).match(/\.consumePlants\(/g) ?? []).length,
      0,
    )
    // eslint-disable-next-line no-console
    console.log(
      `[gait] ${integrations} independent updateGaitRig call sites ` +
        `(${callSites.map((e) => `${e.f}:${e.n}`).join(', ')}); consumePlants callers: ${consumers}`,
    )
    expect(integrations).toBeGreaterThanOrEqual(2)
    expect(consumers, 'consumePlants is wired now — update this finding').toBe(0)
  })

  it('COUNTS the listener dimensions: spatial audio is 2D', () => {
    // Relevant to this module because the canal frontage looks UP at a 32.8 m
    // effigy. None of THIS module's emitters is high enough for it to matter —
    // the tallest is a swing pivot — so the y each one carries is documentation
    // and the flattening costs nothing here. Pinned with a count so the claim
    // is checkable: EmitterSpec has x and z and no y.
    const engine = read('src/audio/AudioEngine.ts')
    const spec = /export interface EmitterSpec \{([\s\S]*?)\n\}/.exec(engine)
    expect(spec).not.toBeNull()
    const axes = (spec![1].match(/readonly (x|y|z):/g) ?? []).map((m) => m.slice(9, 10))
    // eslint-disable-next-line no-console
    console.log(`[listener] EmitterSpec position axes: [${axes.join(', ')}]; tallest park emitter y = ${Math.max(...PARK_EMITTERS.map((e) => e.y)).toFixed(2)} m`)
    expect(axes.sort()).toEqual([':', ':'].length ? ['x', 'z'] : [])
  })

  it('COUNTS the play zones still on the old footprint — Agent 2\'s contents, not this agent\'s', () => {
    /*
     * The park's own crowd contract still places people at the equipment, the
     * benches and the gates, and most of those are still laid out on the
     * pre-L footprint. They are the park's CONTENTS and they are being re-laid
     * by another agent this cycle; `park-water.test.ts` already pins it with
     * "puts every zone centre inside the park", which is red today. Counted
     * here so the number is in this agent's report rather than inferred.
     */
    const outside = PLAY_ZONES.filter((z) => !isInsideOutline(z.center[0], z.center[2]))
    const heads = outside.reduce((n, z) => n + z.capacity, 0)
    // eslint-disable-next-line no-console
    console.log(
      `[not mine] ${outside.length}/${PLAY_ZONES.length} PLAY_ZONES centres are outside the L, ` +
        `${heads} heads: ${outside.slice(0, 6).map((z) => z.id).join(', ')}...`,
    )
    expect(outside.length).toBeGreaterThan(0)
  })

  it('PARK_LIFE_ZONES is a PlayZone and is not wired yet', () => {
    // The contract the crowd agent appends. Shape-checked here so that the
    // one-line append cannot fail on a type at merge time.
    for (const z of PARK_LIFE_ZONES) {
      expect(z.kind).toBe('watch')
      expect(z.equipment).toBeNull()
      expect(z.center.length).toBe(3)
      expect(z.center[1]).toBe(0)
      expect(z.radius).toBeGreaterThan(0)
      expect(z.capacity).toBeGreaterThan(0)
      expect(z.lateNight).toBeGreaterThanOrEqual(0)
      expect(z.lateNight).toBeLessThanOrEqual(1)
      expect(isInsideOutline(z.center[0], z.center[2])).toBe(true)
    }
    const ids = new Set(PLAY_ZONES.map((z) => z.id))
    for (const z of PARK_LIFE_ZONES) expect(ids.has(z.id), `${z.id} collides`).toBe(false)
    expect(read('src/world/veli/park/playZones.ts')).not.toMatch(/PARK_LIFE_ZONES/)
    // eslint-disable-next-line no-console
    console.log(
      `[contract] PARK_LIFE_ZONES: ${PARK_LIFE_ZONES.length} zones, ` +
        `${PARK_LIFE_ZONES.reduce((n, z) => n + z.capacity, 0)} heads at peak — NOT yet appended to PLAY_ZONES`,
    )
  })
})

describe('the arms, for the record', () => {
  it('covers both of them', () => {
    const inCanal = PARK_LIFE_SPOTS.filter((s) => s.z < CANAL_EDGE_Z + 20)
    const inWalkway = PARK_LIFE_SPOTS.filter((s) => s.z >= CANAL_EDGE_Z + 20)
    expect(inCanal.length).toBeGreaterThan(0)
    expect(inWalkway.length).toBeGreaterThan(0)
    expect(PARK_BOUNDS.south).toBeGreaterThan(WALKWAY_ARM_SOUTH - 1)
    expect(CANAL_ARM_EAST).toBeGreaterThan(CANAL_ARM_WEST)
    // eslint-disable-next-line no-console
    console.log(
      `[arms] canal arm ${inCanal.length} spots, walkway arm ${inWalkway.length} spots; ` +
        `edge margin ${EDGE_MARGIN} m`,
    )
  })
})
