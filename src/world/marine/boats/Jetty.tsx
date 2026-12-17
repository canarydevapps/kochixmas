/**
 * The Tourist Boat Jetty — OSM way/798506493, "Tourist Boat Jetty", the pier
 * the Marine Drive Tourist Boat Association works out of.
 *
 * ---------------------------------------------------------------------------
 * THE CENTRELINE IS DATA. THIS FILE CONTAINS NO WORLD COORDINATES.
 *
 * The pier is built along whatever `line` it is handed, shore end first, in
 * world metres. Every pile, post, lamp, finger berth and moored boat is placed
 * in that line's own frame, so moving the survey moves the jetty and nothing
 * has to be edited here.
 *
 * ---------------------------------------------------------------------------
 * DRAW-CALL BUDGET: 2, and no per-frame work at all
 *
 *   1. structure — deck, piles, roofed walkway, railings, finger berths, the
 *      ticket hut, the people waiting on it, AND the moored boats with their
 *      passengers, all merged into one vertex-coloured geometry.
 *   2. lamps — one Points system: the pier lights and the moored boats' canopy
 *      bulbs together.
 *
 * The moored boats are baked into the static mesh rather than instanced and
 * animated. A boat lying against a pier's fenders with its painter made fast
 * barely moves relative to the pier, and baking it buys the whole jetty a
 * frame loop of exactly nothing — which matters more than two centimetres of
 * bob that nobody can see.
 *
 * NO three.js LIGHTS, for the same reason as the boats: the surfaces a lamp
 * falls on are painted as though it does, and the lamps themselves are additive
 * sprites.
 */

import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BufferGeometry,
  CanvasTexture,
  Color,
  Euler,
  Matrix4,
  Vector3,
  type Mesh,
  type MeshStandardMaterial,
  type Points,
  type PointsMaterial,
  type Texture,
} from 'three'
import { registerReflectors, releaseReflectors } from '../water/datum'
import type { Reflector } from '../water/reflections'
import {
  BULB_OFFSETS,
  PAINT,
  SEAT_OFFSETS,
  box,
  buildBoatBody,
  figureParts,
  merge,
  tintGeometry,
  triangleCount,
  tube,
  type Part,
} from './boatModel'
import { BOAT } from './sailing'

export type JettyProps = {
  /** 0 day, 1 night. Required. This component never reads a clock. */
  night: number
  /** Centreline in world metres, shore end first: ordered [x, z] pairs. */
  line: readonly (readonly [number, number])[]
  /**
   * Deck width, metres. Default 6.
   *
   * NOTE on the survey: way/798506493 is mapped as an AREA about 46 m long and
   * 44 m across, and that extent is the whole facility — the forecourt, the
   * apron and a comb of finger berths — not the deck. A 44 m wide pier would be
   * absurd. The deck is the 6 m walkway down the middle of it; the fingers
   * below account for the rest of the mapped width.
   */
  width?: number
  /** Deck surface above still water, metres. Default 1.55. */
  deckHeight?: number
  /** Boats lying alongside. Default 2. */
  moored?: number
}

/* ------------------------------------------------------------------ *
 * Palette
 * ------------------------------------------------------------------ */

const PIER = {
  /** Cast deck slab, pale so it does not vanish after dark. */
  slab: '#b4ada1',
  plank: '#9c7e58',
  /** Creosoted piles, wet near the water. */
  pile: '#4f4238',
  pileWet: '#38302a',
  post: '#7a6450',
  rail: '#d9cfbd',
  /** Corrugated sheet roof. */
  roof: '#c3cad0',
  /** The underside of the roof, as the strip lights find it. */
  roofUnder: '#ffe6b6',
  hut: '#e8dcc4',
  hutTrim: '#2f6b74',
  sign: '#f2e4c2',
  tyre: '#26282b',
  bollard: '#55504a',
} as const

