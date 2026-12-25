/**
 * Builds a night market out of a list of pitches.
 *
 * Everything static — poles, tarpaulins, counters, worktops, the stock, the gas
 * rings, the kadais, the brazier, the urns, the glass racks, the freezer
 * chests, the push carts, the van, the festoon wire — is baked into ONE
 * vertex-coloured geometry. Everything that glows — bulbs, gas flames, charcoal
 * embers, steam — is one point cloud with a kind per point. Everything that
 * moves — balloons, people — is handled by the component.
 *
 * NOT ONE THREE.JS LIGHT. The scene already carries an ambient, a hemisphere
 * and a shadow-casting directional, and sixty point lights round a field is not
 * something a mid-range Android will render. The warmth is faked three ways,
 * all of them measured rather than guessed:
 *
 *   1. emissive point sprites for every bulb, flame and ember;
 *   2. an additive ground quad under each pitch — the pool of light a bulb
 *      string actually throws on dust;
 *   3. an additive card across the stall mouth, which is the glow you read as
 *      "that stall is lit" from thirty metres.
 *
 * There is no DOM in this file, so the whole bake runs under Node and the
 * triangle counts, bounds and clearances below are asserted there rather than
 * eyeballed.
 */

import { Color, Vector3 } from 'three'
import { EVENT } from '../../event'
import { createRng } from '../layout'
import { createBaker } from './meshBake'
import {
  PROP,
  RUN_PITCH,
  STALL_DEPTH,
  STALL_HEIGHT,
  POLE_EMBED,
  STALL_STATIONS,
  STALL_WIDTH,
  TARP_APEX,
  VENDOR_STAND_OUT,
  BACK_SHEET_OUT,
  BACK_SHEET_TOP,
  runBackSeams,
  stallBasis,
  type StallKind,
  type StallSite,
} from './stallLayout'
import type { SignBoard, SignRequest } from './signAtlas'

/* ------------------------------------------------------------------ paint */

const TARP_COLORS = ['#2f6fa8', '#d2691e', '#2f8a5a', '#c7c2b4', '#8d3a3a'] as const
const COUNTER_COLORS = ['#7a5a35', '#6b4a2a', '#8a6a44'] as const
const WARM_BULB = '#ffcf8a'
const COLOUR_BULBS = ['#ff5a3c', '#3cff9a', '#3c9aff', '#ff3cc8'] as const
const STEEL = '#9aa0a6'
const BRASS = '#b58a3c'
/*
 * THE FOUR DARK PAINTS, AND WHY THEY ARE NOT AS DARK AS THEY LOOK.
 *
 * Measured through daylight.ts's night keyframe, ACES filmic and the project's
 * own night grade, the obvious choices for these parts resolved to:
 *
 *   festoon flex    #141418  ->  0.0% display luminance
 *   van glazing     #15181c  ->  0.0%
 *   toy pegboard    #1d2130  ->  0.2%
 *   iron / tyre     #2a2a2e  ->  1.1%
 *
 * against the 4% this project has settled on as the line below which a surface
 * reads as black. A cast-iron brazier at 1.1% is not a dark object in a lit
 * market, it is a hole in the frame, and "the world reads as black" is the
 * oldest complaint on this project. Every one of them is lifted to clear 4%
 * with room to spare; the values in the comments are what the check prints.
 */
/** Cast iron, burners, tyres. 8.2% at night. */
const IRON = '#45454c'
/** Festoon flex: dusty PVC, not black rubber. 8.7%. */
const DARK_WIRE = '#4a463c'
/** Van glazing and the hatch surround. 8.4%. */
const GLAZING = '#3f4856'
/** The toy stall's pegboard. 10.6%. */
const PEGBOARD = '#474e62'
const FLAME_BLUE = '#5ab4ff'
const EMBER = '#ff6a1c'
const STEAM_WHITE = '#e8ecf2'
const SMOKE_GREY = '#8d8d92'


/** Goods colours by trade — snack packets, cups, cones, caps, cobs. */
const GOODS_COLORS: Record<StallKind, readonly string[]> = {
  tea: ['#d9d2c4', '#8a6a44', '#b5342a'],
  snacks: ['#e8b23c', '#d2541f', '#f2e4c0', '#8c3b1f'],
  icecream: ['#f6f1e3', '#f4a6c0', '#8a5a3a'],
  softy: ['#fbf4e4', '#7a4a2c', '#f2a7bd'],
  kulfi: ['#eadcab', '#f6b64a', '#ef9fb4'],
  balloons: ['#ff3d5f', '#ffd23c', '#2fa8d6', '#36c26b', '#b45bd6'],
  toys: ['#ff2f5f', '#2fd6ff', '#ffd23c', '#7a3dff'],
  'santa-caps': ['#c7211f', '#f4f1e6'],
  cottoncandy: ['#ff9ec4', '#f4f1e6'],
  corn: ['#e8c23c', '#5a7a35'],
}

/* ----------------------------------------------------------------- lights */

/** Point-cloud kinds. The shader branches on these. */
export const LIGHT = {
  /** A bare mains bulb on a festoon: hums at twice mains, some are duds. */
  bulb: 0,
  /** A gas ring: fast blue flicker, no dud, never off. */
  flame: 1,
  /** Charcoal: a slow breath, hot core. */
  ember: 2,
  /** Steam or smoke: rises, swells and fades. Not emissive so much as lit. */
  steam: 3,
} as const

/**
 * SPRITE RADIUS IN METRES, and this is the single biggest change at eye level.
 *
 * The old festoon sized its sprites as `size * 300 / distance`, which is not a
 * size at all — it is pixels at an arbitrary scale. At 3 m from a counter that
 * put a 150 px blob on screen for a 40 mm bulb: measured through a 75-degree
 * field on a 1080-line display, a 480 mm bulb. Looked fine from a helicopter,
 * absurd from the pavement, and it is exactly the "built to be seen from the
 * air" problem.
 *
 * These are now real radii in metres and the shader divides by view depth
 * against a pixel scale the component feeds it from the live camera, so a bulb
 * is a bulb at 2 m and still a visible speck at 40 m.
 */
