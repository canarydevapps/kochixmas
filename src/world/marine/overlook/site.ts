/**
 * THE BRIDGEHEAD OVERLOOKS — the four places a visitor stops to watch the
 * river, and everything that furnishes them.
 *
 * The brief: "put some 2 light benches in both side, and a people can stand and
 * watch river and boats sit and all options give, give a life to this area."
 * So each bank of the channel gets a paved apron either side of the bridge
 * approach, a parapet at the water, a bench facing the water, lamps, festoons,
 * bins and planting — and a stone VIEWING BAY corbelled off the abutment at
 * deck level, reached through a gap in the bridge handrail, where you stand
 * 2.4 m up at the channel's edge and watch the boats pass under you.
 *
 * NOTHING HERE IS A HARD-CODED COORDINATE. Every number below is an offset
 * from the bridge's published navigation contract (`BRIDGE_NAV` — deck centre,
 * deck y, clear half width, half length, ramp length) and from the channel
 * polygon in `composition`. The bridge has moved twice already and another
 * module is rebuilding its ramps and arch as this is written; this file has to
 * survive that, so it is handed the contract rather than importing a copy.
 *
 * WHY THE CONTRACT IS A PARAMETER. `navigation/festivalSolids` is where
 * `BRIDGE_NAV` lives, and it is also what has to register these solids. If
 * this module imported it, the two would form a module cycle whose top-level
 * `const` initialisation order is undefined — a real crash, not a style
 * point. `Solid` is imported as a TYPE only (erased at build), and the
 * contract comes in as an argument. There is exactly one caller, so there is
 * still exactly one source of truth.
 *
 * FRAME: world metres, +x east, +z south, y = 0 at ground. No transform.
 *
 * Pure data: no three.js, no React, no JSX, so every placement in here can be
 * measured in plain Node. `build.ts` turns it into geometry.
 */

import { CANAL_RECT, CHANNEL, OPEN_WATER } from '../composition'
import { touchesKochiSign } from '../../kochisign/site'
// Type only — erased at build time, so no runtime import and no module cycle.
import type { Solid } from '../../navigation/festivalSolids'

/* ------------------------------------------------------------ contract --- */

/**
 * The slice of `BRIDGE_NAV` this module needs. Declared structurally so the
 * dependency runs one way: navigation hands us its contract, we hand back
 * furniture and the height of the viewing-bay floors.
 */
export type BridgeDeckContract = {
  /** Deck centre, world metres. */
  readonly x: number
  readonly z: number
  /** Walking surface, world y. Flat along the whole span. */
  readonly deckY: number
  /** Half the clear width between the handrails, along world x. */
  readonly halfWidth: number
  /** Half the deck plate's length, along world z. */
  readonly halfLength: number
  /** Length of each approach ramp, metres, from the deck end. */
  readonly approachLength: number
  /**
   * Where the bridge breaks its own approach parapet for a gate onto the apron:
   * metres past the deck end, near edge then far.
   *
   * Comes down the contract, like everything else here, because the bridge
   * module owns the parapet and DRAWS that gap. `railRuns` below cuts the solid
   * railing from the same two numbers, so the drawn rail and the rail a body
   * meets cannot drift apart.
   */
  readonly gate: { readonly near: number; readonly far: number }
}

/* -------------------------------------------------------------- tuning --- */

/**
 * How far a viewing bay reaches outboard of the handrail line, metres.
 *
 * It has nowhere else to go. The bay hangs off the ABUTMENT — the last
 * `ABUTMENT_OVERLAP` metres of deck, which sit on dry bank — so its depth
 * along the channel is fixed by the bank and only its width is free. 2.6 m
 * leaves 2.1 m of standing room once the parapet takes its share, which is two
 * people at the rail and room to turn round behind them.
 */
const BAY_WIDTH = 3.0

/**
 * How far the bay's water-side parapet stops short of the channel edge.
 *
 * The shore line is a solid in navigation, a 0.1 m capsule laid on the water's
 * edge. 0.35 m keeps the bay's parapet clear of it with 0.3 m to spare, so the
 * two never fight over the same body, and keeps every bay FOUNDATION on dry
 * bank — which is the hard rule for this whole site.
 */