/** Pale, high-value paints for the moored boats; multiplied, never subtracted. */
const MOORED_TINTS = ['#dff0f7', '#ffe6cd'] as const

/* ------------------------------------------------------------------ *
 * Walking the centreline
 * ------------------------------------------------------------------ */

type Station = {
  x: number
  z: number
  /** Yaw of the deck here; forward is (sin, cos), away from the shore. */
  yaw: number
  /** Metres from the shore end. */
  along: number
  /** Unit vector to the left of forward. */
  leftX: number
  leftZ: number
}

/**
 * Even stations along the centreline. Returns an empty list for a line that
 * cannot be walked, so a bad `line` renders nothing rather than a pier through
 * the origin.
 */
function walkLine(
  line: readonly (readonly [number, number])[],
  spacing: number,
): { stations: Station[]; length: number } {
  const xs: number[] = []
  const zs: number[] = []
  for (const point of line) {
    const x = point[0]
    const z = point[1]
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue
    const n = xs.length
    if (n > 0 && Math.hypot(x - xs[n - 1], z - zs[n - 1]) < 0.05) continue
    xs.push(x)
    zs.push(z)
  }
  if (xs.length < 2) return { stations: [], length: 0 }

  const cumulative = [0]
  for (let i = 1; i < xs.length; i++) {
    cumulative.push(cumulative[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]))
  }
  const length = cumulative[cumulative.length - 1]
  if (!(length > 2)) return { stations: [], length: 0 }

  const steps = Math.max(Math.round(length / spacing), 1)
  const stations: Station[] = []
  for (let k = 0; k <= steps; k++) {
    const along = (length * k) / steps
    let i = 0
    while (i < xs.length - 2 && cumulative[i + 1] < along) i++
    const segment = cumulative[i + 1] - cumulative[i]
    const t = segment > 1e-6 ? (along - cumulative[i]) / segment : 0
    const dx = xs[i + 1] - xs[i]
    const dz = zs[i + 1] - zs[i]
    const len = Math.hypot(dx, dz) || 1
    const yaw = Math.atan2(dx / len, dz / len)
    stations.push({
      x: xs[i] + dx * t,
      z: zs[i] + dz * t,
      yaw,
      along,
      // Left of forward with y up: (cos yaw, -sin yaw).
      leftX: Math.cos(yaw),
      leftZ: -Math.sin(yaw),
    })
  }
  return { stations, length }
}

/* ------------------------------------------------------------------ *
 * Building the pier
 * ------------------------------------------------------------------ */

/** Spacing of the pile bents and the canopy posts, metres. */
const BENT_SPACING = 5.5
/** Roof above the deck, metres. */
const ROOF_CLEAR = 2.5
/** Low landing at the berths, so people step DOWN into a boat, not off a wall. */
const LANDING_DROP = 0.7

type Berth = {
  /** Where the finger meets the deck. */
  station: Station
  /** +1 for a finger to the left of forward, -1 to the right. */
  side: number
  /** Finger length, metres. */
  reach: number
}

