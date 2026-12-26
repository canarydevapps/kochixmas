/**
 * MAP LABELS. Every name on the aerial map (`?view=map`), with its position
 * read from the module that places the real thing. Nothing here is typed in by
 * hand: when a module moves its piece, the label follows it on the next load.
 *
 * World metres, x east, z south (the scene's frame).
 */

import {
  BRIDGE, CHANNEL_CENTRE_Z, ISLAND_CENTRE, JETTY, RAIN_TREE, WALKWAY,
} from '../marine/composition'
import { EFFIGY_STANCE } from '../marine/island/islandSite'
import { THOPPUMPADY_CENTRE, THOPPUMPADY_NAME } from '../bridges/thoppumpady/thoppumpadySite'
import { WATER_METRO_ROOT } from '../marine/watermetro/waterMetroSite'
import { LANDING_SITE } from '../marine/trips/landingSite'
import { FENCE_LANDS, fencedLandAt, type FenceLandId } from '../fence/plan'
import { BACKDROP_TOWN } from '../city/backdropTownPlan'
import { LANDMARKS, landmarkById } from '../passport/landmarks'
import { PHOTO_SPOTS } from '../photospots/sites'
import { LIGHTHOUSE_LABEL, LIGHTHOUSE_PLOT } from '../lighthouse/plot'
import { BEACH_Z0, BEACH_Z1, SHORE_X } from '../beach/plan'
import { GIANT_WHEEL_LABEL, GIANT_WHEEL_PLOT } from '../giantwheel/plot'
import { SANTA_DISPLAY, SANTA_LABEL } from '../santa/site'
import { KOCHI_SIGN, KOCHI_SIGN_LABEL } from '../kochisign/site'
import { COLUMBUS_LABEL, COLUMBUS_PLOT } from '../columbus/plot'
import { FLASH_TOWER_LABEL, FOOTPRINT, toWorld as flashTowerToWorld } from '../flashtower/site'
import { CARNIVAL_CENTRE, CARNIVAL_LABEL } from '../carnival/zone'
import { CLUB_SITES, STAGE_WORLD } from '../stage/site'
import { stallSites } from '../shops/stallLayout'
import { veliToWorld } from '../veli/frame'
import { DANCE_ZONE_CENTRE, RIG_ORIGIN } from '../veli/dj/danceZone'
import { MAIDAN } from '../veli/maidan/site'
import { PARK_CORNERS } from '../veli/park/site'

export type LabelKind = 'land' | 'place' | 'minor' | 'fence' | 'water'

export type MapLabel = {
  readonly id: string
  readonly text: string
  readonly x: number
  readonly z: number
  readonly kind: LabelKind
}

type Vec2 = readonly [number, number]

function mean(points: readonly Vec2[]): Vec2 {
  let x = 0
  let z = 0
  for (const p of points) {
    x += p[0]
    z += p[1]
  }
  const n = Math.max(1, points.length)
  return [x / n, z / n]
}

function landmarkAt(id: string): Vec2 {
  const landmark = landmarkById(id)
  if (!landmark) throw new Error(`map: landmark "${id}" is not published`)
  return [landmark.marker[0], landmark.marker[2]]
}

/** Stalls of one ring, in world metres. */
function stallsOf(ring: string): Vec2[] {
  return stallSites()
    .filter((site) => site.ring === ring)
    .map((site) => veliToWorld(site.position.x, site.position.z))
}

/** Where to write a land's name: the middle of the landmarks that stand in it. */
function landCentre(land: FenceLandId): Vec2 {
  const inside = LANDMARKS
    .flatMap((l) => l.spots.map((s): Vec2 => [s.x, s.z]))
    .filter(([x, z]) => fencedLandAt(x, z) === land)
  return mean(inside)
}

/** The middle post of a land's fence: where its fence label goes. */
function fenceMiddle(land: FenceLandId): Vec2 {
  const fence = FENCE_LANDS.find((f) => f.id === land)
  if (!fence) throw new Error(`map: no fence for ${land}`)
  const post = fence.posts[Math.floor(fence.posts.length / 2)]
  return [post.x, post.z]
}

