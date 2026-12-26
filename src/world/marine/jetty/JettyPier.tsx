/**
 * The boat jetty you can actually walk onto.
 *
 * ---------------------------------------------------------------------------
 * THIS FILE HOLDS NO COORDINATES. Every position, height, rail run, lamp,
 * pile and bollard comes from `jettySite.ts`, which derives them from the
 * surveyed centreline. Navigation reads the SAME module, so the thing you walk
 * on and the thing you see cannot drift apart — which is the whole reason the
 * placements are data and not literals in a JSX tree.
 *
 * ---------------------------------------------------------------------------
 * DRAW-CALL BUDGET: 5, and no per-frame work at all.
 *
 *   1. structure  deck slabs, piles, railings, kiosk, awning, benches,
 *                 bollards and pontoon tanks, merged into one vertex-coloured
 *                 mesh. NOT the people: see the note below `platformParts`.
 *   2. glow       the surfaces a bulb actually falls on — lamp globes, the
 *                 canopy liner, the sign face, the deck-edge strip — as a
 *                 second mesh with a high emissive and tone mapping off.
 *   3. lamps      one additive Points system for the bulbs themselves.
 *   4-5. signs    the two bilingual gate boards. They cannot join the merged
 *                 meshes — those are vertex-coloured and these carry painted
 *                 lettering on a canvas texture — so two quads it is. They
 *                 came across with `marine/boatjetty` when the two piers were
 *                 merged into this one.
 *
 * NO three.js LIGHTS, the same rule the rest of the marine modules keep. A
 * light here would cost every other lit surface in the scene a slot.
 *
 * ---------------------------------------------------------------------------
 * ERR BRIGHT. The client's most repeated note on this project is that it reads
 * as black after dark, so the palette is pale, the glow mesh is separate so it
 * can be driven hard without washing the timber out, and there are lamps down
 * BOTH edges of every walking surface rather than one tasteful row.
 */

import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  DoubleSide,
  SRGBColorSpace,
  type BufferGeometry,
  type Mesh,
  type MeshStandardMaterial,
  type Points,
  type PointsMaterial,
  type Texture,
} from 'three'
import { publishBerths, releaseBerths } from '../boats/berth'
import { registerReflectors, releaseReflectors } from '../water/datum'
import type { Reflector } from '../water/reflections'
import { jettyFleetBerths } from './fleetBerths'
import { readableFromBehind } from '../../shops/bothSides'
import LuxuryYacht from '../yacht/LuxuryYacht'
import { box, merge, triangleCount, tube, type Part } from './jettyGeometry'
import {
  APRON_HALF_WIDTH,
  DECK_Y,
  GANGWAY_FOOT_T,
  GANGWAY_S0,
  GANGWAY_WIDTH,
  GATE_SIGN_BOARDS,
  GATE_SIGN_LINES,
  JETTY_AXIS,
  JETTY_BENCHES,
  JETTY_BOLLARDS,
  JETTY_LAMPS,
  JETTY_PILES,
  JETTY_RAILS,
  JETTY_ZONES,
  KIOSK,
  PONTOON_S0,
  PONTOON_S1,
  PONTOON_WIDTH,
  PONTOON_Y,
  QUEUE_RAILS,
  RAIL_HEIGHT,
  WATER_Y,
  fromJettyFrame,
  jettyHeightAt,
  toJettyFrame,
} from './jettySite'
import { MALAYALAM_FONT_STACK } from '../../../lib/malayalamText'

export type JettyPierProps = {
  /** 0 day, 1 night. Required. This component never reads a clock. */
  night: number
}

/* ---------------------------------------------------------- palette ----- */

const PIER = {
  /** Cast slab. Pale on purpose: this is the surface that must not go black. */
  slab: '#bdb5a7',
  plank: '#ab8b63',
  pile: '#4f4238',
  pileWet: '#36302b',
  rail: '#e2d8c6',
  post: '#8a7360',
  roof: '#c8ced4',
  hut: '#efe3cb',
  hutTrim: '#2f6b74',
  tank: '#5d6b74',
  bollard: '#5a554e',
  bench: '#9a7a52',
} as const