const BAY_WATER_SETBACK = 0.35

/** Parapet wall: 1.05 m to the top of the coping, 0.3 m thick. Lean height. */
const PARAPET_HEIGHT = 1.05
const PARAPET_THICKNESS = 0.3

/**
 * How far an apron reaches outboard of the handrail line, metres — WANTED.
 * The east aprons do not get it: `dryReach` clips them off the backwaters.
 */
const APRON_REACH = 8.1

/** Clear bank left between an apron's edge and open water, metres. */
const WATER_MARGIN = 0.8

/** How far an apron's paving stops short of the channel edge. */
const APRON_WATER_SETBACK = 0.2

/** An edge within this of water gets a parapet rather than a kerb. */
const PARAPET_TRIGGER = 2.5

/** Lamp post height to the crossarm, metres. */
export const LAMP_HEIGHT = 4.2

/** Bench centre, measured inland from the channel edge. */
const BENCH_SETBACK = 4.2

/** Half the length of a bench's seat, metres. */
export const BENCH_HALF_LENGTH = 0.9
/** Half a bench's depth, metres. */
export const BENCH_HALF_DEPTH = 0.35

/** Bollard light pitch along a parapet, metres. */
const BOLLARD_PITCH = 1.8

/**
 * Clear bank left between a piece of furniture and the edge of its apron.
 *
 * 0.8 m, because the east aprons carry a parapet along their outboard edge as
 * well — they are a strip of bank between the bridge and the backwaters — and
 * a bench that ends 20 cm short of a wall is a bench nobody can walk past.
 */
const FURNITURE_MARGIN = 0.8

/* ---------------------------------------------------------------- water --- */

type Ring = readonly (readonly [number, number])[]

/**
 * Even-odd point-in-polygon, written out here rather than imported.
 *
 * `festivalSolids.inWater` is the same test, and importing it would be the
 * cycle this file exists to avoid. The duplication is deliberate in a second
 * way too: the verification script checks every placement against
 * `festivalSolids.inWater`, so two independent implementations have to agree
 * before anything ships.
 */
function inRing(ring: Ring, x: number, z: number): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]
    const b = ring[i]
    if (a[1] > z !== b[1] > z && x < a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) {
      inside = !inside
    }
  }
  return inside
}

/** True over the channel or the backwaters. */
function wet(x: number, z: number): boolean {
  return inRing(CHANNEL, x, z) || inRing(OPEN_WATER, x, z)
}

/** The channel's two banks, as world z. Read from the polygon, never assumed. */
function channelBanks(): { south: number; north: number } {
  let south = -Infinity
  let north = Infinity
  // The canal's own rectangle, not `CHANNEL`: that one has the Pappanji's bay
  // cut into its north bank, and the back of the bay is not the canal's bank.
  for (const p of CANAL_RECT) {
    if (p[1] > south) south = p[1]
    if (p[1] < north) north = p[1]
  }
  return { south, north }
}

/**
 * How far dry bank reaches outboard of the handrail line over a z range.
 *
 * Walks outward in 10 cm steps and stops at the first wet sample, then backs
 * off `WATER_MARGIN`. Seven samples across the z range, because the backwater's
 * west edge is not parallel to anything — it tracks the walkway.
 */
function dryReach(
  nav: BridgeDeckContract,
  xSign: 1 | -1,
  z0: number,
  z1: number,
  want: number,
): number {
  const edge = nav.x + xSign * nav.halfWidth
  const limit = Math.round((want + WATER_MARGIN + 1) * 10)
  for (let step = 0; step <= limit; step += 1) {
    const x = edge + xSign * (step / 10)
    for (let k = 0; k <= 6; k += 1) {
      if (wet(x, z0 + ((z1 - z0) * k) / 6)) {
        return Math.max(0, Math.min(want, (step - 1) / 10 - WATER_MARGIN))
      }
    }
  }
  return want
}