const SIZE = {
  bulb: 0.085,
  bulbBig: 0.1,
  toyLed: 0.055,
  flame: 0.05,
  ember: 0.035,
  steam: 0.16,
} as const

export type LightCloud = {
  positions: Float32Array
  seeds: Float32Array
  sizes: Float32Array
  tints: Float32Array
  kinds: Float32Array
  count: number
  centre: [number, number, number]
  radius: number
}

/* ------------------------------------------------------------------ parts */

export type BalloonInstance = {
  anchor: Vector3
  radius: number
  offset: Vector3
  phase: number
}

/** An additive quad: a pool of light on the ground, or a glow across a mouth. */
export type GlowQuad = {
  position: readonly [number, number, number]
  yaw: number
  /** True for the ground pool, which lies flat. */
  flat: boolean
  width: number
  height: number
  tint: readonly [number, number, number]
  strength: number
}

/** A person at a stall, resolved into world metres by the builder. */
export type PersonSpec = {
  stall: number
  x: number
  z: number
  yaw: number
  /** Phase offset so no two people are in step. */
  phase: number
  palette: number
  station: number
}

export type StallBuild = {
  /** Baked static mesh: one draw call for the whole market. */
  geometry: ReturnType<ReturnType<typeof createBaker>['finish']>
  triangles: number
  lights: LightCloud
  balloons: BalloonInstance[]
  glows: GlowQuad[]
  boards: SignBoard[]
  signRequests: readonly SignRequest[]
  vendors: PersonSpec[]
  customers: PersonSpec[]
  /** Per stall, for anybody who wants to keep a crowd out of the pitches. */
  keepOut: { x: number; z: number; radius: number }[]
}

/* ------------------------------------------------------------------ signs */

/**
 * The boards, as they are actually painted in Kerala: the trade in Malayalam
 * over the English, enamel on ply, a border a shade of the lettering.
 *
 * Plain lettering only. No logo, mark or brand styling is reproduced.
 */
const BOARDS: readonly (SignRequest & { kinds: readonly StallKind[] })[] = [
  { line1: 'ചായ', line2: 'CHAYA  ·  SULAIMANI', board: '#0f5a3c', ink: '#f6ecc8', kinds: ['tea'] },
  { line1: 'പഴം പൊരി', line2: 'BANANA FRITTER  ·  HOT', board: '#b53a22', ink: '#f8eedb', kinds: ['snacks'] },
  { line1: 'കപ്പ & മീൻ കറി', line2: 'KAPPA  ·  FISH CURRY', board: '#1d4b7a', ink: '#f3eddc', kinds: ['snacks'] },
  { line1: 'ചുട്ട ചോളം', line2: 'GRILLED CORN', board: '#6a4a16', ink: '#ffe9a8', kinds: ['corn'] },
  { line1: 'ഐസ് ക്രീം', line2: 'ICE CREAM  ·  CONES', board: '#f0e4cf', ink: '#b5342a', kinds: ['icecream'] },
  { line1: 'ബലൂൺ', line2: 'BALLOONS', board: '#c2286a', ink: '#fff0d8', kinds: ['balloons'] },
  { line1: 'കളിപ്പാട്ടം', line2: 'LIGHT TOYS', board: '#2d2a6b', ink: '#9ff0ff', kinds: ['toys'] },
  { line1: 'പഞ്ഞി മിഠായി', line2: 'COTTON CANDY', board: '#e0a0bc', ink: '#5a1f36', kinds: ['cottoncandy'] },
  { line1: 'ക്രിസ്മസ് തൊപ്പി', line2: 'SANTA CAPS', board: '#9a1f1b', ink: '#f8f4e8', kinds: ['santa-caps'] },
  // The two newer ice cream trades, each with its own board so you can tell
  // from across the lane which counter has the softy and which the kulfi.
  { line1: 'സോഫ്റ്റി', line2: 'SOFTY  ·  SUNDAE', board: '#1f6fa8', ink: '#fff6e0', kinds: ['softy'] },
  { line1: 'കുൽഫി & ഫലൂദ', line2: 'KULFI  ·  FALOODA', board: '#f2b02a', ink: '#5a1f12', kinds: ['kulfi'] },
  { line1: 'ഹാപ്പി ന്യൂ ഇയർ', line2: `HAPPY NEW YEAR  ${EVENT.year}`, board: '#1b1f3a', ink: '#ffd98a', kinds: [] },
]

/** Every board the market needs, once, for one atlas. */
export const STALL_SIGN_REQUESTS: readonly SignRequest[] = BOARDS.map(
  ({ line1, line2, board, ink }) => ({ line1, line2, board, ink }),
)

/** The festive board, used on the end pitch of every run. */
const NEW_YEAR_BOARD = BOARDS.length - 1

function boardFor(kind: StallKind, variant: number): number {
  const matches: number[] = []
  BOARDS.forEach((board, i) => {
    if (board.kinds.includes(kind)) matches.push(i)
  })
  if (matches.length === 0) return NEW_YEAR_BOARD
  return matches[variant % matches.length]
}

/* ------------------------------------------------------------------ build */

const from = new Vector3()
const to = new Vector3()