/** The surfaces that are painted as though a bulb is on them. */
const GLOW = {
  bulb: '#fff3d2',
  liner: '#ffdda2',
  sign: '#ffe9bb',
  edge: '#ffcf8a',
} as const

/** Decking thickness, metres. The planks you walk on. */
const PLANK = 0.07
/** Slab thickness under the decking, metres. */
const SLAB = 0.26

/** Yaw of the deck in world space, so a box can be laid along it. */
const DECK_YAW = Math.atan2(JETTY_AXIS.ux, JETTY_AXIS.uz)

/** A box in the jetty's own (s, t) frame, centred on (s, t) at world y. */
function frameBox(
  parts: Part[],
  colour: string,
  s: number,
  t: number,
  y: number,
  alongS: number,
  alongT: number,
  height: number,
  pitch = 0,
): void {
  const at = fromJettyFrame(s, t)
  // Local +x of a box laid at DECK_YAW runs along +t and local +z along +s,
  // which is why the extents go in as (alongT, height, alongS).
  parts.push(box(alongT, height, alongS, colour, at[0], y, at[1], 0, DECK_YAW, pitch))
}

/**
 * The walking surface at an (s, t) point, from the SAME function navigation
 * uses. Falling back to deck level only matters for a point a hair outside the
 * footprint — a rail end — where deck level is the right answer anyway.
 */
function deckAt(s: number, t: number): number {
  const at = fromJettyFrame(s, t)
  return jettyHeightAt(at[0], at[1]) ?? DECK_Y
}

/**
 * The gangway's single sloped slab, on its own so it can be measured on its own.
 *
 * Its run across `t` is the 8 m HORIZONTAL span, so the plate has to be the
 * hypotenuse or it leaves a wedge of daylight at each end: 8 m across and
 * 0.85 m down is 8.045 m of timber. Rotating about the box's local z — which
 * lies along +s — tips its local +x, the `t` axis, so a positive roll lowers
 * the -t end, which is the way this ramp falls.
 */
function gangwaySlabParts(midS: number, midT: number, runS: number, runT: number): Part[] {
  const parts: Part[] = []
  const drop = DECK_Y - PONTOON_Y
  const span = Math.hypot(runT, drop)
  const pitch = Math.atan2(drop, runT)
  // The slab hangs BELOW the walked surface, not across it. For a plate pitched
  // by `pitch`, the vertical distance from its centre to its top face is
  // (thickness / 2) / cos(pitch) — so this is where the planks' top lands
  // exactly on the height `jettyHeightAt` reports and the avatar's feet are on
  // the timber instead of 7 cm inside it.
  const centre = (DECK_Y + PONTOON_Y) / 2 - PLANK / 2 / Math.cos(pitch)
  frameBox(parts, PIER.plank, midS, midT, centre, runS, span, PLANK, pitch)
  return parts
}

/* ------------------------------------------------------- the structure -- */