function pierParts(
  stations: readonly Station[],
  width: number,
  deckY: number,
  berths: readonly Berth[],
): Part[] {
  const parts: Part[] = []
  const half = width / 2
  const slabTop = deckY
  const slabThickness = 0.26

  /* --- deck: one slab per station gap, so it follows a bent line --------- */
  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i]
    const b = stations[i + 1]
    const run = Math.hypot(b.x - a.x, b.z - a.z)
    parts.push(
      box(
        width,
        slabThickness,
        run + 0.12,
        PIER.slab,
        (a.x + b.x) / 2,
        slabTop - slabThickness / 2,
        (a.z + b.z) / 2,
        0,
        a.yaw,
        0,
      ),
    )
    // Timber decking laid over the slab, which is what you actually walk on.
    parts.push(
      box(
        width - 0.3,
        0.06,
        run + 0.08,
        PIER.plank,
        (a.x + b.x) / 2,
        slabTop + 0.03,
        (a.z + b.z) / 2,
        0,
        a.yaw,
        0,
      ),
    )
  }

  /* --- piles: a bent either side every few metres ------------------------ */
  for (const station of stations) {
    if (station.along % BENT_SPACING > BENT_SPACING * 0.5 && station.along > 0.1) continue
    for (const side of [1, -1]) {
      const px = station.x + station.leftX * (half - 0.45) * side
      const pz = station.z + station.leftZ * (half - 0.45) * side
      // Above water and below it are two different colours: a pile is black and
      // weeded where it is wet, and that line is most of what says "pier".
      parts.push(tube(0.19, deckY + 0.6, PIER.pile, px, (deckY - 0.6) / 2 + 0.3, pz, 0, 0, 0, 6))
      parts.push(tube(0.21, 0.75, PIER.pileWet, px, -0.1, pz, 0, 0, 0, 6))
    }
  }

  /* --- roofed walkway ---------------------------------------------------- */
  const roofY = slabTop + ROOF_CLEAR
  for (const station of stations) {
    if (station.along % BENT_SPACING > BENT_SPACING * 0.5 && station.along > 0.1) continue
    for (const side of [1, -1]) {
      const px = station.x + station.leftX * (half - 0.55) * side
      const pz = station.z + station.leftZ * (half - 0.55) * side
      parts.push(
        tube(0.07, ROOF_CLEAR, PIER.post, px, slabTop + ROOF_CLEAR / 2, pz, 0, 0, 0, 5),
      )
    }
  }
  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i]
    const b = stations[i + 1]
    const run = Math.hypot(b.x - a.x, b.z - a.z)
    const mx = (a.x + b.x) / 2
    const mz = (a.z + b.z) / 2
    // Liner first, so the surface the strip lights fall on is the warm one.
    parts.push(box(width - 0.5, 0.04, run + 0.1, PIER.roofUnder, mx, roofY + 0.02, mz, 0, a.yaw, 0))
    parts.push(box(width - 0.4, 0.09, run + 0.1, PIER.roof, mx, roofY + 0.09, mz, 0, a.yaw, 0))
    // Railings down both open edges.
    for (const side of [1, -1]) {
      const rx = mx + a.leftX * half * side
      const rz = mz + a.leftZ * half * side
      parts.push(box(0.07, 0.08, run + 0.1, PIER.rail, rx, slabTop + 1.05, rz, 0, a.yaw, 0))
      parts.push(box(0.06, 0.06, run + 0.1, PIER.rail, rx, slabTop + 0.55, rz, 0, a.yaw, 0))
    }
  }

  /* --- finger berths ------------------------------------------------------ */
  for (const berth of berths) {
    const { station, side, reach } = berth
    const fingerY = slabTop - LANDING_DROP
    const dirX = station.leftX * side
    const dirZ = station.leftZ * side
    const cx = station.x + dirX * (half + reach / 2)
    const cz = station.z + dirZ * (half + reach / 2)
    // A finger runs across the deck, so its own yaw is the deck's turned 90.
    const fingerYaw = station.yaw + (side > 0 ? Math.PI / 2 : -Math.PI / 2)
    parts.push(box(2.6, 0.2, reach, PIER.slab, cx, fingerY - 0.1, cz, 0, fingerYaw, 0))
    parts.push(box(2.3, 0.06, reach - 0.1, PIER.plank, cx, fingerY + 0.03, cz, 0, fingerYaw, 0))
    // Steps down from the deck to the landing.
    for (let s = 0; s < 3; s++) {
      const sx = station.x + dirX * (half - 0.9 + s * 0.42)
      const sz = station.z + dirZ * (half - 0.9 + s * 0.42)
      parts.push(
        box(2.0, 0.08, 0.42, PIER.plank, sx, slabTop - (s + 1) * (LANDING_DROP / 3), sz, 0, fingerYaw, 0),
      )
    }
    // Piles and fender tyres along the finger.
    for (let s = 0; s <= 2; s++) {
      const d = half + 1.4 + s * ((reach - 2.2) / 2)
      const px = station.x + dirX * d
      const pz = station.z + dirZ * d
      parts.push(tube(0.16, fingerY + 0.7, PIER.pile, px + station.leftZ * 1.2 * side, (fingerY - 0.7) / 2 + 0.35, pz - station.leftX * 1.2 * side, 0, 0, 0, 6))
      parts.push(
        tube(0.2, 0.12, PIER.tyre, px + Math.sin(fingerYaw + Math.PI / 2) * 1.35, fingerY - 0.2, pz + Math.cos(fingerYaw + Math.PI / 2) * 1.35, 0, fingerYaw, Math.PI / 2, 7),
      )
      parts.push(
        tube(0.2, 0.12, PIER.tyre, px - Math.sin(fingerYaw + Math.PI / 2) * 1.35, fingerY - 0.2, pz - Math.cos(fingerYaw + Math.PI / 2) * 1.35, 0, fingerYaw, Math.PI / 2, 7),
      )
    }
    // A bollard to make fast to.
    parts.push(
      tube(0.1, 0.5, PIER.bollard, station.x + dirX * (half + reach - 0.8), fingerY + 0.25, station.z + dirZ * (half + reach - 0.8), 0, 0, 0, 7),
    )
  }

  /* --- the ticket hut at the shore end ------------------------------------ */
  {
    const shore = stations[0]
    const inward = 3.2
    const hx = shore.x + Math.sin(shore.yaw) * inward
    const hz = shore.z + Math.cos(shore.yaw) * inward
    parts.push(box(2.6, 2.3, 3.0, PIER.hut, hx + shore.leftX * (half + 1.2), slabTop + 1.15, hz + shore.leftZ * (half + 1.2), 0, shore.yaw, 0))
    parts.push(box(3.0, 0.12, 3.4, PIER.hutTrim, hx + shore.leftX * (half + 1.2), slabTop + 2.36, hz + shore.leftZ * (half + 1.2), 0, shore.yaw, 0))
    // The board over the gate. It reads as a sign at distance, which is all a
    // sign has to do when the camera is 60 m away.
    parts.push(box(width * 0.9, 0.62, 0.1, PIER.sign, shore.x, slabTop + ROOF_CLEAR - 0.42, shore.z, 0, shore.yaw, 0))
  }

  return parts
}

