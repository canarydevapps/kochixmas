/**
 * The boat landing's timber, merged into ONE vertex-coloured mesh: the quay
 * platform's planks and piles, the ghat (a broad flight of steps straight
 * down off the quay wall), the pontoon and its floats, rope rails on posts
 * along the open-water ends only, bollards and the sign's frame.
 * The sign's painted face is the landing's only other draw call
 * (`BoatTrips.tsx`).
 *
 * Built at world coordinates from `landingSite.ts`, so the mesh needs no
 * transform and cannot drift from what navigation walks on.
 */

import type { BufferGeometry } from 'three'
import { box, merge, tube, type Part } from '../jetty/jettyGeometry'
import {
  BOLLARD_R,
  GHAT_Z1,
  LANDING_BOLLARDS,
  LANDING_PONTOON_Y,
  LANDING_RAILS,
  LANDING_RAIL_HEIGHT,
  LANDING_SIGN,
  LANDING_SITE,
  LANDING_WATER_Y,
  PLATFORM_X0,
  PLATFORM_X1,
  PONTOON_X0,
  PONTOON_X1,
  PONTOON_Z0,
  PONTOON_Z1,
  STEM_Y,
  STEP_RISERS,
  STEP_RISER,
  STEP_TREAD,
  STEP_Z1,
  landingHeightAt,
  signPostOffsets,
} from './landingSite'

const TIMBER = ['#9a643a', '#8c5a33', '#a46d42'] as const
const BEAM = '#5e4029'
const PILE = '#4f3a2a'
const FLOAT = '#3a4046'
const ROPE = '#e2d3ac'
const POST = '#6b4a2e'
const BOLLARD = '#2b2d30'

const PLANK = 0.06
const PLANK_W = 0.22
const PLANK_GAP = 0.03

/** Deck surface y at a point on the landing (the land's 0 off it). */
function deckY(x: number, z: number): number {
  return landingHeightAt(x, z) ?? STEM_Y
}