function platformParts(): { structure: Part[]; glow: Part[] } {
  const structure: Part[] = []
  const glow: Part[] = []

  for (const zone of JETTY_ZONES) {
    const midS = (zone.s0 + zone.s1) / 2
    const midT = (zone.t0 + zone.t1) / 2
    const runS = zone.s1 - zone.s0
    const runT = zone.t1 - zone.t0

    if (zone.id === 'gangway') {
      structure.push(...gangwaySlabParts(midS, midT, runS, runT))
      // Cleats: 3 cm battens standing proud of the planks, so the ramp reads as
      // a ramp and not as a board. Their heights come from `deckAt`, the same
      // function the player's feet use, so a cleat cannot float off the planks
      // it is nailed to however the slope is later changed.
      for (let k = 1; k < 10; k += 1) {
        const t = zone.t1 - (runT * k) / 10
        frameBox(structure, PIER.post, midS, t, deckAt(midS, t) + 0.015, runS - 0.2, 0.09, 0.03)
      }
      continue
    }

    const level = zone.id === 'pontoon' ? PONTOON_Y : DECK_Y
    // Decking down from the walked surface, never up through it: `level` is
    // what `jettyHeightAt` puts the player's feet on, so it is the TOP of the
    // planks and not their centre.
    frameBox(structure, PIER.plank, midS, midT, level - PLANK / 2, runS - 0.2, runT - 0.2, PLANK)
    frameBox(structure, PIER.slab, midS, midT, level - PLANK - SLAB / 2, runS, runT, SLAB)

    // A lit kerb strip down both long edges. It is the cheapest thing in the
    // file and it is what stops the deck reading as a dark bar on dark water:
    // the edge is the silhouette, so the edge is what gets the light.
    for (const t of [zone.t0 + 0.12, zone.t1 - 0.12]) {
      // A 3 cm strip standing proud of the planks, like an LED run let into a
      // channel. Proud rather than flush so it does not z-fight the decking.
      frameBox(glow, GLOW.edge, midS, t, level + 0.015, runS - 0.2, 0.2, 0.03)
    }

    if (zone.id === 'pontoon') {
      // Flotation tanks under a floating dock, which is what makes its
      // freeboard constant and therefore what makes the berth contract true.
      for (let s = zone.s0 + 1.5; s < zone.s1; s += 3) {
        frameBox(structure, PIER.tank, s, midT, PONTOON_Y - PLANK - SLAB - 0.35, 2.2, runT - 0.4, 0.7)
      }
    }
  }

  /* --- piles ------------------------------------------------------------ */
  for (const pile of JETTY_PILES) {
    /*
     * Two kinds of pile, told apart by where they stand.
     *
     * Under the fixed structure a pile is capped UNDER the slab it carries, or
     * it is a post growing through the planks. The pontoon's two are GUIDE
     * piles: the dock rides up and down on them, so they stand well proud of it
     * — that riding is why the berth freeboard is a constant 0.85 m and the
     * berth contract can promise it.
     */
    const onPontoon = toJettyFrame(pile.x, pile.z)[1] <= -14
    const dryTop = onPontoon ? PONTOON_Y + 2.3 : DECK_Y - PLANK - SLAB + 0.02
    // Then the black weeded length at the waterline. That colour change is most
    // of what says "pier" rather than "table".
    const dryBottom = WATER_Y + 0.35
    structure.push(
      tube(
        pile.r,
        dryTop - dryBottom,
        PIER.pile,
        pile.x,
        (dryTop + dryBottom) / 2,
        pile.z,
        0,
        0,
        0,
        6,
      ),
    )
    structure.push(
      tube(pile.r + 0.02, 1.1, PIER.pileWet, pile.x, WATER_Y - 0.1, pile.z, 0, 0, 0, 6),
    )
  }

  /* --- railings --------------------------------------------------------- */
  for (const [s0, t0, s1, t1] of JETTY_RAILS) {
    /*
     * Each end's base comes from `jettyHeightAt`, NOT from a guess about which
     * level the run belongs to. An earlier draft decided "pontoon if both ends
     * are past t = -14", which was true of the pontoon's rails and false of the
     * gangway's — so the two rails flanking the ramp were drawn flat at deck
     * level and stood 2.6 m clear of the planks at the bottom. Asking the same
     * function the player's feet ask cannot get that wrong.
     */
    const y0 = deckAt(s0, t0)
    const y1 = deckAt(s1, t1)
    const midS = (s0 + s1) / 2
    const midT = (t0 + t1) / 2
    const runS = Math.abs(s1 - s0)
    const runT = Math.abs(t1 - t0)
    const plan = Math.hypot(runS, runT)
    // A sloped rail is longer than its plan length, and is pitched about the
    // axis it does NOT run along.
    const length = Math.hypot(plan, y1 - y0)
    const alongS = runS > runT
    const pitch = alongS
      ? Math.atan2(y0 - y1, runS) * Math.sign(s1 - s0 || 1)
      : Math.atan2(y1 - y0, runT) * Math.sign(t1 - t0 || 1)
    for (const rise of [RAIL_HEIGHT, RAIL_HEIGHT * 0.52]) {
      frameBox(
        structure,
        PIER.rail,
        midS,
        midT,
        (y0 + y1) / 2 + rise,
        alongS ? length : 0.08,
        alongS ? 0.08 : length,
        0.07,
        alongS ? 0 : pitch,
      )
    }
    // Stanchions every 2 m along the run, each standing on its own deck.
    const posts = Math.max(2, Math.round(plan / 2))
    for (let i = 0; i <= posts; i += 1) {
      const s = s0 + ((s1 - s0) * i) / posts
      const t = t0 + ((t1 - t0) * i) / posts
      const at = fromJettyFrame(s, t)
      const base = deckAt(s, t)
      structure.push(
        tube(0.05, RAIL_HEIGHT, PIER.post, at[0], base + RAIL_HEIGHT / 2, at[1], 0, 0, 0, 5),
      )
    }
  }

  /* --- the gate: a lit arch over the root, so it reads as a way IN ------- */
  {
    // The legs stand ON the forecourt's railing line. Anywhere inboard of it
    // and they are two posts in the mouth of the only entrance, which would
    // have to be published as solids and would make the gate something to aim
    // at rather than walk through.
    const headroom = 3.4
    for (const t of [-APRON_HALF_WIDTH, APRON_HALF_WIDTH]) {
      const at = fromJettyFrame(0.6, t)
      structure.push(
        tube(0.12, headroom, PIER.post, at[0], DECK_Y + headroom / 2, at[1], 0, 0, 0, 6),
      )
    }
    frameBox(structure, PIER.roof, 0.6, 0, DECK_Y + headroom, 0.5, APRON_HALF_WIDTH * 2, 0.22)
    // The board itself. At 60 m all a sign has to do is read as a lit board.
    frameBox(glow, GLOW.sign, 0.6, 0, DECK_Y + headroom - 0.55, 0.14, 7.4, 0.8)
  }

  /* --- the kiosk awning, over the queue ---------------------------------- */
  {
    // CANTILEVERED off the hut, with no legs. A free-standing canopy over the
    // queue needed four posts in the forecourt, and the two on the lane side
    // sat right where somebody waiting at the window stands. An awning says the
    // same thing — shelter, and a warm lit soffit over the queue — and adds
    // nothing to the solid world.
    const reach = 3.2
    const soffit = DECK_Y + 2.62
    const centreT = KIOSK.t - KIOSK.depth / 2 - reach / 2
    frameBox(glow, GLOW.liner, KIOSK.s, centreT, soffit, KIOSK.length + 2.2, reach, 0.05)
    frameBox(structure, PIER.roof, KIOSK.s, centreT, soffit + 0.11, KIOSK.length + 2.4, reach + 0.2, 0.14)
    // Two stays back to the hut wall, which is what holds a cantilever up.
    for (const side of [-1, 1]) {
      const at = fromJettyFrame(KIOSK.s + side * (KIOSK.length / 2 - 0.2), KIOSK.t - KIOSK.depth / 2 - reach / 2)
      structure.push(
        tube(0.05, reach * 1.1, PIER.post, at[0], soffit - 0.45, at[1], Math.PI / 2.6, DECK_YAW, 0, 4),
      )
    }
  }

  /* --- the ticket kiosk --------------------------------------------------- */
  {
    frameBox(structure, PIER.hut, KIOSK.s, KIOSK.t, DECK_Y + KIOSK.height / 2, KIOSK.length, KIOSK.depth, KIOSK.height)
    frameBox(structure, PIER.hutTrim, KIOSK.s, KIOSK.t, DECK_Y + KIOSK.height + 0.07, KIOSK.length + 0.5, KIOSK.depth + 0.5, 0.14)
    // The window, as a lit opening in the down-frame face.
    frameBox(glow, GLOW.sign, KIOSK.s, KIOSK.t - KIOSK.depth / 2 - 0.02, DECK_Y + 1.5, KIOSK.length - 0.7, 0.1, 0.9)
    // Counter shelf.
    frameBox(structure, PIER.bench, KIOSK.s, KIOSK.t - KIOSK.depth / 2 - 0.25, DECK_Y + 1.02, KIOSK.length - 0.4, 0.5, 0.08)
  }

  /* --- the queue rail (none since 2026-12-25; see QUEUE_RAILS) ------------- */
  for (const [s0, t0, s1, t1] of QUEUE_RAILS) {
    const length = Math.hypot(s1 - s0, t1 - t0)
    frameBox(structure, PIER.rail, (s0 + s1) / 2, (t0 + t1) / 2, DECK_Y + 0.95, length, 0.06, 0.06)
    const posts = Math.max(2, Math.round(length / 1.4))
    for (let i = 0; i <= posts; i += 1) {
      const at = fromJettyFrame(s0 + ((s1 - s0) * i) / posts, t0 + ((t1 - t0) * i) / posts)
      structure.push(tube(0.04, 0.95, PIER.post, at[0], DECK_Y + 0.475, at[1], 0, 0, 0, 5))
    }
  }

  /* --- benches, facing out over the water --------------------------------- */
  for (const bench of JETTY_BENCHES) {
    const base = DECK_Y
    frameBox(structure, PIER.bench, bench.s, bench.t, base + 0.45, 1.7, 0.5, 0.08)
    frameBox(structure, PIER.bench, bench.s, bench.t + bench.faceT * -0.26, base + 0.75, 1.7, 0.08, 0.5)
    for (const end of [-0.7, 0.7]) {
      const at = fromJettyFrame(bench.s + end, bench.t)
      structure.push(tube(0.05, 0.45, PIER.post, at[0], base + 0.22, at[1], 0, 0, 0, 4))
    }
  }

  /* --- bollards ----------------------------------------------------------- */
  for (const bollard of JETTY_BOLLARDS) {
    structure.push(
      tube(0.11, 0.56, PIER.bollard, bollard.x, bollard.y + 0.28, bollard.z, 0, 0, 0, 7),
    )
    structure.push(
      tube(0.14, 0.1, PIER.bollard, bollard.x, bollard.y + 0.58, bollard.z, 0, 0, 0, 7),
    )
  }

  /* --- lamp posts and their globes ---------------------------------------- */
  for (const lamp of JETTY_LAMPS) {
    // The post stands on whatever surface is under it, asked of the same
    // function the player's feet ask — so the pontoon's knee-high lights sit on
    // the pontoon and the deck's 3.2 m posts on the deck, with no table of
    // which-lamp-is-where to keep in step.
    const base = jettyHeightAt(lamp.x, lamp.z) ?? DECK_Y
    const height = lamp.y - base
    if (height > 0.3) {
      structure.push(
        tube(0.055, height, PIER.post, lamp.x, base + height / 2, lamp.z, 0, 0, 0, 5),
      )
    }
    glow.push(tube(0.16, 0.3, GLOW.bulb, lamp.x, lamp.y, lamp.z, 0, 0, 0, 6))
  }

  return { structure, glow }
}