/**
 * People. A jetty with nobody on it reads as abandoned, which on New Year's Eve
 * is exactly wrong — so there is a queue at the gate, a few waiting under the
 * roof, and somebody stepping down into each boat.
 */
function peopleParts(
  stations: readonly Station[],
  width: number,
  deckY: number,
  berths: readonly Berth[],
): Part[] {
  const parts: Part[] = []
  const half = width / 2
  const shirts = ['#f2ead8', '#e8c9b0', '#cfdcf0', '#f6dcc0', '#d8ecd6'] as const

  const stand = (x: number, y: number, z: number, yaw: number, who: number) => {
    // `figureParts` builds a SEATED figure; standing it up is a matter of
    // straightening the legs, which is cheaper than a second rig and reads
    // correctly at the distance this jetty is ever seen from.
    const shirt = shirts[who % shirts.length]
    const matrix = new Matrix4().makeRotationFromEuler(new Euler(0, yaw, 0))
    matrix.setPosition(x, y, z)
    for (const part of figureParts(0.04, (who % 3) * 0.3 - 0.3, shirt)) {
      part.geometry.applyMatrix4(matrix)
      parts.push(part)
    }
    // Legs, straight down from the hips the seated rig leaves at y ~ 0.
    for (const sign of [1, -1]) {
      parts.push(
        box(0.14, 0.86, 0.16, PAINT.cloth, x + Math.cos(yaw) * sign * 0.11, y - 0.44, z - Math.sin(yaw) * sign * 0.11, 0, yaw, 0),
      )
    }
  }

  // Waiting along the deck, spread down its length and off to the sides.
  let who = 0
  for (let i = 1; i < stations.length - 1; i++) {
    const station = stations[i]
    const people = 1 + (i % 3)
    for (let p = 0; p < people; p++) {
      const across = ((p % 2 === 0 ? 1 : -1) * (half - 0.9) * (0.4 + 0.5 * ((p + i) % 3))) / 1.2
      const alongJitter = ((i * 7 + p * 3) % 5) * 0.4 - 0.8
      stand(
        station.x + station.leftX * across + Math.sin(station.yaw) * alongJitter,
        deckY + 0.95,
        station.z + station.leftZ * across + Math.cos(station.yaw) * alongJitter,
        station.yaw + ((who % 4) - 1.5) * 0.6,
        who++,
      )
    }
  }

  // Boarding: one on the steps, one already on the finger.
  for (const berth of berths) {
    const dirX = berth.station.leftX * berth.side
    const dirZ = berth.station.leftZ * berth.side
    const stepD = half - 0.3
    stand(
      berth.station.x + dirX * stepD,
      deckY - LANDING_DROP * 0.45 + 0.95,
      berth.station.z + dirZ * stepD,
      berth.station.yaw + berth.side * Math.PI * 0.5,
      who++,
    )
    const landingD = half + 2.2
    stand(
      berth.station.x + dirX * landingD,
      deckY - LANDING_DROP + 0.95,
      berth.station.z + dirZ * landingD,
      berth.station.yaw + berth.side * Math.PI * 0.5,
      who++,
    )
  }

  return parts
}