export function buildLandingGeometry(): BufferGeometry {
  const parts: Part[] = []
  const bank = LANDING_SITE.bankZ

  /* --- quay platform: planks north-south over the water, piles at the edge --- */
  {
    const z0 = bank - 0.6
    const z1 = STEP_Z1
    const cz = (z0 + z1) / 2
    let k = 0
    for (let x = PLATFORM_X0 + PLANK_W / 2; x < PLATFORM_X1 - 0.05; x += PLANK_W + PLANK_GAP) {
      parts.push(box(PLANK_W, PLANK, z1 - z0, TIMBER[k++ % 3], x, STEM_Y - PLANK / 2, cz))
    }
    for (const x of [PLATFORM_X0 + 0.25, (PLATFORM_X0 + PLATFORM_X1) / 2, PLATFORM_X1 - 0.25]) {
      parts.push(box(0.16, 0.22, z1 - z0, BEAM, x, STEM_Y - PLANK - 0.11, cz))
    }
    for (let x = PLATFORM_X0 + 0.3; x <= PLATFORM_X1 - 0.29; x += (PLATFORM_X1 - PLATFORM_X0 - 0.6) / 2) {
      const top = STEM_Y - PLANK
      const foot = LANDING_WATER_Y - 2.2
      parts.push(tube(0.14, top - foot, PILE, x, (top + foot) / 2, z1 - 0.15, 0, 0, 0, 7))
    }
    // The fascia board along the seaward edge.
    parts.push(box(PLATFORM_X1 - PLATFORM_X0, 0.3, 0.08, BEAM, (PLATFORM_X0 + PLATFORM_X1) / 2, STEM_Y - 0.2, z1 + 0.04))
  }

  /* --- the ghat: broad treads straight down off the quay wall, full length --- */
  {
    const x0 = PONTOON_X0
    const x1 = PONTOON_X1
    const cx = (x0 + x1) / 2
    const w = x1 - x0
    // The cap over the quay wall's coping, flush with the land.
    parts.push(box(w, PLANK, 0.5, TIMBER[0], cx, STEM_Y - PLANK / 2, bank - 0.05))
    // Tread k at -k risers; the 10th is level with the pontoon's deck.
    for (let k = 1; k <= STEP_RISERS; k += 1) {
      const z = bank + (k - 0.5) * STEP_TREAD
      const y = STEM_Y - k * STEP_RISER
      parts.push(box(w, PLANK, STEP_TREAD + 0.02, TIMBER[k % 3], cx, y - PLANK / 2, z))
      // The riser board under the tread's back edge.
      parts.push(box(w, STEP_RISER, 0.04, BEAM, cx, y + STEP_RISER / 2 - PLANK, bank + (k - 1) * STEP_TREAD + 0.02))
    }
    // Strings at both ends and every 3.6 m, carrying the treads.
    const run = GHAT_Z1 - bank
    const fall = STEM_Y - LANDING_PONTOON_Y
    const len = Math.hypot(run, fall)
    const angle = Math.atan2(fall, run)
    const strings = Math.max(2, Math.round(w / 3.6) + 1)
    for (let i = 0; i < strings; i += 1) {
      const x = x0 + 0.08 + ((w - 0.16) * i) / (strings - 1)
      parts.push(box(0.1, 0.24, len, BEAM, x, (STEM_Y + LANDING_PONTOON_Y) / 2 - 0.2, (bank + GHAT_Z1) / 2, angle, 0, 0))
    }
  }

  /* --- pontoon: planks north-south from the ghat's foot, a frame, floats under --- */
  {
    const w = PONTOON_X1 - PONTOON_X0
    const d = PONTOON_Z1 - PONTOON_Z0
    const cx = (PONTOON_X0 + PONTOON_X1) / 2
    const cz = (PONTOON_Z0 + PONTOON_Z1) / 2
    const deckD = PONTOON_Z1 - GHAT_Z1
    const deckZ = (GHAT_Z1 + PONTOON_Z1) / 2
    let i = 0
    for (let x = PONTOON_X0 + PLANK_W / 2; x < PONTOON_X1 - 0.05; x += PLANK_W + PLANK_GAP) {
      parts.push(box(PLANK_W, PLANK, deckD, TIMBER[i++ % 3], x, LANDING_PONTOON_Y - PLANK / 2, deckZ))
    }
    const frameY = LANDING_PONTOON_Y - PLANK - 0.12
    parts.push(box(w, 0.24, 0.16, BEAM, cx, frameY, PONTOON_Z0 + 0.08))
    parts.push(box(w, 0.24, 0.16, BEAM, cx, frameY, PONTOON_Z1 - 0.08))
    parts.push(box(0.16, 0.24, d, BEAM, PONTOON_X0 + 0.08, frameY, cz))
    parts.push(box(0.16, 0.24, d, BEAM, PONTOON_X1 - 0.08, frameY, cz))
    // A rubbing strake along the face the boats lie against.
    parts.push(box(w, 0.2, 0.14, '#2f3236', cx, LANDING_PONTOON_Y - 0.32, PONTOON_Z1 + 0.07))
    // Floats: dark drums riding just at the waterline, in a row each side.
    const floatY = LANDING_WATER_Y + 0.12
    for (let x = PONTOON_X0 + 1.2; x <= PONTOON_X1 - 1.1; x += 2.4) {
      for (const z of [PONTOON_Z0 + 0.9, PONTOON_Z1 - 0.9]) {
        parts.push(box(1.9, 0.62, 1.3, FLOAT, x, floatY, z))
      }
    }
    // Guide piles at the two seaward corners, standing proud of the deck.
    for (const [x, z] of [
      [PONTOON_X0 - 0.2, PONTOON_Z1 + 0.2],
      [PONTOON_X1 + 0.2, PONTOON_Z1 + 0.2],
    ] as const) {
      const top = LANDING_PONTOON_Y + 1.6
      const foot = LANDING_WATER_Y - 2.5
      parts.push(tube(0.17, top - foot, PILE, x, (top + foot) / 2, z, 0, 0, 0, 7))
    }
  }

  /* --- rope rails on posts --- */
  for (const [ax, az, bx, bz] of LANDING_RAILS) {
    const len = Math.hypot(bx - ax, bz - az)
    const n = Math.max(1, Math.round(len / 1.6))
    const alongX = Math.abs(bx - ax) > Math.abs(bz - az)
    for (let i = 0; i <= n; i += 1) {
      const x = ax + ((bx - ax) * i) / n
      const z = az + ((bz - az) * i) / n
      const y = deckY(x, z)
      parts.push(box(0.1, LANDING_RAIL_HEIGHT + 0.05, 0.1, POST, x, y + LANDING_RAIL_HEIGHT / 2, z))
      if (i === n) continue
      // Two ropes per bay, following the treads down the ghat.
      const x1 = ax + ((bx - ax) * (i + 1)) / n
      const z1 = az + ((bz - az) * (i + 1)) / n
      const y1 = deckY(x1, z1)
      const bay = Math.hypot(x1 - x, z1 - z)
      for (const h of [LANDING_RAIL_HEIGHT - 0.08, LANDING_RAIL_HEIGHT * 0.5]) {
        const mx = (x + x1) / 2
        const mz = (z + z1) / 2
        const my = (y + y1) / 2 + h - 0.05
        const span = Math.hypot(bay, y1 - y)
        // A tube's axis is local y: lay it along the run, tilted with the deck.
        if (alongX) {
          const tilt = Math.atan2(y1 - y, x1 - x)
          parts.push(tube(0.025, span, ROPE, mx, my, mz, 0, 0, tilt - Math.PI / 2, 5))
        } else {
          // Rx(a) turns the tube's +y to (0, cos a, sin a): aim it down the run.
          parts.push(tube(0.025, span, ROPE, mx, my, mz, Math.atan2(z1 - z, y1 - y), 0, 0, 5))
        }
      }
    }
  }

  /* --- bollards --- */
  for (const [x, z] of LANDING_BOLLARDS) {
    const y = LANDING_PONTOON_Y
    parts.push(tube(BOLLARD_R, 0.42, BOLLARD, x, y + 0.21, z, 0, 0, 0, 10))
    parts.push(tube(BOLLARD_R + 0.05, 0.06, BOLLARD, x, y + 0.45, z, 0, 0, 0, 10))
  }

  /* --- the sign: two posts and a frame; the painted face is its own quad --- */
  {
    const s = LANDING_SIGN
    // Behind the face: against its normal (sin yaw, cos yaw).
    const bx = -Math.sin(s.yaw) * 0.06
    const bz = -Math.cos(s.yaw) * 0.06
    const postH = s.y + s.height / 2 + 0.1
    for (const [dx, dz] of signPostOffsets()) {
      parts.push(box(0.12, postH, 0.12, POST, s.x + dx + bx, postH / 2, s.z + dz + bz))
    }
    parts.push(box(s.width + 0.14, s.height + 0.14, 0.06, BEAM, s.x + bx, s.y, s.z + bz, 0, s.yaw, 0))
  }

  return merge(parts)
}

/** The painted board: the landing's name over the two routes. Null outside a browser. */
export function landingSignCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 176
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#123f4a'
  ctx.fillRect(0, 0, 512, 176)
  ctx.strokeStyle = '#ffd98a'
  ctx.globalAlpha = 0.6
  ctx.lineWidth = 5
  ctx.strokeRect(9, 9, 494, 158)
  ctx.globalAlpha = 1
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#ffeec6'
  ctx.font = '700 52px "Segoe UI", "Noto Sans", sans-serif'
  ctx.fillText(LANDING_SIGN.title, 256, 54, 470)
  ctx.font = '600 30px "Segoe UI", "Noto Sans", sans-serif'
  ctx.fillStyle = '#cfe9ef'
  ctx.fillText(LANDING_SIGN.lines[0], 256, 108, 470)
  ctx.fillText(LANDING_SIGN.lines[1], 256, 144, 470)
  return canvas
}
