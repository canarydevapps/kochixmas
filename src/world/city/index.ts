/**
 * Fort Kochi, as surveyed.
 *
 * One component composes the terrain, the street network and the buildings so
 * the scene only has to say where to stand and how dark it is. Geometry is
 * built once per (radius, center) and never rebuilt for the clock — `night`
 * only re-tints materials.
 *
 * Source data © OpenStreetMap contributors, ODbL; the attribution has to be
 * visible somewhere in the UI.
 */
import { createElement, Fragment } from 'react'
import Buildings from './Buildings'
import Roads from './Roads'
import Terrain from './Terrain'
import type { Ring } from './layoutData'
import type { Center } from './layoutData'

/**
 * Matches the scene's fog far plane: past this nothing is visible anyway, and
 * the coastline the land polygon is cut from stops being trustworthy at ~800 m
 * (see getLandPolygon).
 */
export const DEFAULT_CITY_RADIUS = 520
export const DEFAULT_CITY_CENTER: Center = [0, 0]

export type FortKochiCityProps = {
  /** 0 = day, 1 = night. Passed down from the scene's daylight model. */
  night: number
  /** Metres of city to build around `center`. */
  radius?: number
  /** Survey coordinates [x east, z south] of the view centre. */
  center?: Center
  /**
   * Draw the surveyed street network. Off for the festival view, where the
   * grounds are closed to traffic anyway and roads only add clutter.
   */
  roads?: boolean
  /** Draw the surveyed building footprints. Off for the festival view. */
  buildings?: boolean
  /**
   * Composed-site water, cut out of the land fill. Without it the terrain's
   * unconditional land square covers the backwaters -- measured at 150 m of
   * ground floating over water east of the promenade.
   */
  waterHoles?: readonly Ring[]
}

export default function FortKochiCity({
  night,
  radius = DEFAULT_CITY_RADIUS,
  center = DEFAULT_CITY_CENTER,
  roads = true,
  buildings = true,
  waterHoles,
}: FortKochiCityProps) {
  // createElement rather than JSX: the brief puts the composer in an .ts file.
  return createElement(
    Fragment,
    null,
    createElement(Terrain, { night, radius, center, waterHoles }),
    roads ? createElement(Roads, { night, radius, center }) : null,
    buildings ? createElement(Buildings, { night, radius, center }) : null,
  )
}

export { default as Buildings } from './Buildings'
export { default as Roads } from './Roads'
export { default as Terrain } from './Terrain'

export {
  SURVEY_ATTRIBUTION,
  SURVEY_META,
  clipPolygonToSquare,
  clipPolylineToRadius,
  clipPolylineToSquare,
  getAreas,
  getBuildings,
  getCoastline,
  getCoastlineChains,
  getLandPatches,
  getLandPolygon,
  getLandmark,
  getLandmarks,
  getPois,
  getRoads,
  getSeaPolygons,
  getWater,
  getWaterSideSign,
  isConvexRing,
  openRing,
  ringCentroid,
  ringSignedArea,
  ringTouchesRadius,
  roadHasCentreLine,
  roadSurfaceClass,
  toCcwRing,
  triangulateRing,
} from './layoutData'

export type {
  Area,
  Building,
  Center,
  Landmark,
  Poi,
  Point,
  Ring,
  Road,
  RoadKind,
  RoadSurfaceClass,
  Way,
} from './layoutData'