export function buildStalls(sites: readonly StallSite[], seed = 3112): StallBuild {
  // A stream of its own, so adding a pitch does not reshuffle the layout.
  const rng = createRng((seed ^ 0x5bf03635) >>> 0)
  const baker = createBaker(24000)
  const colour = new Color()
  const hw = STALL_WIDTH / 2
  const hd = STALL_DEPTH / 2

  const balloons: BalloonInstance[] = []
  const glows: GlowQuad[] = []
  const boards: SignBoard[] = []
  const vendors: PersonSpec[] = []
  const customers: PersonSpec[] = []
  const keepOut: { x: number; z: number; radius: number }[] = []
  /** Each pitch's tarpaulin colour, for the back seam strung to its neighbour. */
  const tarpOf: string[] = []

  // Lights. Capacity is generous and the tail is trimmed at the end.
  const capacity = sites.length * 64 + 64
  const positions = new Float32Array(capacity * 3)
  const seeds = new Float32Array(capacity)
  const sizes = new Float32Array(capacity)
  const tints = new Float32Array(capacity * 3)
  const kinds = new Float32Array(capacity)
  let lightCursor = 0
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity

  const addLight = (
    x: number,
    y: number,
    z: number,
    size: number,
    hex: string,
    kind: number,
  ) => {
    if (lightCursor >= capacity) return
    positions[lightCursor * 3] = x
    positions[lightCursor * 3 + 1] = y
    positions[lightCursor * 3 + 2] = z
    seeds[lightCursor] = rng()
    sizes[lightCursor] = size
    colour.set(hex)
    tints[lightCursor * 3] = colour.r
    tints[lightCursor * 3 + 1] = colour.g
    tints[lightCursor * 3 + 2] = colour.b
    kinds[lightCursor] = kind
    lightCursor++
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }

  sites.forEach((site, index) => {
    const b = stallBasis(site.yaw)
    keepOut.push({
      x: site.position.x,
      z: site.position.z,
      radius: site.van ? Math.hypot(2.4, 1.1) : Math.hypot(hw, hd),
    })

    /** A point in this stall's frame, as world metres. */
    const at = (along: number, up: number, out: number): [number, number, number] => [
      site.position.x + b.rightX * along + b.forwardX * out,
      up,
      site.position.z + b.rightZ * along + b.forwardZ * out,
    ]
    const vec = (along: number, up: number, out: number, target: Vector3): Vector3 => {
      const p = at(along, up, out)
      return target.set(p[0], p[1], p[2])
    }
    const panel = (
      along: number,
      up: number,
      out: number,
      size: readonly [number, number, number],
      pitch: number,
      hex: string,
    ) => {
      baker.box(at(along, up, out), site.yaw, pitch, size, colour.set(hex))
    }
    const disc = (
      along: number,
      up: number,
      out: number,
      radius: number,
      thickness: number,
      hex: string,
      segments = 10,
    ) => {
      baker.disc(at(along, up, out), radius, thickness, colour.set(hex), segments)
    }
    const pole = (
      along0: number,
      up0: number,
      out0: number,
      along1: number,
      up1: number,
      out1: number,
      radius: number,
      hex: string,
      segments = 5,
    ) => {
      baker.tube(
        vec(along0, up0, out0, from),
        vec(along1, up1, out1, to),
        radius,
        colour.set(hex),
        segments,
      )
    }

    if (site.van) {
      buildVan(
        { site, index, at, panel, disc, addLight, glows, boards, vendors, customers, rng },
      )
      return
    }

    /* ---- the frame: four leaning eucalyptus poles and their rails -------- */
    const poleHex = `#${colour
      .setHSL(0.1, 0.22, 0.42 + rng() * 0.12)
      .getHexString()}`
    const lean: readonly (readonly [number, number, number])[] = [
      [-hw, -hd, 0.05],
      [hw, -hd, -0.04],
      [-hw, hd, -0.03],
      [hw, hd, 0.06],
    ]
    for (const [along, out, tilt] of lean) {
      pole(along, -POLE_EMBED, out, along + tilt, STALL_HEIGHT, out - tilt * 0.5, 0.045, poleHex)
    }
    pole(-hw, STALL_HEIGHT, -hd, hw, STALL_HEIGHT, -hd, 0.036, poleHex)
    pole(-hw, STALL_HEIGHT, hd, hw, STALL_HEIGHT, hd, 0.036, poleHex)
    pole(-hw, STALL_HEIGHT, -hd, -hw, STALL_HEIGHT, hd, 0.036, poleHex)
    pole(hw, STALL_HEIGHT, -hd, hw, STALL_HEIGHT, hd, 0.036, poleHex)
    pole(-hw, TARP_APEX, 0, hw, TARP_APEX, 0, 0.032, poleHex)
    pole(-hw, STALL_HEIGHT, -hd, -hw, TARP_APEX, 0, 0.027, poleHex)
    pole(hw, STALL_HEIGHT, -hd, hw, TARP_APEX, 0, 0.027, poleHex)
    pole(-hw, 0.45, hd - 0.1, hw, 0.45, hd - 0.1, 0.03, poleHex)

    /* ---- tarpaulin: two sheets meeting at the ridge ---------------------- */
    const slope = Math.atan2(TARP_APEX - STALL_HEIGHT, hd)
    const tarpHex = TARP_COLORS[Math.floor(rng() * TARP_COLORS.length)]
    const sheet: readonly [number, number, number] = [
      /*
       * 2.80 m over a 2.60 m frame on a 3.20 m pitch: a 100 mm overhang each
       * side and 400 mm of sky between neighbours on a straight run.
       *
       * It was 3.10 m, which clears on a straight run by 100 mm and does NOT
       * clear on the ring: consecutive pitches there are turned 10.5 degrees
       * from each other, so the corners swing into the neighbour and two 45 mm
       * sheets interpenetrate along the seam. Measured by SAT over the real
       * rotated rectangles: thirteen overlapping pairs at 3.10 m, none at 2.80.
       */
      STALL_WIDTH + 0.2,
      0.045,
      hd / Math.cos(slope) + 0.3,
    ]
    panel(0, (TARP_APEX + STALL_HEIGHT) / 2, hd / 2, sheet, slope, tarpHex)
    panel(0, (TARP_APEX + STALL_HEIGHT) / 2, -hd / 2, sheet, -slope, tarpHex)

    /* ---- counter, worktop, back shelf ------------------------------------ */
    const counterHex = COUNTER_COLORS[Math.floor(rng() * COUNTER_COLORS.length)]
    panel(0, 0.47, hd - 0.08, [STALL_WIDTH, 0.9, 0.05], 0, counterHex)
    panel(0, 0.93, hd - 0.4, [STALL_WIDTH, 0.06, 0.66], 0, counterHex)
    panel(0, 1.44, -hd + 0.14, [STALL_WIDTH, 0.05, 0.4], 0, counterHex)
    /*
     * The BACK SHEET: tarpaulin laced along the back poles up to the shelf.
     * Without it the back of every pitch was an open frame -- you looked
     * straight through to the vendor's legs and the underside of the worktop,
     * and the market read as unfinished from everywhere outside the ring. No
     * rng: the stream is shared with the people and must not shift.
     */
    panel(
      0,
      (BACK_SHEET_TOP + 0.03) / 2,
      BACK_SHEET_OUT,
      [STALL_WIDTH + 0.04, BACK_SHEET_TOP - 0.03, 0.02],
      0,
      tarpHex,
    )
    tarpOf[index] = tarpHex

    /* ---- stock on the counter and the shelf ------------------------------ */
    const palette = GOODS_COLORS[site.kind]
    const items = 5 + Math.floor(rng() * 4)
    for (let g = 0; g < items; g++) {
      const onShelf = rng() > 0.55
      const size = 0.11 + rng() * 0.14
      panel(
        (rng() - 0.5) * (STALL_WIDTH - 0.5),
        (onShelf ? 1.49 : 0.96) + size / 2,
        onShelf ? -hd + 0.16 : hd - 0.62 + (rng() - 0.5) * 0.2,
        [size * (1.1 + rng() * 0.6), size * (site.kind === 'santa-caps' ? 0.7 : 1.3), size],
        0,
        palette[Math.floor(rng() * palette.length)],
      )
    }

    /* ---- the working kit: what the vendor's hands are actually on -------- */
    buildTradeKit(site, panel, pole, addLight, at, rng)

    /* ---- push cart, only where there is open ground beside the pitch ------ */
    // Only the original ice cream trade parks a cart: softy and kulfi stalls
    // took over pitches that never had one, and a new cart would stand in a
    // walking lane (maidan.test.ts).
    if (site.cartSide !== 0 && (site.kind === 'icecream' || site.kind === 'cottoncandy')) {
      // Parked clear of the neighbouring frame: half a pitch out plus a metre.
      const along = site.cartSide * (RUN_PITCH / 2 + 0.95)
      panel(along, 0.72, 0.55, [1.15, 0.62, 0.72], 0, site.kind === 'icecream' ? '#e8e2d4' : '#f0a8c4')
      panel(along, 1.06, 0.55, [1.2, 0.06, 0.78], 0, '#8a5a3a')
      pole(along, 1.06, 0.55, along, 1.84, 0.55, 0.022, STEEL)
      panel(along, 1.88, 0.55, [1.42, 0.05, 1.42], 0, '#c7211f')
      disc(along - 0.44, 0.3, 0.55, 0.3, 0.07, IRON)
      disc(along + 0.44, 0.3, 0.55, 0.3, 0.07, IRON)
      for (let g = 0; g < 4; g++) {
        addLight(...at(along - 0.5 + g * 0.33, 1.82, 0.55), SIZE.bulb, WARM_BULB, LIGHT.bulb)
      }
    }

    /* ---- balloons, tied to the corner pole ------------------------------- */
    if (site.kind === 'balloons') {
      const anchorPoint = at(hw - 0.1, STALL_HEIGHT, hd - 0.1)
      const anchor = new Vector3(anchorPoint[0], anchorPoint[1], anchorPoint[2])
      for (let n = 0; n < 14; n++) {
        const a = rng() * Math.PI * 2
        const r = 0.12 + rng() * 0.4
        balloons.push({
          anchor,
          radius: 0.15 + rng() * 0.06,
          offset: new Vector3(Math.cos(a) * r, 0.55 + rng() * 0.45, Math.sin(a) * r),
          phase: rng() * Math.PI * 2,
        })
      }
      /*
       * The helium bottle, strapped to the back pole. Its base is set 20 mm
       * INTO the ground rather than flush: the terrain fills now sit at exactly
       * y = 0 with polygonOffset holding them apart, so a cap coplanar with
       * that plane z-fights with it. Measured -- this cap and the van's four
       * tyres were the only 168 vertices of the whole market within a
       * millimetre of the plane, and the Node check now asserts there are none.
       */
      pole(-hw + 0.22, -0.02, -hd + 0.2, -hw + 0.22, 1.1, -hd + 0.2, 0.11, '#2f6fa8', 8)
    }

    /* ---- the festoon, with its wire ------------------------------------- */
    buildFestoon(at, pole, addLight, rng)

    /* ---- the hand-lettered board ---------------------------------------- */
    /*
     * The board hangs from the head rail just INSIDE the front poles, at
     * out = 0.76, and the festoon is strung OUTSIDE them at out = 0.94.
     *
     * It was the other way round, and the probe render showed what that costs:
     * a 2.3 x 0.46 m board at out = 0.93 stands in front of bulbs at out = 0.87
     * and hides most of the string. On a real pitch the lights are on the
     * outside edge of the frame and the board is behind them, which is also the
     * only arrangement where the bulbs light the board.
     */
    boards.push({
      sign: site.runIndex === site.runLength - 1 ? NEW_YEAR_BOARD : boardFor(site.kind, index),
      position: at(0, 2.1, hd - 0.14),
      yaw: site.yaw,
      // Boards are tube-lit at night; the end ones carry the festive text and
      // are deliberately the brightest thing on the frontage.
      width: 2.3,
      glow: site.runIndex === site.runLength - 1 ? 1 : 0.68 + rng() * 0.22,
    })
    // Two bulbs washing the board, hung off the rail in front of it.
    addLight(...at(-0.8, 2.4, hd + 0.1), SIZE.bulb, WARM_BULB, LIGHT.bulb)
    addLight(...at(0.8, 2.4, hd + 0.1), SIZE.bulb, WARM_BULB, LIGHT.bulb)

    /* ---- the pools of light --------------------------------------------- */
    pushGlow(glows, site, at)

    /* ---- the people ------------------------------------------------------ */
    vendors.push({
      stall: index,
      x: site.position.x + b.forwardX * VENDOR_STAND_OUT,
      z: site.position.z + b.forwardZ * VENDOR_STAND_OUT,
      yaw: site.yaw,
      phase: rng() * Math.PI * 2,
      palette: Math.floor(rng() * 1024),
      station: -1,
    })
    // Two or three customers, deterministically: a pitch with nobody at it on
    // New Year's Eve is the one thing that gives a fake market away.
    const queue = rng() > 0.26 ? 3 : 2
    for (let s = 0; s < queue; s++) {
      const station = STALL_STATIONS[s]
      const wobble = (rng() - 0.5) * 0.18
      customers.push({
        stall: index,
        x: site.position.x + b.rightX * (station.along + wobble) + b.forwardX * station.out,
        z: site.position.z + b.rightZ * (station.along + wobble) + b.forwardZ * station.out,
        // Facing the counter, give or take a shoulder.
        yaw: site.yaw + Math.PI + (rng() - 0.5) * 0.3,
        phase: rng() * Math.PI * 2,
        palette: Math.floor(rng() * 1024),
        station: s,
      })
    }
  })

  // Strings between neighbouring pitches, so a run reads as one lit frontage.
  buildRunStrings(sites, addLight)

  /*
   * The same sheet carried across the pole gap to the next pitch in the run.
   * On the ring that gap is a wedge narrower than a body at its tree end, and
   * `festivalSolids` publishes this exact line as a solid -- so what stops you
   * is the cloth you can see, not an invisible wall.
   */
  for (const seam of runBackSeams(sites)) {
    const dx = seam.bx - seam.ax
    const dz = seam.bz - seam.az
    const length = Math.hypot(dx, dz)
    if (length < 1e-3) continue
    // Lapped 15 mm BEHIND the two sheets it joins rather than flush with them:
    // on a straight run a flush seam would share a plane with both and z-fight.
    const back = stallBasis(sites[seam.from].yaw)
    baker.box(
      [
        (seam.ax + seam.bx) / 2 - back.forwardX * 0.015,
        (BACK_SHEET_TOP + 0.03) / 2,
        (seam.az + seam.bz) / 2 - back.forwardZ * 0.015,
      ],
      Math.atan2(-dz / length, dx / length),
      0,
      [length + 0.08, BACK_SHEET_TOP - 0.03, 0.02],
      colour.set(tarpOf[seam.from] ?? TARP_COLORS[0]),
    )
  }

  const centre: [number, number, number] = [
    (minX + maxX) / 2,
    (minY + maxY) / 2,
    (minZ + maxZ) / 2,
  ]
  const radius =
    lightCursor === 0
      ? 1
      : Math.hypot(maxX - centre[0], maxY - centre[1], maxZ - centre[2]) + 1

  return {
    geometry: baker.finish(),
    triangles: baker.triangles,
    lights: {
      positions: positions.subarray(0, lightCursor * 3),
      seeds: seeds.subarray(0, lightCursor),
      sizes: sizes.subarray(0, lightCursor),
      tints: tints.subarray(0, lightCursor * 3),
      kinds: kinds.subarray(0, lightCursor),
      count: lightCursor,
      centre,
      radius,
    },
    balloons,
    glows,
    boards,
    signRequests: STALL_SIGN_REQUESTS,
    vendors,
    customers,
    keepOut,
  }
}

