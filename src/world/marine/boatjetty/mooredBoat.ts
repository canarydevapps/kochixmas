/**
 * A PASSENGER LAUNCH LYING ON HER LINES — the hull you can stand on.
 *
 * Separate from `boats/boatModel.ts` on purpose, and the reason is structural
 * rather than stylistic. `buildBoatBody` draws a launch UNDER WAY: an open
 * boat with thwarts pitched across it at 0.4 m above the waterline, a boatman
 * on the tiller, and no sole a passenger could walk on — the floor of that
 * hull is at the keel, 1.4 m below the platform lip. The client asked that
 * "players can walk onto the moored boat deck", and a walking surface 1.4 m
 * down a sheer hull side is not one.
 *
 * So these are FITTED OUT as the licensed ferry launches on this water
 * actually are: a flush timber sole just under the gunwale capping, benches
 * along both sides on top of it, stanchions and an awning over them. Every
 * DIMENSION still comes from `boats/craft.ts` — length, beam, freeboard,
 * canopy height, roof build-up — so the air draft under the Rainbow Bridge is
 * `airDraftOf()`'s number and not a second opinion. The fit-out is what
 * differs; the envelope is the fleet's.
 *
 * LOCAL AXES, shared with `boatModel.ts` so the two cannot be mixed up:
 * +z forward (the bow), +x to PORT, y = 0 at the WATERLINE, z = 0 amidships.
 *
 * Pure geometry, no React, no clock.
 */

import { box, tube, type Part } from '../jetty/jettyGeometry'
import { roofTop, type CraftClass } from '../boats/craft'
import { COAMING } from './boatJettySite'

/** The paint these hulls are out of. Varnish and enamel, not fishing-boat tar. */
export const LAUNCH_PAINT = {
  topsides: '#e7ddc8',
  boot: '#2f4f58',
  below: '#2a2520',
  sole: '#ab8b63',
  bench: '#9a7a52',
  capping: '#cfa96d',
  stanchion: '#d8cdb8',
  awning: '#d7cbb4',
  awningLit: '#f2e2bd',
} as const

/** Warm colours for the strung bulbs on the lit launch. */
export const LAUNCH_GLOW = {
  bulb: '#fff3d2',
  liner: '#ffdda2',
} as const

/** Local y of the walking sole: just under the gunwale capping. */
export function soleY(craft: CraftClass): number {
  return craft.freeboard - COAMING
}

/**
 * Where her bulbs hang, in the hull's local frame — down both sides of the
 * awning edge, which is where a festival launch carries them.
 */
export function launchBulbs(craft: CraftClass): readonly (readonly [number, number, number])[] {
  const out: [number, number, number][] = []
  const halfRoof = craft.roofLength / 2
  const step = craft.roofLength / 6
  for (let i = 0; i <= 6; i += 1) {
    const z = -halfRoof + i * step
    for (const side of [-1, 1]) {
      out.push([side * (craft.beam / 2 - 0.1), craft.canopy - 0.07, z])
    }
  }
  return out
}

/**
 * One moored launch, as merge-able parts.
 *
 * `lit` only changes what goes in the GLOW list: the hull is the same hull. A
 * dark boat and a lit boat differing in geometry would be two boats.
 */