function build(): MapLabel[] {
  const labels: MapLabel[] = []
  const add = (id: string, text: string, p: Vec2, kind: LabelKind = 'place') =>
    labels.push({ id, text, x: p[0], z: p[1], kind })

  // The two lands.
  add('land-tree', 'Tree Side (land 1)', landCentre('treeSide'), 'land')
  add('land-party', 'Party Side (land 2)', landCentre('partySide'), 'land')

  // Tree Side.
  add('raintree', 'Rain tree', RAIN_TREE)
  const ring = stallsOf('veli-rain-tree')
  const southOfRing = ring.reduce<Vec2>((best, p) => (p[1] > best[1] ? p : best), RAIN_TREE)
  add('stalls', 'Stalls (tree ring)', southOfRing)
  const lane = stallsOf('veli-lane')
  if (lane.length > 0) add('stall-lane', 'Stalls (bazaar lane)', mean(lane))
  add('food', 'Food stalls', landmarkAt('food'))
  add('park', 'Park', mean(PARK_CORNERS.map((p) => veliToWorld(p[0], p[1]))))
  add('play', 'Play area', landmarkAt('park'))
  // The Santa sleigh display between the tree's stalls and the canal (santa/site.ts).
  add('santa', SANTA_LABEL, [SANTA_DISPLAY.x, SANTA_DISPLAY.z])
  // The I ❤ KOCHI letters on the Rainbow Bridge's Tree Side plaza (kochisign/site.ts).
  add('kochisign', KOCHI_SIGN_LABEL, [KOCHI_SIGN.x, KOCHI_SIGN.z])
  add('fort', 'Play fort', landmarkAt('fort'), 'minor')
  {
    const north = MAIDAN.north
    const south = MAIDAN.south
    const midZ = (north + south) / 2
    add('maidan', 'Maidan', veliToWorld((MAIDAN.west + MAIDAN.eastAt(midZ)) / 2, midZ))
  }
  add('promenade', 'Promenade', landmarkAt('promenade'))
  add('jetty', 'Luxury jetty', mean([JETTY[0], JETTY[JETTY.length - 1]]))
  add('watermetro', 'Kochi Water Metro', [WATER_METRO_ROOT[0], WATER_METRO_ROOT[1]])
  add('landing', 'Pappanji landing (boat stop)', [(LANDING_SITE.eastX + LANDING_SITE.westX) / 2, LANDING_SITE.bankZ - 4], 'minor')

  // The water between.
  // Midway between the two bridges, clear of both their labels.
  add('canal', 'Canal', [(BRIDGE[0] + THOPPUMPADY_CENTRE[0]) / 2, CHANNEL_CENTRE_Z], 'water')
  add('bridge', 'Rainbow Bridge', BRIDGE)
  add('thoppumpady', THOPPUMPADY_NAME, THOPPUMPADY_CENTRE)
  add('island', 'Pappanji island', ISLAND_CENTRE, 'minor')
  add('pappanji', 'Pappanji', EFFIGY_STANCE)

  // Party Side.
  add('stage', 'Main stage', STAGE_WORLD)
  add('dj', 'DJ', veliToWorld(RIG_ORIGIN[0], RIG_ORIGIN[1]))
  add('dancefloor', 'Dance floor', veliToWorld(DANCE_ZONE_CENTRE[0], DANCE_ZONE_CENTRE[1]), 'minor')
  CLUB_SITES.forEach((site, i) => add(`club-${i + 1}`, `Club effigy ${i + 1}`, veliToWorld(site[0], site[1]), 'minor'))

  // Reserved ground: the future lighthouse at Party Side's north-east tip.
  add('lighthouse', LIGHTHOUSE_LABEL, [LIGHTHOUSE_PLOT.x, LIGHTHOUSE_PLOT.z])
  // The beach and its roped swim zone, on the same shore just south of it.
  add('beach', 'Beach (swim zone)', [SHORE_X + 6, (BEACH_Z0 + BEACH_Z1) / 2])
  // And the future giant wheel, between the main stage's audience and the DJ.
  add('giantwheel', GIANT_WHEEL_LABEL, [GIANT_WHEEL_PLOT.x, GIANT_WHEEL_PLOT.z])
  // And the future Columbus ride, on the diagonal grass edge from E12 to F13.
  add('columbus', COLUMBUS_LABEL, [COLUMBUS_PLOT.x, COLUMBUS_PLOT.z])
  // The Flash Tower drop ride in I14, at its footprint's middle (flashtower/site.ts).
  add('flashtower', FLASH_TOWER_LABEL, flashTowerToWorld(0, (FOOTPRINT.v0 + FOOTPRINT.v1) / 2))
  // The carnival rides (carousel, bumper cars, mini train) west of the maidan (carnival/zone.ts).
  add('carnival', CARNIVAL_LABEL, [CARNIVAL_CENTRE[0], CARNIVAL_CENTRE[1]])

  // Photo spots, and the fences.
  for (const spot of PHOTO_SPOTS) add(`photo-${spot.id}`, `Photo spot: ${spot.name}`, [spot.x, spot.z], 'minor')
  add('fence-tree', 'Tree Side fence', fenceMiddle('treeSide'), 'fence')
  add('fence-party', 'Party Side fence', fenceMiddle('partySide'), 'fence')
  // Only the town on the festival's own land: the far city is off the map.
  const nearTown = BACKDROP_TOWN.filter((b) => b.near && b.zone === 'treeSideWest')
  if (nearTown.length > 0) {
    const mid = nearTown[Math.floor(nearTown.length / 2)]
    add('town', 'Town (backdrop)', [mid.x, mid.z], 'minor')
  }

  return labels
}

export const MAP_LABELS: readonly MapLabel[] = build()

/** Every point the map must show when it is fitted: labels, fences, walkway. */
export function mapExtent(): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const xs: number[] = []
  const zs: number[] = []
  const take = (x: number, z: number) => {
    xs.push(x)
    zs.push(z)
  }
  for (const l of MAP_LABELS) take(l.x, l.z)
  for (const land of FENCE_LANDS) for (const p of land.posts) take(p.x, p.z)
  for (const p of WALKWAY) take(p[0], p[1])
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) }
}