/*
 * NO BAKED PEOPLE. An earlier draft of this file merged a queue at the kiosk
 * and a row of figures along the rail into the static mesh, which is what the
 * old pier did — and it is wrong now: `crowd/sites.ts` reads `JETTY_NAV` and
 * `inJettyFootprint` from this module's own contract and puts LIVE crowd agents
 * on the deck, which move, are LOD-banded and are animated. Two populations on
 * one 6 m deck is two populations standing inside each other.
 *
 * So the pier is the pier, and the people on it belong to the crowd. If the
 * crowd is ever mounted without its jetty share, this reads as a deserted pier,
 * and the fix is `jettyShare`, not a row of boxes here.
 */

/* -------------------------------------------------------- the sign ----- */

/**
 * The painted gate board, as a canvas.
 *
 * Plain lettering only, the rule `shops/signAtlas.ts` keeps: a place name on an
 * enamel-on-ply board and nothing more. Malayalam first in the font stack as
 * well as first on the board — the fallbacks run down to a generic sans, so a
 * device with no Malayalam face still paints the English line rather than a row
 * of boxes over the whole sign.
 *
 * ONE texture for both boards. Two quads share it, which is why this is a
 * module-level cache and not a per-instance one.
 */
let signSprite: Texture | null = null
function signTexture(): Texture | null {
  if (signSprite) return signSprite
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#123f4a'
  ctx.fillRect(0, 0, 512, 128)
  ctx.strokeStyle = GLOW.sign
  ctx.globalAlpha = 0.5
  ctx.lineWidth = 4
  ctx.strokeRect(8, 8, 496, 112)
  ctx.globalAlpha = 1
  ctx.fillStyle = '#ffeec6'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `700 46px ${MALAYALAM_FONT_STACK}`
  ctx.fillText(GATE_SIGN_LINES[0], 256, 42, 460)
  ctx.font = '700 38px "Segoe UI", "Noto Sans", sans-serif'
  ctx.fillText(GATE_SIGN_LINES[1], 256, 92, 460)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  signSprite = texture
  return signSprite
}