/**
 * Boats lying alongside the fingers, baked into the static mesh with their
 * passengers already aboard. Returns the parts and the world positions of
 * every canopy bulb, so the lamp system can carry them too.
 */
function mooredParts(
  berths: readonly Berth[],
  width: number,
): { parts: Part[]; bulbs: number[] } {
  const parts: Part[] = []
  const bulbs: number[] = []
  const half = width / 2
  const scratch = new Vector3()

  berths.forEach((berth, index) => {
    const dirX = berth.station.leftX * berth.side
    const dirZ = berth.station.leftZ * berth.side
    // Alongside the finger, a fender's width off it, bow out towards the water.
    const standOff = 2.2
    const alongFinger = half + berth.reach * 0.48
    const boatX =
      berth.station.x + dirX * alongFinger + Math.sin(berth.station.yaw) * standOff * (index % 2 === 0 ? 1 : -1)
    const boatZ =
      berth.station.z + dirZ * alongFinger + Math.cos(berth.station.yaw) * standOff * (index % 2 === 0 ? 1 : -1)
    const yaw = berth.station.yaw + berth.side * Math.PI * 0.5
    const matrix = new Matrix4().makeRotationFromEuler(new Euler(0, yaw, 0))
    // A moored boat still floats: it sits at the waterline, not on the deck.
    matrix.setPosition(boatX, 0, boatZ)

    const body = tintGeometry(buildBoatBody(), MOORED_TINTS[index % MOORED_TINTS.length])
    body.applyMatrix4(matrix)
    parts.push({ geometry: body, color: new Color('#ffffff') })

    // Four aboard, waiting to cast off.
    for (let seat = 0; seat < 4; seat++) {
      const offset = SEAT_OFFSETS[seat]
      const world = new Matrix4().multiplyMatrices(matrix, new Matrix4().makeTranslation(offset[0], offset[1], offset[2]))
      world.multiply(new Matrix4().makeRotationY(((seat % 2) - 0.5) * 0.4))
      for (const part of figureParts(0.1, (seat % 3) * 0.28 - 0.28, '#efe4cd')) {
        part.geometry.applyMatrix4(world)
        parts.push(part)
      }
    }

    for (const offset of BULB_OFFSETS) {
      scratch.set(offset[0], offset[1], offset[2]).applyMatrix4(matrix)
      bulbs.push(scratch.x, scratch.y, scratch.z)
    }

    // Painter made fast to the bollard, so the boat is visibly tied up.
    parts.push(
      tube(
        0.035,
        3.0,
        PAINT.rope,
        boatX + Math.sin(yaw) * (BOAT.length * 0.45) - dirX * 0.9,
        0.5,
        boatZ + Math.cos(yaw) * (BOAT.length * 0.45) - dirZ * 0.9,
        Math.PI / 2.4,
        yaw,
        0,
        5,
      ),
    )
  })

  return { parts, bulbs }
}