/* ------------------------------------------------------------- trade kits */

type PanelFn = (
  along: number,
  up: number,
  out: number,
  size: readonly [number, number, number],
  pitch: number,
  hex: string,
) => void
type PoleFn = (
  along0: number,
  up0: number,
  out0: number,
  along1: number,
  up1: number,
  out1: number,
  radius: number,
  hex: string,
  segments?: number,
) => void
type AtFn = (along: number, up: number, out: number) => [number, number, number]
type DiscFn = (
  along: number,
  up: number,
  out: number,
  radius: number,
  thickness: number,
  hex: string,
  segments?: number,
) => void
type LightFn = (x: number, y: number, z: number, size: number, hex: string, kind: number) => void

/** Half the rail the candy sticks hang from, inside the stall width. */
const CANDY_RAIL = STALL_WIDTH / 2 - 0.2

/**
 * The kit each trade actually works with, placed so the vendor's hands land on
 * it. Everything here sits on the worktop, whose top face is at y = 0.96 and
 * which runs from out = 0.17 to out = 0.83 in the stall's frame.
 *
 * `PROP.work` in `stallLayout` is the matching anchor in the VENDOR's frame —
 * the vendor stands 0.15 m forward of the stall centre, so stall out = 0.45 is
 * vendor z = 0.30, which is where the pan below goes and where the stirring
 * hand is told to be. The two are checked against each other in Node.
 */