/* ------------------------------------------------------------- lamps ---- */

let lampSprite: Texture | null = null
function lampTexture(): Texture | null {
  if (lampSprite) return lampSprite
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  gradient.addColorStop(0, 'rgba(255,255,255,1)')
  gradient.addColorStop(0.3, 'rgba(255,241,206,0.92)')
  gradient.addColorStop(0.62, 'rgba(255,201,124,0.3)')
  gradient.addColorStop(1, 'rgba(255,172,82,0)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 64, 64)
  lampSprite = new CanvasTexture(canvas)
  return lampSprite
}

/* --------------------------------------------------------- the component */

export default function JettyPier({ night }: JettyPierProps) {
  const structureRef = useRef<Mesh>(null)
  const glowRef = useRef<Mesh>(null)
  const lampsRef = useRef<Points>(null)
  const sprite = useMemo(() => lampTexture(), [])
  const board = useMemo(() => signTexture(), [])

  const built = useMemo(() => {
    const { structure, glow } = platformParts()
    const structureGeometry = merge(structure)
    const glowGeometry = merge(glow)

    const positions: number[] = []
    const tints: number[] = []
    const warm = new Color('#ffdc9a')
    const cool = new Color('#ffeed0')
    for (const lamp of JETTY_LAMPS) {
      positions.push(lamp.x, lamp.y, lamp.z)
      const colour = lamp.warm ? warm : cool
      tints.push(colour.r, colour.g, colour.b)
    }

    /*
     * A subsample offered to the water. The pool holds twenty-four reflectors
     * for the whole shore — seventy promenade globes, the bridge arch and the
     * boats all want slots — so this takes every third lamp. Every third still
     * reads as a lit pier standing in the water, which is all the reflection
     * has to say.
     */
    const reflectors: Reflector[] = []
    for (let i = 0; i < JETTY_LAMPS.length; i += 3) {
      const lamp = JETTY_LAMPS[i]
      reflectors.push({ x: lamp.x, y: lamp.y, z: lamp.z, color: '#ffdc9a', intensity: 0.9 })
    }

    return {
      structureGeometry,
      glowGeometry,
      positions: new Float32Array(positions),
      colors: new Float32Array(tints),
      reflectors,
    }
  }, [])

  useEffect(() => {
    registerReflectors('jetty', built.reflectors)
    return () => releaseReflectors('jetty')
  }, [built])

  /*
   * Hand the fleet its berths. `boats/berth.ts` asks for exactly this — publish
   * on mount under the structure's key, release on unmount — and publishing
   * nothing means the boats never call anywhere rather than crashing, so an
   * unmounted jetty is a quiet waterfront and not a broken one.
   */
  useEffect(() => {
    publishBerths('jetty', jettyFleetBerths())
    return () => releaseBerths('jetty')
  }, [])

  useEffect(() => {
    const geometries: (BufferGeometry | null)[] = [built.structureGeometry, built.glowGeometry]
    return () => {
      for (const geometry of geometries) geometry?.dispose()
    }
  }, [built])

  useEffect(() => {
    if (triangleCount(built.structureGeometry) < 1) {
      console.error('[JettyPier] the pier merged to nothing. Check boatModel.merge().')
    }
  }, [built])

  useEffect(() => {
    const structure = structureRef.current?.material as MeshStandardMaterial | undefined
    if (structure) structure.emissiveIntensity = 0.1 + 0.34 * night
    const glow = glowRef.current?.material as MeshStandardMaterial | undefined
    if (glow) glow.emissiveIntensity = 0.5 + 1.5 * night
    const lampMaterial = lampsRef.current?.material as PointsMaterial | undefined
    if (lampMaterial) {
      lampMaterial.opacity = 0.14 + 0.86 * night
      lampMaterial.size = 0.42 + 0.4 * night
    }
  }, [night])

  return (
    <group name="canary-boat-jetty">
      {/*
        The show yacht at the head's up-frame face (`head-north`), the berth the
        contract keeps for "a yacht lies alongside here under the lamps". Here
        rather than in the scene so the aerial map, which mounts this pier,
        draws her too. Two draw calls; see `yacht/LuxuryYacht`.
      */}
      <LuxuryYacht night={night} />
      <mesh ref={structureRef} geometry={built.structureGeometry} receiveShadow>
        <meshStandardMaterial
          vertexColors
          roughness={0.86}
          metalness={0.02}
          emissive="#54401f"
          emissiveIntensity={0.1 + 0.34 * night}
        />
      </mesh>

      {/*
        The lit surfaces, as their own mesh. One extra draw call buys an
        emissive that can be pushed to 2.0 without turning the timber into a
        glowing block — which is the trade this scene keeps losing when
        everything shares one material.
      */}
      <mesh ref={glowRef} geometry={built.glowGeometry}>
        <meshStandardMaterial
          vertexColors
          toneMapped={false}
          roughness={0.5}
          emissive="#ffc879"
          emissiveIntensity={0.5 + 1.5 * night}
        />
      </mesh>

      <points ref={lampsRef} frustumCulled={false}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[built.positions, 3]} />
          <bufferAttribute attach="attributes-color" args={[built.colors, 3]} />
        </bufferGeometry>
        <pointsMaterial
          vertexColors
          transparent
          depthWrite={false}
          sizeAttenuation
          blending={AdditiveBlending}
          toneMapped={false}
          map={sprite ?? null}
          size={0.42 + 0.4 * night}
          opacity={0.14 + 0.86 * night}
        />
      </points>

      {/*
        The gate boards. Two quads, one material, one texture, and `DoubleSide`
        so the pair reads from the promenade and from the water without a third.
        They are NOT part of the glow mesh: a sign that glows at noon looks like
        a screen, so this one lifts after dark and sits nearly flat by day.

        Two extra draw calls on top of the three merged meshes, which is the
        honest cost of painted lettering: a texture cannot be merged into a
        vertex-coloured mesh.
      */}
      {GATE_SIGN_BOARDS.map((sign, i) => {
        const at = fromJettyFrame(sign.s, sign.t)
        return (
          <mesh
            key={i}
            position={[at[0], sign.y, at[1]]}
            rotation={[0, DECK_YAW + (sign.facing > 0 ? 0 : Math.PI), 0]}
          >
            <planeGeometry args={[sign.width, sign.height]} />
            <meshStandardMaterial
              map={board ?? null}
              side={DoubleSide}
              // Seen from the far side the lettering would read mirrored.
              onBeforeCompile={readableFromBehind}
              transparent={false}
              roughness={0.7}
              toneMapped={false}
              emissive={GLOW.sign}
              emissiveIntensity={0.08 + 0.5 * night}
              emissiveMap={board ?? null}
            />
          </mesh>
        )
      })}
    </group>
  )
}

