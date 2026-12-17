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
}

export default function FortKochiCity({
  night,
  radius = DEFAULT_CITY_RADIUS,
  center = DEFAULT_CITY_CENTER,
}: FortKochiCityProps) {
  // createElement rather than JSX: the brief puts the composer in an .ts file.
  return createElement(
    Fragment,
    null,
    createElement(Terrain, { night, radius, center }),
    createElement(Roads, { night, radius, center }),
    createElement(Buildings, { night, radius, center }),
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