/** True if open water comes within `PARAPET_TRIGGER` of this edge. */
function edgeFacesWater(x: number, xSign: 1 | -1, z0: number, z1: number): boolean {
  for (let k = 0; k <= 8; k += 1) {
    if (wet(x + xSign * PARAPET_TRIGGER, z0 + ((z1 - z0) * k) / 8)) return true
  }
  return false
}

/* ----------------------------------------------------------------- data --- */

/** An axis-aligned rectangle in plan, world metres. `x0 < x1`, `z0 < z1`. */
export type Rect = {
  readonly x0: number
  readonly x1: number
  readonly z0: number
  readonly z1: number
}

/** A paved apron at one quadrant of the crossing. */
export type Apron = Rect & {
  readonly id: string
  /** 'south' or 'north' bank of the channel. */
  readonly bank: 'south' | 'north'
  /** Which way is outboard, away from the bridge corridor, along x. */
  readonly xSign: 1 | -1
  /** Which way is inland, away from the water, along z. */
  readonly zSign: 1 | -1
  /**
   * True when this apron's OUTBOARD edge faces water too, so it carries a
   * parapet there instead of a kerb. The east aprons do: they are a strip of
   * bank between the bridge and the backwaters.
   */
  readonly hasFlank: boolean
}

/** A run of parapet wall. Axis-aligned: one of the two spans is the length. */
export type ParapetRun = {
  readonly id: string
  readonly x0: number
  readonly x1: number
  readonly z0: number
  readonly z1: number
  /** Top of the coping, world y. Ground-level runs sit on the apron. */
  readonly baseY: number
  /** Unit vector away from the water, for anything placed behind the wall. */
  readonly inward: readonly [number, number]
}

/** A bench, facing the water. */
export type BenchSpot = {
  readonly id: string
  readonly x: number
  readonly z: number
  /** Unit direction the sitter looks, in plan. */
  readonly view: readonly [number, number]
  /** Rotation about +y that turns the bench model's local -z onto `view`. */
  readonly yaw: number
}

/** A lamp post. */
export type LampSpot = {
  readonly id: string
  readonly x: number
  readonly z: number
  readonly height: number
}

/** A litter bin. */
export type BinSpot = { readonly id: string; readonly x: number; readonly z: number }

/** A kerbed planting bed. */
export type PlanterSpot = Rect & { readonly id: string }

/** A low bollard light along a parapet. */
export type BollardSpot = { readonly id: string; readonly x: number; readonly z: number }

/** A festoon span, as a pair of lamp ids. */
export type FestoonSpan = readonly [string, string]

/**
 * A viewing bay: a stone balcony corbelled off the abutment, its floor level
 * with the deck, open towards the deck and walled on the other three sides.
 *
 * It is SOLID to the ground on purpose. Navigation's solids have no vertical
 * extent (see `festivalSolids`' header), so a thing cannot be walk-under in one
 * place and stand-on in another; a bay you could walk beneath would need a
 * parapet that was an invisible wall at ground level. A masonry bastion is both
 * the honest structure for a bridge abutment and the one the 2D solid table can
 * describe without lying.
 */
export type ViewingBay = Rect & {
  readonly id: string
  /**
   * True when the walking surface stands clear of the bank, so the bay has to
   * be a masonry bastion reached from the deck through a gap in the handrail.
   *
   * False when the deck is FLUSH with the bank — which it is in this
   * composition, by the pin `DEFAULT_DECK_HEIGHT = SEA_WALL_DROP` — and the bay
   * is instead a kerbed belvedere terrace in the apron, entered from the bank.
   * Which side opens is not a style choice: it is the only side a visitor can
   * step in from, and getting it wrong either walls the bay off or leaves a
   * 2.4 m drop at its gate. Both cases are built, because the deck height has
   * already changed twice on this project.
   */
  readonly raised: boolean
  /** Floor, world y — the deck surface. */
  readonly floorY: number
  /** The x of the open side, where the handrail gap is. */
  readonly mouthX: number
  /** Which way is outboard from the mouth, along x. */
  readonly xSign: 1 | -1
  /** The z of the water-facing end — the parapet you lean on. */
  readonly waterZ: number
  /**
   * Where the bay's two end parapets STOP, short of the mouth.
   *
   * A parapet that ran to `mouthX` would put its end cap — half a wall thick —
   * inside the 3.8 m running width, which is the one thing nothing here may do.
   * It lands on the deck PLATE's edge instead, half the parapet plus 5 cm
   * outboard of the clear width, so the masonry butts the deck with no gap and
   * no intrusion.
   */
  readonly kerbX: number
}

