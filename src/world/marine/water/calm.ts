/**
 * Calm water at the floating pontoons.
 *
 * The pontoons are static meshes 0.85 m over still water. The sea swell must
 * not heave visibly against them, so around each one it fades to nothing.
 * Positions are fixed site data, so they are baked into the shader as
 * constants: no uniforms, nothing to recompile.
 */

import { GANGWAY_FOOT_T, PONTOON_S0, PONTOON_S1, PONTOON_WIDTH, fromJettyFrame } from '../jetty/jettySite'
import {
  PONTOON_S0 as WM_PONTOON_S0,
  PONTOON_S1 as WM_PONTOON_S1,
  PONTOON_T0 as WM_PONTOON_T0,
  PONTOON_T1 as WM_PONTOON_T1,
  fromWaterMetroFrame,
} from '../watermetro/waterMetroSite'
import { FERRY_LANDING_BERTH } from '../watermetro/ferryTimetable'
import { LANDING_SITE } from '../trips/landingSite'

import { LUXURY_CALM } from '../yacht/yachtSite'

export type CalmZone = { x: number; z: number; r: number; fade: number }

/** Mirrors jettySite's private GANGWAY_FOOT_T. */
const JETTY_PONTOON_T = GANGWAY_FOOT_T - PONTOON_WIDTH / 2

function zones(): CalmZone[] {
  const jetty = fromJettyFrame((PONTOON_S0 + PONTOON_S1) / 2, JETTY_PONTOON_T)
  const metro = fromWaterMetroFrame(
    (WM_PONTOON_S0 + WM_PONTOON_S1) / 2,
    (WM_PONTOON_T0 + WM_PONTOON_T1) / 2,
  )
  return [
    { x: jetty[0], z: jetty[1], r: (PONTOON_S1 - PONTOON_S0) / 2 + 4, fade: 14 },
    { x: metro[0], z: metro[1], r: (WM_PONTOON_T1 - WM_PONTOON_T0) / 2 + 4, fade: 14 },
    // The boats' berth at the Pappanji landing in F7 (`marine/trips`): between
    // the pontoon's face and the ferry's hull, the same radius as the terminal's.
    {
      x: FERRY_LANDING_BERTH.x,
      z: (FERRY_LANDING_BERTH.z + LANDING_SITE.faceZ) / 2,
      r: (WM_PONTOON_T1 - WM_PONTOON_T0) / 2 + 4,
      fade: 14,
    },
    // The luxury yachts' berths and moorings beside the jetty head.
    { ...LUXURY_CALM },
  ]
}

export const CALM_ZONES: readonly CalmZone[] = zones()

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1)
  return t * t * (3 - 2 * t)
}

/** 0 at a pontoon, 1 in free water. Matches `calmGlsl` exactly. */
export function calmFactor(x: number, z: number): number {
  let c = 1
  for (const zone of CALM_ZONES) {
    c *= smooth(zone.r, zone.r + zone.fade, Math.hypot(x - zone.x, z - zone.z))
  }
  return c
}

const f = (n: number) => n.toFixed(6)

export function calmGlsl(): string {
  return /* glsl */ `
    // GENERATED from CALM_ZONES in calm.ts -- do not hand-edit.
    float canaryCalm(vec2 p) {
      float c = 1.0;
${CALM_ZONES.map(
  (z) =>
    `      c *= smoothstep(${f(z.r)}, ${f(z.r + z.fade)}, distance(p, vec2(${f(z.x)}, ${f(z.z)})));`,
).join('\n')}
      return c;
    }
  `
}