function buildTradeKit(
  site: StallSite,
  panel: PanelFn,
  pole: PoleFn,
  addLight: LightFn,
  at: AtFn,
  rng: () => number,
): void {
  // The vendor's working anchor, expressed back in the stall's own frame.
  const workOut = PROP.work.z + VENDOR_STAND_OUT
  const workAlong = PROP.work.x

  switch (site.craft) {
    case 'pour': {
      // A gas ring on a trivet, a brass urn on it, and the flame showing.
      const urnAlong = PROP.urn.x
      const urnOut = PROP.urn.z + VENDOR_STAND_OUT
      panel(urnAlong, 0.985, urnOut, [0.36, 0.05, 0.36], 0, IRON)
      for (let f = 0; f < 8; f++) {
        const a = (f / 8) * Math.PI * 2
        addLight(
          ...at(urnAlong + Math.cos(a) * 0.12, 1.025, urnOut + Math.sin(a) * 0.12),
          SIZE.flame,
          FLAME_BLUE,
          LIGHT.flame,
        )
      }
      pole(urnAlong, 1.05, urnOut, urnAlong, 1.44, urnOut, 0.15, BRASS, 10)
      panel(urnAlong, 1.46, urnOut, [0.3, 0.04, 0.3], 0, BRASS)
      // The steam off an urn that has been on all evening.
      for (let s = 0; s < 4; s++) {
        addLight(
          ...at(urnAlong + (rng() - 0.5) * 0.12, 1.52, urnOut + (rng() - 0.5) * 0.12),
          SIZE.steam,
          STEAM_WHITE,
          LIGHT.steam,
        )
      }
      // The rack of glasses, which is the thing you recognise a chaya stall by.
      for (let g = 0; g < 7; g++) {
        pole(
          -0.3 + g * 0.1,
          0.96,
          workOut - 0.04,
          -0.3 + g * 0.1,
          1.06,
          workOut - 0.04,
          0.031,
          '#d8d2c2',
          6,
        )
      }
      break
    }

    case 'fry': {
      // A kadai of oil over a ring, and a wire rack of drained fritters.
      panel(workAlong, 0.985, workOut, [0.44, 0.05, 0.44], 0, IRON)
      for (let f = 0; f < 8; f++) {
        const a = (f / 8) * Math.PI * 2
        addLight(
          ...at(workAlong + Math.cos(a) * 0.16, 1.03, workOut + Math.sin(a) * 0.16),
          SIZE.flame,
          FLAME_BLUE,
          LIGHT.flame,
        )
      }
      // The pan: an iron shell with the oil showing at the top.
      panel(workAlong, 1.055, workOut, [0.52, 0.09, 0.52], 0, IRON)
      panel(workAlong, 1.105, workOut, [0.44, 0.015, 0.44], 0, '#c98a2a')
      // Four fritters floating in it.
      for (let g = 0; g < 4; g++) {
        const a = rng() * Math.PI * 2
        const r = rng() * 0.14
        panel(
          workAlong + Math.cos(a) * r,
          1.125,
          workOut + Math.sin(a) * r,
          [0.11, 0.03, 0.07],
          0,
          '#c96a22',
        )
      }
      for (let s = 0; s < 4; s++) {
        addLight(
          ...at(workAlong + (rng() - 0.5) * 0.2, 1.2, workOut + (rng() - 0.5) * 0.2),
          SIZE.steam,
          STEAM_WHITE,
          LIGHT.steam,
        )
      }
      // Draining rack, and the kappa pot beside it.
      panel(0.78, 1.0, workOut - 0.06, [0.4, 0.02, 0.3], 0, STEEL)
      for (let g = 0; g < 5; g++) {
        panel(0.64 + (g % 3) * 0.1, 1.04, workOut - 0.14 + Math.floor(g / 3) * 0.14, [0.1, 0.045, 0.07], 0, '#d8862a')
      }
      pole(-0.82, 0.96, workOut - 0.02, -0.82, 1.22, workOut - 0.02, 0.17, STEEL, 10)
      panel(-0.82, 1.24, workOut - 0.02, [0.36, 0.03, 0.36], 0, STEEL)
      for (let s = 0; s < 3; s++) {
        addLight(
          ...at(-0.82 + (rng() - 0.5) * 0.14, 1.3, workOut - 0.02 + (rng() - 0.5) * 0.14),
          SIZE.steam,
          STEAM_WHITE,
          LIGHT.steam,
        )
      }
      break
    }

    case 'turn': {
      // A charcoal brazier let into the worktop, cobs across the bars.
      panel(workAlong, 0.98, workOut, [0.68, 0.16, 0.42], 0, IRON)
      for (let e = 0; e < 12; e++) {
        addLight(
          ...at(
            workAlong + (rng() - 0.5) * 0.56,
            1.045,
            workOut + (rng() - 0.5) * 0.3,
          ),
          SIZE.ember,
          EMBER,
          LIGHT.ember,
        )
      }
      for (let bar = 0; bar < 5; bar++) {
        pole(-0.3 + bar * 0.15, 1.09, workOut - 0.19, -0.3 + bar * 0.15, 1.09, workOut + 0.19, 0.008, STEEL, 4)
      }
      for (let cob = 0; cob < 4; cob++) {
        panel(-0.26 + cob * 0.17, 1.12, workOut - 0.1 + (cob % 2) * 0.16, [0.055, 0.055, 0.21], 0, '#e8c23c')
      }
      // Smoke, not steam: greyer and thinner.
      for (let s = 0; s < 3; s++) {
        addLight(
          ...at(workAlong + (rng() - 0.5) * 0.4, 1.2, workOut + (rng() - 0.5) * 0.2),
          SIZE.steam,
          SMOKE_GREY,
          LIGHT.steam,
        )
      }
      // The hand fan, hung on the shelf.
      panel(0.95, 1.2, -STALL_DEPTH / 2 + 0.2, [0.22, 0.26, 0.02], 0, '#8a6a44')
      break
    }

    case 'scoop': {
      // A freezer chest with the lid up, and the cone sleeve beside it.
      // Shifted to +0.12 and narrowed to 0.82: at -0.05 x 1.00 the chest ran to
      // along -0.55 and the cash tin at -0.50 was half sunk into its lid.
      panel(workAlong + 0.12, 0.72, workOut + 0.04, [0.82, 0.56, 0.56], 0, '#eceadf')
      panel(workAlong + 0.12, 1.01, workOut + 0.04, [0.84, 0.04, 0.58], 0, '#c7cdd2')
      panel(workAlong + 0.12, 1.22, workOut - 0.26, [0.82, 0.04, 0.5], -1.15, '#dfe3e6')
      // Tubs showing in the open chest.
      for (let t = 0; t < 3; t++) {
        panel(workAlong - 0.12 + t * 0.24, 1.0, workOut + 0.08, [0.2, 0.05, 0.22], 0, GOODS_COLORS[site.kind][t % 3] ?? GOODS_COLORS.icecream[t % 3])
      }
      pole(0.78, 0.96, workOut, 0.78, 1.26, workOut, 0.07, '#d8b57a', 8)
      break
    }

    case 'spin': {
      // The candy drum, and sticks of it on a frame above.
      panel(workAlong, 0.985, workOut, [0.56, 0.05, 0.56], 0, IRON)
      pole(workAlong, 1.0, workOut, workAlong, 1.2, workOut, 0.29, STEEL, 12)
      panel(workAlong, 1.22, workOut, [0.6, 0.03, 0.6], 0, '#c7cdd2')
      pole(-CANDY_RAIL, 1.6, workOut, CANDY_RAIL, 1.6, workOut, 0.012, STEEL, 4)
      for (let s = 0; s < 5; s++) {
        pole(-0.7 + s * 0.35, 1.42, workOut, -0.7 + s * 0.35, 1.6, workOut, 0.007, '#d8c8a8', 4)
        panel(-0.7 + s * 0.35, 1.33, workOut, [0.17, 0.17, 0.17], 0, '#ff9ec4')
      }
      break
    }

    case 'wrap':
    default: {
      // No fire on this pitch: a paper roll, a scale and a cash tin.
      pole(0.82, 0.96, workOut - 0.1, 0.82, 1.08, workOut - 0.1, 0.09, '#d8c8a8', 8)
      panel(-0.78, 1.02, workOut - 0.06, [0.24, 0.12, 0.2], 0, STEEL)
      if (site.kind === 'toys') {
        // A pegboard of light-up toys behind the counter: the part of a toy
        // stall you actually read from across the ground.
        panel(0, 1.86, -STALL_DEPTH / 2 + 0.22, [2.3, 1.1, 0.03], 0, PEGBOARD)
        for (let t = 0; t < 10; t++) {
          addLight(
            ...at(-1.0 + (t % 5) * 0.5, 1.56 + Math.floor(t / 5) * 0.5, -STALL_DEPTH / 2 + 0.26),
            SIZE.toyLed,
            COLOUR_BULBS[t % COLOUR_BULBS.length],
            LIGHT.bulb,
          )
        }
      }
      break
    }
  }

  // The cash tin, on every pitch, where the money hand goes.
  panel(PROP.cash.x, 0.985, PROP.cash.z + VENDOR_STAND_OUT, [0.24, 0.1, 0.18], 0, '#5a4a32')
}