export type OverlookSite = {
  readonly nav: BridgeDeckContract
  readonly aprons: readonly Apron[]
  readonly bays: readonly ViewingBay[]
  readonly parapets: readonly ParapetRun[]
  readonly benches: readonly BenchSpot[]
  readonly lamps: readonly LampSpot[]
  readonly bins: readonly BinSpot[]
  readonly planters: readonly PlanterSpot[]
  readonly bollards: readonly BollardSpot[]
  readonly festoons: readonly FestoonSpan[]
  /** The channel's banks, as found in the polygon. */
  readonly banks: { readonly south: number; readonly north: number }
}

/* -------------------------------------------------------------- builder --- */

function buildSite(nav: BridgeDeckContract): OverlookSite {
  const banks = channelBanks()
  // Does the walking surface stand clear of the bank? World ground is y = 0, so
  // this is just the deck height, and a step a person can take is not "clear".
  const raised = nav.deckY > 0.3
  const aprons: Apron[] = []
  const bays: ViewingBay[] = []
  const parapets: ParapetRun[] = []
  const benches: BenchSpot[] = []
  const lamps: LampSpot[] = []
  const bins: BinSpot[] = []
  const planters: PlanterSpot[] = []
  const bollards: BollardSpot[] = []
  const festoons: FestoonSpan[] = []

  for (const bank of ['south', 'north'] as const) {
    // Inland is +z on the south bank (towards the camera) and -z on the north.
    const zSign: 1 | -1 = bank === 'south' ? 1 : -1
    const waterEdge = bank === 'south' ? banks.south : banks.north
    const deckEnd = nav.z + zSign * nav.halfLength
    const approachFoot = deckEnd + zSign * nav.approachLength

    // The apron runs from just off the water to the foot of the ramp, so its
    // paving meets the promenade on the south bank instead of stopping in a
    // field. Both ends are derived; neither is a chosen z.
    const apronWaterZ = waterEdge + zSign * APRON_WATER_SETBACK
    const apronFarZ = approachFoot

    for (const xSign of [-1, 1] as const) {
      const side = xSign < 0 ? 'w' : 'e'
      const id = `${bank[0]}${side}`
      const inX = nav.x + xSign * nav.halfWidth
      const reach = dryReach(
        nav,
        xSign,
        Math.min(apronWaterZ, apronFarZ),
        Math.max(apronWaterZ, apronFarZ),
        APRON_REACH,
      )
      const outX = inX + xSign * reach
      const hasFlank = edgeFacesWater(outX, xSign, apronWaterZ, apronFarZ)

      const apron: Apron = {
        id,
        bank,
        xSign,
        zSign,
        hasFlank,
        x0: Math.min(inX, outX),
        x1: Math.max(inX, outX),
        z0: Math.min(apronWaterZ, apronFarZ),
        z1: Math.max(apronWaterZ, apronFarZ),
      }
      aprons.push(apron)

      /**
       * Keep a thing of half-extent `extent` on the apron, clear of both edges.
       * The east aprons came out 3 m narrower than the west ones — the
       * backwaters clipped them — so every furniture offset below is a WISH
       * passed through this, not a position.
       */
      const fit = (x: number, extent: number): number =>
        Math.min(
          Math.max(x, apron.x0 + extent + FURNITURE_MARGIN),
          apron.x1 - extent - FURNITURE_MARGIN,
        )

      /* --- the viewing bay, on the abutment ---------------------------- */
      const bayOuterX = inX + xSign * BAY_WIDTH
      const bayWaterZ = waterEdge + zSign * BAY_WATER_SETBACK
      // A RAISED deck gets no bays: the Rainbow Bridge's deck is 3.6 m up and
      // 10 m wide over the water, and IS the viewing platform people stand at
      // the rail of — a masonry bastion beside it would be a second, invented
      // one in the way of its stairs. A flush deck still gets its terraces.
      if (!raised) bays.push({
        id,
        raised,
        floorY: nav.deckY,
        mouthX: inX,
        kerbX: inX + xSign * (PARAPET_THICKNESS / 2 + 0.05),
        xSign,
        waterZ: bayWaterZ,
        x0: Math.min(inX, bayOuterX),
        x1: Math.max(inX, bayOuterX),
        z0: Math.min(bayWaterZ, deckEnd),
        z1: Math.max(bayWaterZ, deckEnd),
      })

      /* --- parapets ---------------------------------------------------- */
      // Along the water, from the apron's outer edge up to the bay, whose own
      // parapet carries on from there one deck height higher.
      const parapetZ = waterEdge + zSign * (APRON_WATER_SETBACK + PARAPET_THICKNESS / 2 + 0.1)
      const flankX = outX - xSign * (PARAPET_THICKNESS / 2 + 0.1)
      parapets.push({
        id: `${id}-water`,
        x0: Math.min(hasFlank ? flankX : outX, bayOuterX),
        x1: Math.max(hasFlank ? flankX : outX, bayOuterX),
        z0: parapetZ,
        z1: parapetZ,
        baseY: 0,
        inward: [0, zSign],
      })
      // The east aprons are a strip of bank between the bridge and the
      // backwaters: their OUTBOARD edge faces water too, and without this it
      // was a 0.9 m drop with nothing on it for 14 m.
      if (hasFlank) {
        parapets.push({
          id: `${id}-flank`,
          x0: flankX,
          x1: flankX,
          z0: Math.min(parapetZ, apronFarZ),
          z1: Math.max(parapetZ, apronFarZ),
          baseY: 0,
          inward: [-xSign, 0],
        })
      }

      /* --- the bench, facing the water --------------------------------- */
      // Outboard of the bay, so the sitter looks down the open channel and not
      // into the back of the bastion.
      const benchX = fit(bayOuterX + xSign * (BAY_WIDTH * 0.45 + BENCH_HALF_LENGTH), BENCH_HALF_LENGTH)
      const benchZ = waterEdge + zSign * BENCH_SETBACK
      benches.push({
        id,
        x: benchX,
        z: benchZ,
        view: [0, -zSign],
        // rotation-y by yaw sends local -z to (-sin yaw, -cos yaw); the south
        // bank looks north (-z) at yaw 0, the north bank looks south at PI.
        yaw: bank === 'south' ? 0 : Math.PI,
      })

      /* --- lamps -------------------------------------------------------- */
      const lampIds = {
        outer: `${id}-l1`,
        bay: `${id}-l2`,
        bench: `${id}-l3`,
        gate: `${id}-l4`,
      }
      lamps.push(
        // At the outboard end of the parapet, lighting the rail.
        {
          id: lampIds.outer,
          x: fit(outX - xSign * 1.1, 0.2),
          z: parapetZ + zSign * 1.5,
          height: LAMP_HEIGHT,
        },
        // Just outboard of the bastion, lighting its mouth and the parapet.
        {
          id: lampIds.bay,
          x: fit(bayOuterX + xSign * 1.0, 0.2),
          z: parapetZ + zSign * 1.5,
          height: LAMP_HEIGHT,
        },
        // The one the client asked for by name: a lamp AT the bench. BEHIND it,
        // not beside it — the east aprons are 5 m of bank and a lamp on the
        // bench's outboard end landed in the backwaters.
        { id: lampIds.bench, x: benchX, z: benchZ + zSign * 1.3, height: LAMP_HEIGHT },
        // The gateway, where the apron meets the promenade at the ramp foot.
        {
          id: lampIds.gate,
          // 1.8 m outboard, not 1.3: the bridge module splays each approach
          // mouth with an APPROACH_MOUTH_WING of 1.0 m over its last 2.4 m, and
          // a lamp at 1.3 m stood 12 cm off the wing it would have been paved
          // into.
          x: fit(inX + xSign * 1.8, 0.2),
          z: apronFarZ - zSign * 1.6,
          height: LAMP_HEIGHT,
        },
      )
      // A closed loop of festoon round each apron: four spans, and the two long
      // ones run the length of the plaza, which is what makes it read as lit
      // rather than as four isolated lamps.
      festoons.push(
        [lampIds.outer, lampIds.bay],
        [lampIds.bay, lampIds.gate],
        [lampIds.gate, lampIds.bench],
        [lampIds.bench, lampIds.outer],
      )

      /* --- bin, inboard of the bench ----------------------------------- */
      bins.push({
        id,
        x: fit(benchX - xSign * (BENCH_HALF_LENGTH + 0.55), 0.3),
        z: benchZ + zSign * 0.35,
      })

      /* --- planting, along the inland edge ------------------------------ */
      for (const [index, wish] of [outX - xSign * 1.8, inX + xSign * 1.6].entries()) {
        const px = fit(wish, 0.8)
        const cz = apronFarZ - zSign * 4.5
        const planter: PlanterSpot = {
          id: `${id}-p${index}`,
          x0: px - 0.8,
          x1: px + 0.8,
          z0: cz - 0.5,
          z1: cz + 0.5,
        }
        // The I ❤ KOCHI sign took the Tree Side west plaza (the owner,
        // 2026-12-25: "here place I love Kochi"), and its twin the north bank's
        // west plaza; a planter that would stand on either's letters or in its
        // photo space is left out, solid and all.
        if (touchesKochiSign(planter)) continue
        planters.push(planter)
      }
    }
  }

  /* --- bollard lights, along every parapet ---------------------------- */
  // Generated from the parapets rather than placed: the east aprons' flank wall
  // is 14 m long and was the darkest edge of the whole area without them.
  for (const parapet of parapets) {
    const length = Math.hypot(parapet.x1 - parapet.x0, parapet.z1 - parapet.z0)
    const count = Math.max(1, Math.round(length / BOLLARD_PITCH))
    for (let i = 0; i < count; i += 1) {
      const t = (i + 0.5) / count
      bollards.push({
        id: `${parapet.id}-bol${i}`,
        x:
          parapet.x0 +
          (parapet.x1 - parapet.x0) * t +
          parapet.inward[0] * (PARAPET_THICKNESS / 2 + 0.42),
        z:
          parapet.z0 +
          (parapet.z1 - parapet.z0) * t +
          parapet.inward[1] * (PARAPET_THICKNESS / 2 + 0.42),
      })
    }
  }

  return { nav, aprons, bays, parapets, benches, lamps, bins, planters, bollards, festoons, banks }
}

