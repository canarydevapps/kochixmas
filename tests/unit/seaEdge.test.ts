/**
 * "It looks like you can walk straight into the sea": walk at the sea from
 * every stretch of sea-facing edge and check the player is stopped at it.
 *
 * What stops them is already in navigation, and this pins it: the promenade's
 * sea-wall railing (`festivalSolids`, gapped only at the piers), a 'shore'
 * wall along every water ring inside the play bounds, and `groundAt`, which
 * calls nothing standable that is over water and not a pier deck. The piers
 * themselves stay walkable, and the Party Side beach and the Thoppumpady
 * landings are left to their own modules (they will want the player at the
 * water there), so those stretches are skipped.
 */
import { describe, expect, it } from 'vitest'
import { createPlayerMove, getPlayerNav, PLAYER_RADIUS } from '../../src/world/navigation/playerNav'
import { inWater, PLAY_BOUNDS } from '../../src/world/navigation/festivalSolids'
import { inJettyFootprint, jettyHeightAt } from '../../src/world/marine/jetty/jettySite'
import { inWaterMetroFootprint, waterMetroHeightAt } from '../../src/world/marine/watermetro/waterMetroSite'
import { inSharedGap, naturalShoreRuns, walkwayKerb } from '../../src/world/marine/breakwater/breakwaterPlan'
import { buildRibbon, WALKWAY_WIDTH } from '../../src/world/marine/walkway/paving'
import { WALKWAY } from '../../src/world/marine/composition'

const SPRINT = 5.4 / 60

type Probe = { x: number; z: number; ox: number; oz: number; label: string }

function nearPier(x: number, z: number): boolean {
  return inJettyFootprint(x, z, 8) || inWaterMetroFootprint(x, z, 8)
}

function probes(): Probe[] {
  const out: Probe[] = []
  const ribbon = buildRibbon(WALKWAY, WALKWAY_WIDTH, 1.1)
  const kerb = walkwayKerb()
  for (let i = 0; i < ribbon.stations.length; i += 3) {
    const st = ribbon.stations[i]
    const [kx, kz] = kerb[i]
    const len = Math.hypot(kx - st.x, kz - st.z) || 1
    const ox = (kx - st.x) / len
    const oz = (kz - st.z) / len
    if (nearPier(kx, kz) || inSharedGap(kx, kz, 4)) continue
    // Start on the paving, 1.5 m in from the kerb, clear of the lamps.
    out.push({ x: kx - ox * 1.5, z: kz - oz * 1.5, ox, oz, label: `kerb ${kx.toFixed(1)},${kz.toFixed(1)}` })
  }
  for (const run of naturalShoreRuns()) {
    for (let k = 0; k < run.points.length; k += 6) {
      const p = run.points[k]
      if (nearPier(p.x, p.z) || inSharedGap(p.x, p.z, 4)) continue
      if (p.x < PLAY_BOUNDS.minX || p.x > PLAY_BOUNDS.maxX || p.z < PLAY_BOUNDS.minZ || p.z > PLAY_BOUNDS.maxZ) continue
      out.push({ x: p.x - p.wx * 2, z: p.z - p.wz * 2, ox: p.wx, oz: p.wz, label: `shore ${p.x.toFixed(1)},${p.z.toFixed(1)}` })
    }
  }
  return out
}

describe('the sea edge', () => {
  const nav = getPlayerNav()

  it('stops a sprinting player at every sea-facing edge, piers aside', () => {
    const list = probes()
    let walked = 0
    let shores = 0
    const move = createPlayerMove()
    for (const pr of list) {
      if (!nav.canStand(pr.x, pr.z, PLAYER_RADIUS)) continue // a lamp, a bench, a fence post
      walked += 1
      if (pr.label.startsWith('shore')) shores += 1
      let x = pr.x
      let z = pr.z
      for (let frame = 0; frame < 120; frame += 1) {
        nav.move(x, z, pr.ox * SPRINT, pr.oz * SPRINT, PLAYER_RADIUS, move)
        x = move.x
        z = move.z
      }
      const onPier = jettyHeightAt(x, z) !== null || waterMetroHeightAt(x, z) !== null
      expect(inWater(x, z) && !onPier, `${pr.label}: ended in the sea at ${x.toFixed(2)},${z.toFixed(2)}`).toBe(false)
      // And it did not get far: 2 seconds at a sprint is 10.8 m.
      const out = (x - pr.x) * pr.ox + (z - pr.z) * pr.oz
      expect(out, pr.label).toBeLessThan(2.5)
    }
    expect(walked).toBeGreaterThan(60)
    // West of the frontage, the bridge apron and Party Side's east shore.
    expect(shores).toBeGreaterThan(20)
  })

  it('still lets the player walk out onto the piers', () => {
    // Somewhere on each pier's deck is standable ground.
    let jetty = false
    let metro = false
    for (let x = 40; x <= 110 && !(jetty && metro); x += 0.5) {
      for (let z = -130; z <= 0 && !(jetty && metro); z += 0.5) {
        if (!jetty && jettyHeightAt(x, z) !== null && inWater(x, z) && nav.canStand(x, z)) jetty = true
        if (!metro && waterMetroHeightAt(x, z) !== null && inWater(x, z) && nav.canStand(x, z)) metro = true
      }
    }
    expect(jetty).toBe(true)
    expect(metro).toBe(true)
  })
})
