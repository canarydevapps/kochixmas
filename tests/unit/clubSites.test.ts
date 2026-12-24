/**
 * EVERY CLUB EFFIGY STANDS ON DRY LAND.
 *
 * Reported 2026-12-24: three of the eight `CLUB_SITES` were on the old
 * channel's bank, and the canal rebuild (bd1abd5) put them in the water at
 * world z -166..-170. `clubEffigies.tsx` stands each effigy 5-9 m off its site
 * in a random direction, so every site needs a disc of that radius (plus a
 * body) of dry, fenced ground with nothing solid in it, and clear of the other
 * things that stand on the ground.
 */
import { describe, expect, it } from 'vitest'
import { buildFestivalSolids, veliToWorld, type Solid } from '../../src/world/navigation/festivalSolids'
import { overWater, fencedLandAt } from '../../src/world/fence/plan'
import { onLand } from '../../src/world/city/extent'
import { BRIDGE } from '../../src/world/marine/composition'
import { CLUB_SITES, PAPPANJI_SITE, siteWorldPosition } from '../../src/world/stage/site'
import { PAPPANJI_KEEP_OUT_RADIUS } from '../../src/world/stage/audienceZones'
import { STAR_SPOTS } from '../../src/world/starhunt/spots'
import { PHOTO_SPOTS } from '../../src/world/photospots/sites'
import { WISH_BOX } from '../../src/world/activities/sites'

/** Furthest an effigy stands from its site (9 m) plus an effigy's own reach. */
const DISC = 10.5

const solids = buildFestivalSolids()
const sites = CLUB_SITES.map((p) => veliToWorld(p[0], p[1]))

function penetration(s: Solid, x: number, z: number, radius: number): number {
  if (s.kind === 'circle') return Math.max(0, s.r + radius - Math.hypot(x - s.x, z - s.z))
  if (s.kind === 'capsule') {
    const ex = s.bx - s.ax
    const ez = s.bz - s.az
    const len2 = ex * ex + ez * ez
    let t = len2 > 0 ? ((x - s.ax) * ex + (z - s.az) * ez) / len2 : 0
    t = Math.max(0, Math.min(1, t))
    return Math.max(0, s.r + radius - Math.hypot(x - (s.ax + ex * t), z - (s.az + ez * t)))
  }
  const rx = x - s.x
  const rz = z - s.z
  const lu = rx * s.cu + rz * s.su
  const lv = -rx * s.su + rz * s.cu
  const du = Math.max(0, Math.abs(lu) - s.hu)
  const dv = Math.max(0, Math.abs(lv) - s.hv)
  if (du === 0 && dv === 0) return radius
  return Math.max(0, radius - Math.hypot(du, dv))
}

/** Points over the disc: centre, half radius and rim, every 15 degrees. */
function disc(cx: number, cz: number): (readonly [number, number])[] {
  const out: (readonly [number, number])[] = [[cx, cz]]
  for (let a = 0; a < 24; a++) {
    for (const r of [DISC / 2, DISC]) {
      out.push([cx + Math.cos((a / 24) * Math.PI * 2) * r, cz + Math.sin((a / 24) * Math.PI * 2) * r])
    }
  }
  return out
}

describe('club effigy sites', () => {
  it('agree with siteWorldPosition (the Veli mount)', () => {
    CLUB_SITES.forEach((p, i) => {
      const w = siteWorldPosition(p)
      expect(Math.hypot(w[0] - sites[i][0], w[1] - sites[i][1])).toBeLessThan(1e-6)
    })
  })

  it('have their whole disc on dry land, inside one fence', () => {
    const bad: string[] = []
    sites.forEach(([cx, cz], i) => {
      const land = fencedLandAt(cx, cz)
      if (!land) bad.push(`site ${i} (${cx}, ${cz}) is outside both fences`)
      for (const [x, z] of disc(cx, cz)) {
        if (overWater(x, z) || !onLand(x, z) || fencedLandAt(x, z) !== land) {
          bad.push(`site ${i} (${cx}, ${cz}) reaches (${x.toFixed(1)}, ${z.toFixed(1)})`)
          break
        }
      }
    })
    expect(bad).toEqual([])
  })

  it('have nothing solid within reach (stage, stalls, park, bridge, fence, shore)', () => {
    const bad: string[] = []
    sites.forEach(([cx, cz], i) => {
      for (const s of solids) {
        if (penetration(s, cx, cz, DISC + 0.5) > 0) bad.push(`site ${i} (${cx}, ${cz}) hits ${s.tag}`)
      }
    })
    expect([...new Set(bad)]).toEqual([])
  })

  it('keep clear of the big effigy, the bridge, the stars, the photo spots and the wish box', () => {
    const [ex, ez] = siteWorldPosition(PAPPANJI_SITE)
    for (const [cx, cz] of sites) {
      expect(Math.hypot(cx - ex, cz - ez)).toBeGreaterThan(PAPPANJI_KEEP_OUT_RADIUS + DISC)
      expect(Math.abs(cx - BRIDGE[0])).toBeGreaterThan(25)
      for (const star of STAR_SPOTS) expect(Math.hypot(cx - star.x, cz - star.z), star.id).toBeGreaterThan(DISC + 2)
      for (const p of PHOTO_SPOTS) expect(Math.hypot(cx - p.x, cz - p.z), p.id).toBeGreaterThan(DISC + 3)
      expect(Math.hypot(cx - WISH_BOX.x, cz - WISH_BOX.z)).toBeGreaterThan(DISC + 3)
    }
  })

  it('stay spread out, as eight separate clubs', () => {
    for (let i = 0; i < sites.length; i++) {
      for (let j = i + 1; j < sites.length; j++) {
        const d = Math.hypot(sites[i][0] - sites[j][0], sites[i][1] - sites[j][1])
        expect(d, `${i}-${j}`).toBeGreaterThan(2 * DISC)
      }
    }
  })
})