/* ------------------------------------------------------------------ *
 * Lamps
 * ------------------------------------------------------------------ */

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
  gradient.addColorStop(0.28, 'rgba(255,238,200,0.9)')
  gradient.addColorStop(0.6, 'rgba(255,198,120,0.28)')
  gradient.addColorStop(1, 'rgba(255,170,80,0)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 64, 64)
  lampSprite = new CanvasTexture(canvas)
  return lampSprite
}

/* ------------------------------------------------------------------ *
 * The component
 * ------------------------------------------------------------------ */

export default function Jetty({
  night,
  line,
  width = 6,
  deckHeight = 1.55,
  moored = 2,
}: JettyProps) {
  const structure = useRef<Mesh>(null)
  const lamps = useRef<Points>(null)
  const sprite = useMemo(() => lampTexture(), [])

  const built = useMemo(() => {
    const { stations, length } = walkLine(line, 2.2)
    if (stations.length < 2) {
      return {
        geometry: null as BufferGeometry | null,
        positions: null,
        colors: null,
        reflectors: null as Reflector[] | null,
        length: 0,
      }
    }

    /* --- where the finger berths go, derived from the line's own length --- */
    const berths: Berth[] = []
    const wanted = Math.max(0, Math.round(moored))
    for (let i = 0; i < wanted; i++) {
      // Spread down the seaward two-thirds, alternating sides, as the surveyed
      // comb does — its finger tips appear on both sides of the walkway.
      const target = length * (0.45 + (0.4 * i) / Math.max(wanted, 1))
      let nearest = stations[0]
      for (const station of stations) {
        if (Math.abs(station.along - target) < Math.abs(nearest.along - target)) {
          nearest = station
        }
      }
      berths.push({ station: nearest, side: i % 2 === 0 ? 1 : -1, reach: 9.5 })
    }

    const { parts: boats, bulbs: boatBulbs } = mooredParts(berths, width)
    const parts: Part[] = [
      ...pierParts(stations, width, deckHeight, berths),
      ...peopleParts(stations, width, deckHeight, berths),
      ...boats,
    ]
    const geometry = merge(parts)

    /* --- lamps: the pier strip lights, then the moored boats' bulbs -------- */
    const positions: number[] = []
    const tints: number[] = []
    const warm = new Color('#ffdf9f')
    const cool = new Color('#ffeccb')
    const half = width / 2
    for (const station of stations) {
      if (station.along % BENT_SPACING > BENT_SPACING * 0.5 && station.along > 0.1) continue
      for (const side of [1, -1]) {
        positions.push(
          station.x + station.leftX * (half - 0.6) * side,
          deckHeight + ROOF_CLEAR - 0.14,
          station.z + station.leftZ * (half - 0.6) * side,
        )
        const colour = side > 0 ? warm : cool
        tints.push(colour.r, colour.g, colour.b)
      }
    }
    for (let i = 0; i < boatBulbs.length; i += 3) {
      positions.push(boatBulbs[i], boatBulbs[i + 1], boatBulbs[i + 2])
      tints.push(warm.r, warm.g, warm.b)
    }

    /*
     * A subsample of the same lamps, offered to the water to reflect.
     *
     * Every third one: the water keeps two dozen reflectors in total and shares
     * them with seventy promenade globes and fourteen boat lanterns, so a pier
     * that claimed one slot per lamp would crowd out the whole shore. Every
     * third still reads as a lit pier running out over the water, which is all
     * its reflection has to say.
     */
    const reflectors: Reflector[] = []
    for (let i = 0; i < positions.length; i += 9) {
      reflectors.push({
        x: positions[i],
        y: positions[i + 1],
        z: positions[i + 2],
        color: '#ffdf9f',
        intensity: 0.85,
      })
    }

    return {
      geometry,
      positions: new Float32Array(positions),
      colors: new Float32Array(tints),
      reflectors,
      length,
    }
  }, [line, width, deckHeight, moored])

  useEffect(() => {
    const reflectors = built.reflectors
    if (!reflectors || reflectors.length === 0) return
    registerReflectors('jetty', reflectors)
    return () => releaseReflectors('jetty')
  }, [built])

  useEffect(() => {
    const geometry = built.geometry
    return () => {
      geometry?.dispose()
    }
  }, [built])

  useEffect(() => {
    if (!built.geometry) {
      console.warn('[Jetty] the centreline could not be walked — nothing is rendered.')
      return
    }
    if (triangleCount(built.geometry) < 1) {
      console.error('[Jetty] the pier merged to nothing. Check boatModel.merge().')
    }
  }, [built])

  useEffect(() => {
    const material = structure.current?.material as MeshStandardMaterial | undefined
    if (material) material.emissiveIntensity = 0.05 + 0.2 * night
    const lampMaterial = lamps.current?.material as PointsMaterial | undefined
    if (lampMaterial) {
      lampMaterial.opacity = 0.1 + 0.9 * night
      lampMaterial.size = 0.3 + 0.26 * night
    }
  }, [night])

  if (!built.geometry || !built.positions || !built.colors) return null

  return (
    <group name="canary-boat-jetty">
      <mesh ref={structure} geometry={built.geometry} receiveShadow>
        <meshStandardMaterial
          vertexColors
          roughness={0.88}
          metalness={0.02}
          emissive="#45321a"
          emissiveIntensity={0.05 + 0.2 * night}
        />
      </mesh>

      <points ref={lamps} frustumCulled={false}>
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
          size={0.3 + 0.26 * night}
          opacity={0.1 + 0.9 * night}
        />
      </points>
    </group>
  )
}