/**
 * The site, memoised on the contract it was built from.
 *
 * Built lazily rather than at module load: the one caller that matters is
 * `festivalSolids`, and reading its `BRIDGE_NAV` while it is still
 * initialising is exactly the crash this module's parameterised contract
 * exists to prevent.
 */
let cached: OverlookSite | null = null

export function overlookSite(nav: BridgeDeckContract): OverlookSite {
  if (cached === null || cached.nav !== nav) cached = buildSite(nav)
  return cached
}

/** Look a lamp up by id. Festoon spans are stored as id pairs. */
export function lampById(site: OverlookSite, id: string): LampSpot {
  const found = site.lamps.find((lamp) => lamp.id === id)
  if (!found) throw new Error(`overlook: no lamp ${id}`)
  return found
}

/* ----------------------------------------------------------- navigation --- */

/**
 * The floor height of a viewing bay at this point, or `null` off them all.
 *
 * `festivalSolids.bridgeHeightAt` calls this for points OUTSIDE the bridge
 * corridor, which is the only place a bay can be, so the deck's own hot path
 * is untouched. Four rectangle tests, no allocation.
 */
export function overlookDeckHeightAt(
  nav: BridgeDeckContract,
  x: number,
  z: number,
): number | null {
  const site = overlookSite(nav)
  for (const bay of site.bays) {
    if (x >= bay.x0 && x <= bay.x1 && z >= bay.z0 && z <= bay.z1) return bay.floorY
  }
  return null
}