export function mooredLaunchParts(
  craft: CraftClass,
  lit: boolean,
): { structure: Part[]; glow: Part[] } {
  const structure: Part[] = []
  const glow: Part[] = []
  const halfBeam = craft.beam / 2
  const sole = soleY(craft)

  /* --- the hull ------------------------------------------------------ */
  // Below the waterline: one block, dark, mostly hidden by the water surface
  // but visible through it and in the reflection.
  structure.push(box(craft.beam - 0.22, 0.52, craft.length - 1.5, LAUNCH_PAINT.below, 0, -0.26, 0))
  // Topsides, as two side planks from the boot-top to the gunwale.
  const sideHeight = craft.freeboard + 0.18
  for (const side of [-1, 1]) {
    structure.push(
      box(
        0.13,
        sideHeight,
        craft.length - 1.1,
        LAUNCH_PAINT.topsides,
        side * (halfBeam - 0.065),
        craft.freeboard - sideHeight / 2,
        0,
      ),
    )
    // Gunwale capping, the line that makes a hull read as a hull at 40 m.
    structure.push(
      box(
        0.2,
        0.05,
        craft.length - 1.1,
        LAUNCH_PAINT.capping,
        side * (halfBeam - 0.065),
        craft.freeboard + 0.025,
        0,
      ),
    )
  }
  // Boot-top stripe along the waterline.
  structure.push(box(craft.beam - 0.14, 0.14, craft.length - 1.2, LAUNCH_PAINT.boot, 0, 0.05, 0))
  // Transom aft, and a two-step stem forward so the bow is not a brick.
  structure.push(
    box(
      craft.beam - 0.1,
      sideHeight,
      0.12,
      LAUNCH_PAINT.topsides,
      0,
      craft.freeboard - sideHeight / 2,
      -(craft.length / 2 - 0.1),
    ),
  )
  structure.push(
    box(
      craft.beam * 0.62,
      sideHeight,
      1.1,
      LAUNCH_PAINT.topsides,
      0,
      craft.freeboard - sideHeight / 2,
      craft.length / 2 - 0.85,
    ),
  )
  structure.push(
    box(
      craft.beam * 0.26,
      sideHeight + 0.06,
      0.8,
      LAUNCH_PAINT.topsides,
      0,
      craft.freeboard - sideHeight / 2 + 0.03,
      craft.length / 2 - 0.3,
    ),
  )

  /* --- the fit-out --------------------------------------------------- */
  // The sole. Its TOP is `soleY`, which is the height `boatJettyHeightAt`
  // reports over this hull, so the feet land on the timber and not inside it.
  structure.push(
    box(craft.beam - 0.28, 0.07, craft.length - 2.2, LAUNCH_PAINT.sole, 0, sole - 0.035, 0),
  )
  // Benches along both sides, on top of the sole.
  for (const side of [-1, 1]) {
    structure.push(
      box(
        0.44,
        0.06,
        craft.length - 3,
        LAUNCH_PAINT.bench,
        side * (halfBeam - 0.42),
        sole + 0.42,
        0,
      ),
    )
    structure.push(
      box(
        0.07,
        0.36,
        craft.length - 3,
        LAUNCH_PAINT.bench,
        side * (halfBeam - 0.19),
        sole + 0.6,
        0,
      ),
    )
  }

  /* --- the awning ---------------------------------------------------- */
  const halfRoof = craft.roofLength / 2
  for (const z of [-halfRoof + 0.2, 0, halfRoof - 0.2]) {
    for (const side of [-1, 1]) {
      structure.push(
        tube(
          0.038,
          craft.canopy - sole,
          LAUNCH_PAINT.stanchion,
          side * (halfBeam - 0.16),
          (craft.canopy + sole) / 2,
          z,
          0,
          0,
          0,
          5,
        ),
      )
    }
  }
  // The roof: its UNDERSIDE is `craft.canopy` and its top is `roofTop(craft)`,
  // which is the figure `airDraftOf` measures the bridge against. Anything
  // added above this line is spent out of 19 cm of headroom.
  structure.push(
    box(
      craft.roofHalfWidth * 2,
      craft.roofThickness,
      craft.roofLength,
      lit ? LAUNCH_PAINT.awningLit : LAUNCH_PAINT.awning,
      0,
      roofTop(craft) - craft.roofThickness / 2,
      0,
    ),
  )

  /* --- her lighting -------------------------------------------------- */
  if (lit) {
    // A warm liner under the awning, so the light has a surface to land on.
    glow.push(
      box(
        craft.roofHalfWidth * 2 - 0.12,
        0.04,
        craft.roofLength - 0.2,
        LAUNCH_GLOW.liner,
        0,
        craft.canopy - 0.02,
        0,
      ),
    )
    for (const bulb of launchBulbs(craft)) {
      glow.push(tube(0.055, 0.1, LAUNCH_GLOW.bulb, bulb[0], bulb[1], bulb[2], 0, 0, 0, 5))
    }
  }

  return { structure, glow }
}