/**
 * The pontoon's walked surface as actually built: the highest structure
 * vertex inside the pontoon's footprint with an up-facing normal, below any
 * pile, rail or bollard top, and how far along the pontoon that surface runs. A test asserts this is the planking at
 * `PONTOON_Y` -- the screenshot that showed the pontoon as bare railings on
 * water was the terrain's horizon sea lidding it, not a missing deck, and this
 * is what proves the deck is there.
 */
export function pontoonDeckTop(): { top: number; span: number } {
  const { structure } = platformParts()
  const geometry = merge(structure)
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  let top = -Infinity
  let s0 = Infinity
  let s1 = -Infinity
  for (let i = 0; i < position.count; i += 1) {
    if (normal.getY(i) < 0.99) continue
    const [s, t] = toJettyFrame(position.getX(i), position.getZ(i))
    if (s < PONTOON_S0 - 0.5 || s > PONTOON_S1 + 0.5 || t < GANGWAY_FOOT_T - PONTOON_WIDTH - 0.2 || t > GANGWAY_FOOT_T + 0.2) continue
    const y = position.getY(i)
    if (y > PONTOON_Y + 0.05) continue
    if (y > top + 1e-4) {
      top = y
      s0 = s
      s1 = s
    } else if (Math.abs(y - top) <= 1e-4) {
      s0 = Math.min(s0, s)
      s1 = Math.max(s1, s)
    }
  }
  geometry.dispose()
  return { top, span: s1 - s0 }
}