/**
 * The bridge handrail, cut into runs with a gap at every viewing bay AND at
 * every apron gate.
 *
 * Returned as z intervals over [`z0`, `z1`] so the caller lays exactly the same
 * capsules it laid before, minus the mouths. Without this the bays are walled
 * off from the deck and nobody ever stands in one.
 *
 * THE APRON GATES. Four of them, one per approach per bank, and they are the
 * reason this file stopped being only about bays. The aprons below run the full
 * length of both approaches with their inboard edge ON the handrail line, so
 * everything this module puts out — the benches, the water parapet, the
 * bollards — sits a metre from a footway that had no way out of it. A visitor
 * a stride from a bench had to walk to the foot of the approach and come back
 * along the bank. The gate is not this module's to invent, though: the bridge
 * DRAWS that parapet, so the bridge publishes where it breaks it (`nav.gate`,
 * metres past the deck end) and this cuts the solid rail from the same figures.
 * One list, two consumers, no chance of a handrail you can walk through.
 */
export function railRuns(
  nav: BridgeDeckContract,
  z0: number,
  z1: number,
): readonly (readonly [number, number])[] {
  const site = overlookSite(nav)
  const gaps = [...apronGateGaps(nav)]
  // A flush deck's bays are entered from the bank, not from the footway, so the
  // handrail stays whole across them. Opening it there would leave the SOLID
  // rail gapped where the bridge module still DRAWS one, and the visitor would
  // walk through a handrail — which is the exact failure the bridge module's own
  // comment on APPROACH_RAIL_SETBACK warns about.
  for (const bay of site.bays) {
    if (bay.raised) gaps.push([bay.z0, bay.z1] as const)
  }
  const sorted = gaps
    .filter((gap) => gap[1] > z0 && gap[0] < z1)
    .sort((a, b) => a[0] - b[0])

  const runs: [number, number][] = []
  let at = z0
  for (const gap of sorted) {
    if (gap[0] > at) runs.push([at, gap[0]])
    at = Math.max(at, gap[1])
  }
  if (at < z1) runs.push([at, z1])
  return runs
}