/* -------------------------------------------------------------- festoons */

/** The bulbs strung over one pitch, and the flex they hang from. */
function buildFestoon(
  at: AtFn,
  pole: PoleFn,
  addLight: LightFn,
  rng: () => number,
): void {
  const hd = STALL_DEPTH / 2
  const hw = STALL_WIDTH / 2
  const strung = 9
  // Front flex, sagging between the two front poles.
  for (let seg = 0; seg < 4; seg++) {
    const t0 = seg / 4
    const t1 = (seg + 1) / 4
    pole(
      (t0 - 0.5) * STALL_WIDTH,
      STALL_HEIGHT - 0.06 - Math.sin(t0 * Math.PI) * 0.18,
      hd + 0.04,
      (t1 - 0.5) * STALL_WIDTH,
      STALL_HEIGHT - 0.06 - Math.sin(t1 * Math.PI) * 0.18,
      hd + 0.04,
      0.006,
      DARK_WIRE,
      4,
    )
  }
  for (let n = 0; n < strung; n++) {
    const t = n / (strung - 1)
    const along = (t - 0.5) * STALL_WIDTH
    const sag = Math.sin(t * Math.PI) * 0.18
    addLight(
      ...at(along, STALL_HEIGHT - 0.14 - sag, hd + 0.04),
      n % 2 === 0 ? SIZE.bulbBig : SIZE.bulb,
      rng() > 0.84 ? COLOUR_BULBS[n % COLOUR_BULBS.length] : WARM_BULB,
      LIGHT.bulb,
    )
  }
  // A second string under the ridge, lighting the inside of the stall.
  for (let n = 0; n < 4; n++) {
    addLight(
      ...at(-0.9 + n * 0.6, TARP_APEX - 0.22, -0.1),
      SIZE.bulb,
      WARM_BULB,
      LIGHT.bulb,
    )
  }
  // One bulb on the back pole, so the stall has depth from the front.
  addLight(...at(-hw + 0.1, 1.9, -STALL_DEPTH / 2 + 0.1), SIZE.bulb, WARM_BULB, LIGHT.bulb)
}