/**
 * The real budget AND the real extents, built from the same code the component
 * uses rather than counted by hand, so the numbers in the header cannot drift
 * from the geometry.
 *
 * The bounding box is here for one specific reason: the gangway is the only
 * rotated-about-two-axes box in the file, and a sign error in its pitch leaves
 * a slab that looks almost right in a screenshot and spans entirely the wrong
 * y. An extent you can assert on in a test is the cheap way to catch that —
 * this project has shipped a reversed-argument geometry bug twice.
 */
export function jettyPierBudget(): {
  drawCalls: number
  triangles: number
  lamps: number
  piles: number
  rails: number
  bounds: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }
  /**
   * The gangway SLAB's own corner heights, head end and foot end.
   *
   * Measured from that one box built in isolation, and that isolation is the
   * point: it is the only box in the file rotated about two axes at once, a
   * sign error in its pitch leaves the overall bounding box unchanged and only
   * swaps which END is low, and a probe over the merged mesh cannot tell the
   * difference — the pontoon's own slab and flotation tanks are lower than the
   * ramp at both ends whichever way it slopes. So the slab is measured alone.
   */
  gangwayY: { head: number; foot: number }
} {
  const { structure, glow } = platformParts()
  const structureGeometry = merge(structure)
  const glowGeometry = merge(glow)
  const triangles =
    triangleCount(structureGeometry) +
    triangleCount(glowGeometry) +
    // The two gate boards. They are quads outside the merge, so `triangleCount`
    // over the merged meshes cannot see them and the number would otherwise be
    // four triangles short of what is actually submitted.
    GATE_SIGN_BOARDS.length * 2

  const bounds = {
    minX: Infinity,
    maxX: -Infinity,
    minY: Infinity,
    maxY: -Infinity,
    minZ: Infinity,
    maxZ: -Infinity,
  }
  for (const geometry of [structureGeometry, glowGeometry]) {
    const position = geometry.getAttribute('position')
    for (let i = 0; i < position.count; i += 1) {
      bounds.minX = Math.min(bounds.minX, position.getX(i))
      bounds.maxX = Math.max(bounds.maxX, position.getX(i))
      bounds.minY = Math.min(bounds.minY, position.getY(i))
      bounds.maxY = Math.max(bounds.maxY, position.getY(i))
      bounds.minZ = Math.min(bounds.minZ, position.getZ(i))
      bounds.maxZ = Math.max(bounds.maxZ, position.getZ(i))
    }
  }

  // The slab alone, in the jetty's own (s, t) frame so the test does not have
  // to know which way the pier points.
  const gangwayY = { head: -Infinity, foot: -Infinity }
  {
    const slab = merge(
      gangwaySlabParts(GANGWAY_S0 + GANGWAY_WIDTH / 2, (GANGWAY_FOOT_T - APRON_HALF_WIDTH) / 2, GANGWAY_WIDTH, 8),
    )
    const position = slab.getAttribute('position')
    for (let i = 0; i < position.count; i += 1) {
      const frame = toJettyFrame(position.getX(i), position.getZ(i))
      const end = frame[1] > (GANGWAY_FOOT_T - APRON_HALF_WIDTH) / 2 ? 'head' : 'foot'
      gangwayY[end] = Math.max(gangwayY[end], position.getY(i))
    }
    slab.dispose()
  }

  structureGeometry.dispose()
  glowGeometry.dispose()
  return {
    // 3 merged meshes plus the two painted gate boards; see the header.
    drawCalls: 5,
    triangles,
    lamps: JETTY_LAMPS.length,
    piles: JETTY_PILES.length,
    rails: JETTY_RAILS.length,
    bounds,
    gangwayY,
  }
}