/**
 * The four apron gates as world z intervals, straight off `nav.gate`.
 *
 * The mapping is the same one every other z in this file uses — deck end, then
 * `zSign` metres inland — so a gate the bridge draws `near` metres past its
 * deck end is cut here at exactly that point and not one derived another way.
 */
function apronGateGaps(nav: BridgeDeckContract): (readonly [number, number])[] {
  const out: (readonly [number, number])[] = []
  for (const zSign of [1, -1] as const) {
    const deckEnd = nav.z + zSign * nav.halfLength
    const a = deckEnd + zSign * nav.gate.near
    const b = deckEnd + zSign * nav.gate.far
    out.push([Math.min(a, b), Math.max(a, b)] as const)
  }
  return out
}

/**
 * Everything the overlooks put in the player's way.
 *
 * The water's edge is NOT in here: `festivalSolids` already lays a shore
 * capsule along both channel banks, and a second wall 45 cm behind the first
 * would be two solids arguing over the same body. What is here is the parapet
 * WALL (which stands inland of that shore line), the bays' three walled sides,
 * and the furniture.
 *
 * The bays themselves contribute no footprint solid. They are standable at
 * `deckY` via `overlookDeckHeightAt`, and their three parapets are what stops
 * a body walking off — from the deck above and from the apron below alike,
 * since a solid here has no vertical extent.
 */
