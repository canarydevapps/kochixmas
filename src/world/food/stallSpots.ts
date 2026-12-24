/**
 * Where you stand to buy food: one spot in front of every food stall's counter.
 *
 * The stalls are authored in the Veli survey frame and drawn inside the scene's
 * single Veli-to-world offset; the "press E" registry works in world metres
 * (the frame `localPose` is in). `veli/frame.veliToWorld` is the one published
 * conversion, so the spots land on the counters the stalls are drawn with.
 *
 * The stall list is the DEFAULT `stallSites()`, which is the same call
 * `<Stalls>` makes in Scene.tsx, so a spot never stands where no stall is.
 */

import { stallSites, stallToWorld, type StallSite } from '../shops/stallLayout'
import { veliToWorld } from '../veli/frame'
import { menuFor, type StallMenu } from './menu'

export type FoodSpot = {
  /** Stable while the layout is: the stall's index in `stallSites()`. */
  id: string
  x: number
  z: number
  radius: number
  menu: StallMenu
}

/**
 * Where the customer being served stands at a tarpaulin stall (STALL_STATIONS'
 * 'served' at out 1.25), so the prompt comes up just as you reach the counter.
 */
const COUNTER_OUT = 1.25
/** A van serves from a hatch in its side: 1.1 m of half-depth, plus a step. */
const VAN_OUT = 1.8
/**
 * Half the 3.2 m pitch, so neighbouring stalls' spots just touch and the
 * nearer one wins between them, never both.
 */
const RADIUS = 1.6
const VAN_RADIUS = 2.0

export function foodSpotFor(site: StallSite, index: number): FoodSpot | null {
  const menu = menuFor(site.kind)
  if (menu === null) return null
  const front = stallToWorld(site, 0, site.van ? VAN_OUT : COUNTER_OUT)
  const [x, z] = veliToWorld(front.x, front.z)
  return { id: `food:${index}`, x, z, radius: site.van ? VAN_RADIUS : RADIUS, menu }
}

let cached: FoodSpot[] | null = null

/** Every food stall's spot, computed once. */
export function foodSpots(): readonly FoodSpot[] {
  if (cached === null) {
    cached = []
    stallSites().forEach((site, i) => {
      const spot = foodSpotFor(site, i)
      if (spot !== null) cached?.push(spot)
    })
  }
  return cached
}