/**
 * Bulbs strung from one pitch to the next, so a run reads as a single lit
 * frontage rather than as separate huts. This is the thing you see first at a
 * real festival: not the stalls, the line of lights over them.
 */
function buildRunStrings(sites: readonly StallSite[], addLight: LightFn): void {
  const hd = STALL_DEPTH / 2
  for (let i = 0; i < sites.length; i++) {
    const a = sites[i]
    const next = sites[i + 1]
    if (!next || a.van || next.van) continue
    if (next.runId !== a.runId || next.runIndex !== a.runIndex + 1) continue
    const ba = stallBasis(a.yaw)
    const bb = stallBasis(next.yaw)
    const ax = a.position.x + ba.rightX * (STALL_WIDTH / 2) + ba.forwardX * (hd + 0.04)
    const az = a.position.z + ba.rightZ * (STALL_WIDTH / 2) + ba.forwardZ * (hd + 0.04)
    const bx = next.position.x - bb.rightX * (STALL_WIDTH / 2) + bb.forwardX * (hd + 0.04)
    const bz = next.position.z - bb.rightZ * (STALL_WIDTH / 2) + bb.forwardZ * (hd + 0.04)
    for (let n = 1; n < 3; n++) {
      const t = n / 3
      addLight(
        ax + (bx - ax) * t,
        STALL_HEIGHT - 0.1 - Math.sin(t * Math.PI) * 0.1,
        az + (bz - az) * t,
        SIZE.bulb,
        WARM_BULB,
        LIGHT.bulb,
      )
    }
  }
}