export function overlookSolids(nav: BridgeDeckContract): Solid[] {
  const site = overlookSite(nav)
  const out: Solid[] = []
  const half = PARAPET_THICKNESS / 2

  const run = (ax: number, az: number, bx: number, bz: number, r: number): void => {
    // Chopped to 6 m, the same cap `festivalSolids.pushRun` uses: a long
    // capsule's bounding box pollutes a quarter of the broadphase grid.
    const length = Math.hypot(bx - ax, bz - az)
    if (length < 1e-6) return
    const parts = Math.max(1, Math.ceil(length / 6))
    for (let i = 0; i < parts; i += 1) {
      const t0 = i / parts
      const t1 = (i + 1) / parts
      out.push({
        kind: 'capsule',
        tag: 'railing',
        ax: ax + (bx - ax) * t0,
        az: az + (bz - az) * t0,
        bx: ax + (bx - ax) * t1,
        bz: az + (bz - az) * t1,
        r,
      })
    }
  }

  for (const parapet of site.parapets) {
    run(parapet.x0, parapet.z0, parapet.x1, parapet.z1, half)
  }

  for (const bay of site.bays) {
    // The outer face and the water-facing end, always. Both stop at `kerbX` so
    // no end cap reaches into the 3.8 m running width.
    const outerX = bay.xSign < 0 ? bay.x0 + half : bay.x1 - half
    // Which of the bay's two z ends faces the channel. Asked by distance rather
    // than by identity: both banks are built by the same code with zSign
    // flipped, so neither end is reliably `z0`.
    const waterIsZ0 = Math.abs(bay.waterZ - bay.z0) < Math.abs(bay.waterZ - bay.z1)
    const waterEnd = waterIsZ0 ? bay.z0 + half : bay.z1 - half
    const bankEnd = waterIsZ0 ? bay.z1 - half : bay.z0 + half
    run(outerX, bay.z0 + half, outerX, bay.z1 - half, half)
    run(outerX, waterEnd, bay.kerbX, waterEnd, half)
    // The bank-facing end is walled only on a RAISED bay, where the ground
    // behind it is 2.4 m below the floor and the only way in is the deck. On a
    // flush deck that wall would fence the terrace off from the apron it is
    // entered from; the bridge's own parapet already closes the deck side.
    if (bay.raised) run(outerX, bankEnd, bay.kerbX, bankEnd, half)
  }

  for (const bench of site.benches) {
    out.push({
      kind: 'box',
      tag: 'bench',
      x: bench.x,
      z: bench.z,
      // +u is the way the sitter looks, so hu is the bench's DEPTH and hv its
      // length — the convention the park's benches already use.
      hu: BENCH_HALF_DEPTH,
      hv: BENCH_HALF_LENGTH,
      cu: bench.view[0],
      su: bench.view[1],
    })
  }

  for (const lamp of site.lamps) {
    out.push({ kind: 'circle', tag: 'lamp', x: lamp.x, z: lamp.z, r: 0.18 })
  }
  for (const bin of site.bins) {
    out.push({ kind: 'circle', tag: 'lamp', x: bin.x, z: bin.z, r: 0.27 })
  }
  for (const bollard of site.bollards) {
    out.push({ kind: 'circle', tag: 'lamp', x: bollard.x, z: bollard.z, r: 0.13 })
  }
  for (const planter of site.planters) {
    out.push({
      kind: 'box',
      tag: 'bench',
      x: (planter.x0 + planter.x1) / 2,
      z: (planter.z0 + planter.z1) / 2,
      hu: (planter.x1 - planter.x0) / 2,
      hv: (planter.z1 - planter.z0) / 2,
      cu: 1,
      su: 0,
    })
  }

  return out
}

/** Paved runs, so the apron sounds and feels like stone underfoot. */
export function overlookPavedRuns(
  nav: BridgeDeckContract,
): { from: readonly [number, number]; to: readonly [number, number]; width: number }[] {
  return overlookSite(nav).aprons.map((apron) => ({
    from: [(apron.x0 + apron.x1) / 2, apron.z0] as const,
    to: [(apron.x0 + apron.x1) / 2, apron.z1] as const,
    width: apron.x1 - apron.x0,
  }))
}

/** Exposed for the verification script and the renderer. */
export const OVERLOOK_TUNING = {
  BAY_WIDTH,
  BAY_WATER_SETBACK,
  PARAPET_HEIGHT,
  PARAPET_THICKNESS,
  APRON_REACH,
  WATER_MARGIN,
  APRON_WATER_SETBACK,
  LAMP_HEIGHT,
  BENCH_SETBACK,
} as const