/**
 * The real budget, built from the same code the component uses rather than
 * counted by hand, so the number in the header cannot drift from the geometry.
 */
export function jettyBudget(
  line: readonly (readonly [number, number])[],
  width = 6,
  deckHeight = 1.55,
  moored = 2,
): { drawCalls: number; triangles: number; deckLength: number; lamps: number } {
  const { stations, length } = walkLine(line, 2.2)
  if (stations.length < 2) return { drawCalls: 0, triangles: 0, deckLength: 0, lamps: 0 }
  const berths: Berth[] = []
  const wanted = Math.max(0, Math.round(moored))
  for (let i = 0; i < wanted; i++) {
    const target = length * (0.45 + (0.4 * i) / Math.max(wanted, 1))
    let nearest = stations[0]
    for (const station of stations) {
      if (Math.abs(station.along - target) < Math.abs(nearest.along - target)) nearest = station
    }
    berths.push({ station: nearest, side: i % 2 === 0 ? 1 : -1, reach: 9.5 })
  }
  const boats = mooredParts(berths, width)
  const geometry = merge([
    ...pierParts(stations, width, deckHeight, berths),
    ...peopleParts(stations, width, deckHeight, berths),
    ...boats.parts,
  ])
  const triangles = triangleCount(geometry)
  geometry.dispose()
  let lamps = boats.bulbs.length / 3
  for (const station of stations) {
    if (station.along % BENT_SPACING > BENT_SPACING * 0.5 && station.along > 0.1) continue
    lamps += 2
  }
  return { drawCalls: 2, triangles, deckLength: length, lamps }
}