/* ------------------------------------------------------------------ glows */

/** The warm tint each trade throws. Corn is redder; toys are cooler. */
const GLOW_TINT: Record<StallKind, readonly [number, number, number]> = {
  tea: [1.0, 0.68, 0.38],
  snacks: [1.0, 0.64, 0.32],
  corn: [1.0, 0.52, 0.24],
  icecream: [1.0, 0.78, 0.56],
  softy: [0.92, 0.84, 0.86],
  kulfi: [1.0, 0.8, 0.5],
  balloons: [1.0, 0.7, 0.46],
  toys: [0.72, 0.8, 1.0],
  'santa-caps': [1.0, 0.66, 0.42],
  cottoncandy: [1.0, 0.72, 0.8],
}

function pushGlow(glows: GlowQuad[], site: StallSite, at: AtFn): void {
  const hd = STALL_DEPTH / 2
  const tint = GLOW_TINT[site.kind]
  // The pool a bulb string throws on dust in front of the counter.
  glows.push({
    position: at(0, 0.045, hd + 1.5),
    yaw: site.yaw,
    flat: true,
    width: 6.2,
    height: 5.4,
    tint,
    strength: 0.46,
  })
  // The glow across the mouth of the stall: what reads as "lit" at distance.
  glows.push({
    position: at(0, 1.62, hd - 0.02),
    yaw: site.yaw,
    flat: false,
    width: 2.9,
    height: 2.0,
    tint,
    strength: 0.24,
  })
}

/* -------------------------------------------------------------------- van */

type VanKit = {
  site: StallSite
  index: number
  at: AtFn
  panel: PanelFn
  disc: DiscFn
  addLight: LightFn
  glows: GlowQuad[]
  boards: SignBoard[]
  vendors: PersonSpec[]
  customers: PersonSpec[]
  rng: () => number
}

function buildVan(kit: VanKit): void {
  const { site, index, at, panel, disc, addLight, glows, boards, vendors, customers, rng } = kit
  const b = stallBasis(site.yaw)
  panel(0.4, 1.3, -0.2, [3.4, 1.74, 2.0], 0, '#f2ece0')
  panel(-1.9, 1.05, -0.2, [1.2, 1.24, 1.9], 0, '#f2ece0')
  panel(-1.9, 1.5, 0.78, [1.1, 0.55, 0.08], 0, GLAZING)
  panel(0.4, 0.84, 0.82, [3.3, 0.22, 0.06], 0, '#c7211f')
  // The hatch, its awning and the counter the ices go over.
  panel(0.6, 2.16, 1.12, [2.6, 0.05, 1.1], 0.3, '#2f6fa8')
  panel(0.6, 1.56, 1.0, [2.0, 0.88, 0.06], 0, GLAZING)
  panel(0.6, 1.1, 1.06, [2.1, 0.06, 0.34], 0, '#d8c8a8')
  panel(1.7, 2.66, -0.2, [0.3, 0.9, 0.3], 0, '#f4a6c0')
  // Four wheels. The disc axis is world Y, so a wheel is a disc squashed to a
  // 90 mm tyre and stood on edge -- which `panel` cannot do, hence `disc` with
  // the van turned: a box of the right proportions reads the same at 2 m and
  // costs 12 triangles instead of 60.
  for (const along of [-1.7, 1.5]) {
    for (const out of [0.78, -1.1]) {
      // Centred at 0.40 against a 0.42 radius, so the tyre sinks 20 mm into the
      // sand instead of sitting exactly on the terrain plane and z-fighting.
      panel(along, 0.4, out, [0.09, 0.84, 0.84], 0, IRON)
      disc(along, 0.4, out, 0.01, 0.01, IRON, 4)
    }
  }
  for (let n = 0; n < 9; n++) {
    addLight(
      ...at(-1.0 + n * 0.3, 2.06, 1.3),
      n % 3 === 0 ? SIZE.bulbBig : SIZE.bulb,
      n % 3 === 0 ? COLOUR_BULBS[n % COLOUR_BULBS.length] : WARM_BULB,
      LIGHT.bulb,
    )
  }
  boards.push({
    sign: boardFor('icecream', 0),
    position: at(0.6, 1.98, 1.09),
    yaw: site.yaw,
    width: 2.2,
    glow: 1,
  })
  glows.push({
    position: at(0.6, 0.045, 2.6),
    yaw: site.yaw,
    flat: true,
    width: 6.6,
    height: 5.6,
    tint: GLOW_TINT.icecream,
    strength: 0.5,
  })
  glows.push({
    position: at(0.6, 1.6, 1.02),
    yaw: site.yaw,
    flat: false,
    width: 2.4,
    height: 1.3,
    tint: GLOW_TINT.icecream,
    strength: 0.3,
  })
  // The server stands inside the van, at the hatch: its sill is 1.10 m up,
  // which is a counter's height, so the same vendor poses apply unchanged.
  vendors.push({
    stall: index,
    x: site.position.x + b.forwardX * 0.45,
    z: site.position.z + b.forwardZ * 0.45,
    yaw: site.yaw,
    phase: rng() * Math.PI * 2,
    palette: Math.floor(rng() * 1024),
    station: -1,
  })
  for (let s = 0; s < 3; s++) {
    const station = STALL_STATIONS[s]
    customers.push({
      stall: index,
      x:
        site.position.x +
        b.rightX * (station.along + 0.6) +
        b.forwardX * (station.out + 0.75),
      z:
        site.position.z +
        b.rightZ * (station.along + 0.6) +
        b.forwardZ * (station.out + 0.75),
      yaw: site.yaw + Math.PI + (rng() - 0.5) * 0.3,
      phase: rng() * Math.PI * 2,
      palette: Math.floor(rng() * 1024),
      station: s,
    })
  }
}
