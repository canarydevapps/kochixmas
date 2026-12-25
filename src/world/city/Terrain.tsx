import { useEffect, useMemo } from 'react'
import { BufferAttribute, BufferGeometry, Color, DoubleSide, ShapeUtils, Vector2 } from 'three'
import GroundDetail from '../detail/GroundDetail'
import { createGroundMaterial } from '../detail/groundShader'
import { LAND_EDGE, LAND_OUTER } from './extent'
import { buildTerrainBanks } from './bankWalls'
import { fixDisabled } from '../perf/switches'
import { MeshStandardMaterial } from 'three'
import { SOUTH_SHORE_Z } from '../marine/composition'
import {
  clipPolygonToBounds,
  clipPolygonToSquare,
  getAreas,
  getLandPatches,
  getSeaPolygons,
  getWater,
  openRing,
  ringSignedArea,
  triangulateRing,
} from './layoutData'
import type { Center, Ring } from './layoutData'

/**
 * The ground Fort Kochi sits on.
 *
 * Land is the default: the whole view square is filled, and the sea is painted
 * over it from the surveyed coastline. That direction matters. Deriving land
 * from a closed coastline ring meant that wherever the Overpass extract had
 * stitched the shore wrongly the ground could vanish entirely and the world
 * would render as open water; subtracting sea from land means the worst a bad
 * coastline can cost is a patch of missing sea. It also removes every
 * assumption about where the view centre is — the Parade Ground and Veli
 * Ground, 1.6 km apart, now behave the same way.
 *
 * Six draw calls for the whole surface — one per material — because every
 * polygon of a kind is baked into a single merged geometry.
 */

/**
 * Every ground fill is at EXACTLY y = 0, and the stack is held apart in the
 * depth buffer instead, by polygon offset.
 *
 * It used to be a physical stack -- ground 0, land uses 0.02, water 0.045,
 * reclaimed 0.055 -- and from the air that was invisible and fine. At eye
 * height it was not: the Marine Drive promenade lays its paving at exactly
 * y = 0, so the grass fill floated two centimetres ABOVE the stone. Measured:
 * 15 of 88 samples along the promenade's centreline fall inside the surveyed
 * recreation_ground polygon, so about a sixth of the walkway -- including the
 * run from z = 40 to z = 118, which is dead centre of the festival view -- was
 * being drawn as lawn ON TOP of its own paving. The ground fill, dead level
 * with the paving, won or lost the depth test depending on how the renderer
 * had sorted the two that frame. The park has the same problem from the other
 * side: it lays its own lawn at 0.015, under the terrain's 0.02.
 *
 * Polygon offset fixes both without moving a vertex, which matters because
 * every person, stall and speaker stack in this world stands at y = 0: lower
 * the ground to get out of the paving's way and all of them hover. The order
 * below is the same order the heights encoded -- larger offset is further from
 * the eye -- and anything another module draws at y = 0 now beats all of it.
 */
/*
 * Where the horizon sea lies, world y. It is drawn by marine/water's
 * Backwaters now (water level -2.4 less 0.6, under the deepest trough), not
 * here; the number stays because the yacht and Water Metro tests guard that
 * the horizon never lids the real water again (it once sat at -0.3 and hid
 * the pontoons and hulls).
 */
export const SEA_Y = -3.0
const GROUND_Y = 0
const AREA_Y = 0
const WATER_Y = 0
const RECLAIMED_Y = 0

/** Depth-buffer units of push-back. Ground furthest, reclaimed nearest. */
const OFFSET_GROUND = 6
const OFFSET_AREA = 4
const OFFSET_WATER = 2
const OFFSET_RECLAIMED = 1

/**
 * Draw the ground fill, and the sea under it, AFTER everything else that is
 * opaque, so the depth test rejects their hidden pixels before the (heavy)
 * ground shader runs on them.
 *
 * All the land layers share one object origin, so three.js cannot order them
 * by distance and falls back to material id, which follows creation order.
 * After the site was re-composed the ground fill (pushed BACK by its polygon
 * offset) was drawn first, shaded the whole view, and then the grass on top
 * shaded it all again. Measured in Chrome on an Intel UHD laptop, in world at
 * night: 23.9 FPS as sorted, 30.3 FPS with this order. Same image either way.
 */
const GROUND_FILL_RENDER_ORDER = 2

type Surface = 'sand' | 'grass' | 'pitch' | 'water' | 'skip'

/**
 * Which surveyed land uses are worth painting. The built-up kinds are left
 * alone: roads and buildings already cover them, and a flat colour under a
 * dense street grid only ever shows through as a mistake.
 */
const AREA_SURFACE: Record<string, Surface> = {
  beach: 'sand',
  park: 'grass',
  grass: 'grass',
  garden: 'grass',
  cemetery: 'grass',
  recreation_ground: 'grass',
  pitch: 'pitch',
  swimming_pool: 'water',
  industrial: 'skip',
  commercial: 'skip',
  residential: 'skip',
  military: 'skip',
  education: 'skip',
  religious: 'skip',
}

type TerrainProps = {
  night: number
  radius: number
  /** Composed-site water to cut out of the land. World metres. */
  waterHoles?: readonly Ring[]
  center: Center
}

type Fill = {
  positions: Float32Array
  normals: Float32Array
  indices: Uint32Array
}

/** Merges a list of rings into one upward-facing triangle soup at height `y`. */
/**
 * Like `buildFill`, but cuts holes in a single outer ring.
 *
 * WHY THIS EXISTS. The land square is laid down unconditionally -- that
 * direction is deliberate and explained at the top of this file -- and the sea
 * is then painted over it from the SURVEYED coastline. That works for the
 * surveyed sea. It does not work for the COMPOSED site's water, because
 * `marine/composition.ts` puts the backwaters somewhere the survey does not,
 * and the composed water mesh sits at y = -2.4 (the sea wall drop) which is
 * BELOW this fill. Measured before the fix: land covered water from the
 * shoreline out to x = 205.5 m, a 150 m strip of ground floating over the
 * backwaters, right where the brief wants the river beside the walkway.
 *
 * Holes are the fix rather than a second water-coloured fill, because the real
 * water is a live animated surface 2.4 m down -- painting over the land would
 * replace it with a flat plane and lose the sea wall.
 */
function buildFillWithHoles(outer: Ring, holes: readonly Ring[], y: number): Fill | null {
  const ring = openRing(outer)
  if (ring.length < 3) return null
  // triangulateShape wants the contour counter-clockwise and the holes the
  // other way round; getting this backwards silently yields no triangles.
  const ccw = ringSignedArea(ring) < 0 ? ring.slice().reverse() : ring
  const cutouts: Vector2[][] = []
  for (const raw of holes) {
    const h = openRing(raw)
    if (h.length < 3) continue
    const cw = ringSignedArea(h) > 0 ? h.slice().reverse() : h
    cutouts.push(cw.map(([x, z]) => new Vector2(x, z)))
  }
  if (cutouts.length === 0) return buildFill([outer], y)

  const contour = ccw.map(([x, z]) => new Vector2(x, z))
  let faces: number[][]
  try {
    faces = ShapeUtils.triangulateShape(contour, cutouts)
  } catch {
    // A bad cutout must not cost us the ground itself.
    return buildFill([outer], y)
  }
  if (faces.length === 0) return buildFill([outer], y)

  const verts = [...contour, ...cutouts.flat()]
  const positions: number[] = []
  for (const v of verts) positions.push(v.x, y, v.y)
  const indices: number[] = []
  // Counter-clockwise in xz points down once it becomes the xz plane.
  for (const f of faces) indices.push(f[0], f[2], f[1])

  const normals = new Float32Array(positions.length)
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1
  return {
    positions: new Float32Array(positions),
    normals,
    indices: new Uint32Array(indices),
  }
}

function buildFill(rings: Ring[], y: number): Fill | null {
  const positions: number[] = []
  const indices: number[] = []

  for (const raw of rings) {
    const ring = openRing(raw)
    if (ring.length < 3) continue
    // One winding for every ring, so one reversal rule covers them all.
    const ccw = ringSignedArea(ring) < 0 ? ring.slice().reverse() : ring
    const faces = triangulateRing(ccw)
    if (faces.length === 0) continue

    const base = positions.length / 3
    for (const p of ccw) positions.push(p[0], y, p[1])
    // Counter-clockwise in xz points down once it becomes the xz plane.
    for (const f of faces) indices.push(base + f[0], base + f[2], base + f[1])
  }

  if (indices.length === 0) return null

  const normals = new Float32Array(positions.length)
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1

  return {
    positions: new Float32Array(positions),
    normals,
    indices: new Uint32Array(indices),
  }
}

function toGeometry(fill: Fill | null): BufferGeometry | null {
  if (!fill) return null
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(fill.positions, 3))
  geometry.setAttribute('normal', new BufferAttribute(fill.normals, 3))
  geometry.setIndex(new BufferAttribute(fill.indices, 1))
  geometry.computeBoundingSphere()
  return geometry
}

/**
 * The box the surveyed sand/grass/pitch fills are clipped to: the land, but
 * stopping at the south frontage's water. The land rectangle runs on past it
 * (the margin is cut away by the `OPEN_WATER` hole), and without this a
 * surveyed park polygon was drawn as a slanted patch of grass floating on the
 * water there (2026-12-24, "remove this land also").
 */
const SURVEY_BOUNDS = { ...LAND_OUTER, maxZ: Math.min(LAND_OUTER.maxZ, SOUTH_SHORE_Z) }

/**
 * True when a surveyed water polygon lies wholly inside the composed water
 * (`waterHoles`), which `Backwaters` already draws 2.4 m lower with its own
 * shader. Such a polygon drawn flat at y = 0 is a slab of painted water over
 * the real water: with the horizon sea no longer a lid at -0.3 it showed as a
 * dark 15 m bar down the open water east of the promenade (x 117..132).
 * Every vertex and the centroid must be inside (or within half a metre of) a
 * hole, so a pond or a shore run that is not composed water is kept.
 */
function insideWaterHoles(ring: Ring, holes: readonly Ring[]): boolean {
  const inRing = (h: Ring, x: number, z: number) => {
    let inside = false
    for (let i = 0, j = h.length - 1; i < h.length; j = i++) {
      const a = h[i]
      const b = h[j]
      if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1] || 1e-12) + a[0]) {
        inside = !inside
      }
    }
    return inside
  }
  const nearEdge = (h: Ring, x: number, z: number) => {
    for (let i = 0, j = h.length - 1; i < h.length; j = i++) {
      const ax = h[j][0]
      const az = h[j][1]
      const dx = h[i][0] - ax
      const dz = h[i][1] - az
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
      if (Math.hypot(x - (ax + t * dx), z - (az + t * dz)) < 0.5) return true
    }
    return false
  }
  const wet = (x: number, z: number) => holes.some((h) => inRing(h, x, z) || nearEdge(h, x, z))
  let cx = 0
  let cz = 0
  for (const p of ring) {
    if (!wet(p[0], p[1])) return false
    cx += p[0] / ring.length
    cz += p[1] / ring.length
  }
  return wet(cx, cz)
}

/** Stone for the bank walls: vertex-coloured, and a faint lamp wash at night like the ground. */
function createBankMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0,
    flatShading: true,
    emissive: new Color('#ffb070'),
    emissiveIntensity: 0,
  })
  material.name = 'canary-bank-wall'
  return material
}

export default function Terrain({ night, radius, center, waterHoles }: TerrainProps) {
  const [centerX, centerZ] = center

  const geometries = useMemo(() => {
    const origin: Center = [centerX, centerZ]
    /*
     * Dry land everywhere, unconditionally. Four points, two triangles, and
     * the one thing in the scene that cannot fail.
     *
     * IT IS NO LONGER `centre +/- radius`. The land has its own rectangle and
     * its own shoreline now, both derived in `city/extent.ts` from the
     * footprints the festival modules publish -- read that file's header before
     * touching this. `radius` and `center` survive for the one job they still
     * do: clipping the OpenStreetMap extract, below.
     *
     * The fill is laid on `LAND_EDGE`, the shoreline, and the composed water is
     * still cut out of it as holes clipped to `LAND_OUTER`. Those two facts are
     * only compatible because the shoreline is built to be: it stays exactly on
     * `LAND_OUTER` wherever the water touches the boundary, so a hole clipped to
     * that rectangle never leaves this contour. Read the long note on
     * `LAND_EDGE` in `city/extent.ts` before changing either side of that.
     */
    const land: Ring = LAND_EDGE

    const sand: Ring[] = []
    const grass: Ring[] = []
    const pitch: Ring[] = []
    const water: Ring[] = []

    /*
     * Twice-clipped: to the survey square, which is what the getters are
     * written against, and then to the land, which is smaller and no longer
     * concentric with it. Without the second clip the survey's grass and sand
     * polygons carry on past the shoreline and float over open sea -- the land
     * square used to be the outer bound of both, and it is not any more.
     */
    const toLand = (points: Ring) =>
      clipPolygonToBounds(clipPolygonToSquare(points, origin, radius), SURVEY_BOUNDS)

    for (const area of getAreas()) {
      const surface = AREA_SURFACE[area.kind] ?? 'skip'
      if (surface === 'skip') continue
      const clipped = toLand(area.points)
      if (clipped.length < 3) continue
      if (surface === 'sand') sand.push(clipped)
      else if (surface === 'grass') grass.push(clipped)
      else if (surface === 'pitch') pitch.push(clipped)
      else water.push(clipped)
    }

    for (const body of getWater()) {
      const clipped = toLand(body.points)
      if (clipped.length >= 3) water.push(clipped)
    }

    // The sea itself, each shore run closed along the edge of the view square.
    for (const sea of getSeaPolygons(origin, radius)) {
      const clipped = clipPolygonToBounds(sea, LAND_OUTER)
      if (clipped.length >= 3) water.push(clipped)
    }

    // ...and the far bank put back on top of it. Without this a 900 m radius
    // from the Parade Ground drowns 63 of Vypin's surveyed buildings.
    const reclaimed: Ring[] = []
    for (const patch of getLandPatches(origin, radius)) {
      const clipped = clipPolygonToBounds(patch, SURVEY_BOUNDS)
      if (clipped.length >= 3) reclaimed.push(clipped)
    }

    // Clipped to the land: OPEN_WATER runs out to x = 560, far past the
    // terrain, and a hole that leaves its contour is not a hole.
    const holes = (waterHoles ?? [])
      .map((h) => clipPolygonToBounds(h, LAND_OUTER))
      .filter((h) => h.length >= 3)

    /*
     * The banks: a stone wall down every edge of the ground fill to below
     * the water, so no edge of the land is a paper-thin sheet with the
     * horizon sea showing under it. See `bankWalls.ts`. `?nofix=banks` for
     * the old look.
     */
    const banks = fixDisabled('banks') ? null : buildTerrainBanks(land, holes, waterHoles ?? []).geometry

    return {
      ground: toGeometry(buildFillWithHoles(land, holes, GROUND_Y)),
      banks,
      sand: toGeometry(buildFill(sand, AREA_Y)),
      grass: toGeometry(buildFill(grass, AREA_Y)),
      pitch: toGeometry(buildFill(pitch, AREA_Y)),
      water: toGeometry(
        buildFill(
          waterHoles ? water.filter((ring) => !insideWaterHoles(ring, waterHoles)) : water,
          WATER_Y,
        ),
      ),
      reclaimed: toGeometry(buildFill(reclaimed, RECLAIMED_Y)),
    }
  }, [radius, centerX, centerZ, waterHoles])

  // Changing the radius throws the old buffers away; three will not free the
  // GPU side of them on its own.
  useEffect(
    () => () => {
      for (const geometry of Object.values(geometries)) geometry?.dispose()
    },
    [geometries],
  )

  const colors = useMemo(
    () => ({
      // The night end is lamp-washed, not moonlit: barely darker than day and
      // a little less saturated, which is what a surface under sodium lamps,
      // shopfronts and strings of bulbs actually looks like. Tuned by
      // simulating three's own pipeline (ambient 2.4 + hemi 2.1 + key 1.7 at
      // the night keyframe, ACES filmic, sRGB out) and reading the luminance
      // of the resulting pixel: ground 43%, grass 39%, pitch 42%, paving 40%.
      // The earlier physically-plausible values landed at 4-9% and read black.
      // If daylight.ts' night intensities drop, these need re-tuning.
      //
      // RE-MEASURED for the ground-detail work, through the same chain plus
      // the grade in world/grade: grass 38.6%, pitch 41.0%, sand 54.7%, water
      // 24.1% -- but GROUND measured 24.0% lit and 18.6% in shadow, not 43%.
      // That number predates the repaint from pale tan to olive and was never
      // taken again; see the ground line below, which fixes it.
      // detail/groundShader only ever multiplies these, and with every one of
      // its darkening terms at its worst at once the darkest land fragment
      // measures 24.6% lit and 20.7% in shadow.
      // Marine Drive's land is vegetated, not sand: the previous pale tan read as
      // a grey wash across the whole frame once the fog range opened up.
      // The night end was '#5c6747'. Re-measured, that was 24.0% against the
      // grass fill's 38.6% -- and the two fills meet along a surveyed polygon
      // edge that runs right across the festival, so that 14.6-point step was
      // a hard line on the ground at eye height. It is an accident of the two
      // lerps pulling opposite ways: at noon these same two albedos are 58.1%
      // and 56.6%, a step nobody can see. '#707f56' is 34.3% lit and 27.4% in
      // shadow, which puts the night step back to 4.3 points. Daylight is
      // untouched.
      ground: new Color('#6e7a56').lerp(new Color('#707f56'), night),
      sand: new Color('#dcc9a4').lerp(new Color('#b5a68a'), night),
      grass: new Color('#5f7c48').lerp(new Color('#718c57'), night),
      pitch: new Color('#71954f').lerp(new Color('#739357'), night),
      // Water alone does not shift with the hour: it sits at 27% luminance,
      // below every land surface, and that contrast is the only thing that
      // makes a shoreline legible. Darkening it at night erased the coast.
      water: new Color('#36718c'),
    }),
    [night],
  )

  /*
   * The five fills share ONE compiled program -- same patch, same cache key,
   * different uniform values -- so this is five materials and one shader.
   * Built once and never rebuilt: `night` is a uniform write and a colour
   * write, and rebuilding a material on every tick of the clock would
   * recompile the program sixty times a second.
   */
  const surfaces = useMemo(
    () => ({
      ground: createGroundMaterial('ground', new Color('#6e7a56')),
      sand: createGroundMaterial('sand', new Color('#dcc9a4')),
      grass: createGroundMaterial('grass', new Color('#5f7c48')),
      pitch: createGroundMaterial('pitch', new Color('#71954f')),
      water: createGroundMaterial('water', new Color('#36718c')),
      reclaimed: createGroundMaterial('ground', new Color('#6e7a56')),
    }),
    [],
  )

  useEffect(() => {
    surfaces.ground.material.color.copy(colors.ground)
    surfaces.sand.material.color.copy(colors.sand)
    surfaces.grass.material.color.copy(colors.grass)
    surfaces.pitch.material.color.copy(colors.pitch)
    surfaces.water.material.color.copy(colors.water)
    surfaces.reclaimed.material.color.copy(colors.ground)
    for (const surface of Object.values(surfaces)) surface.setNight(night)
  }, [surfaces, colors, night])

  const bankMaterial = useMemo(() => createBankMaterial(), [])
  useEffect(() => {
    // Never black after dark: the same faint sodium wash the ground carries.
    bankMaterial.emissiveIntensity = 0.03 * night
  }, [bankMaterial, night])
  useEffect(() => () => bankMaterial.dispose(), [bankMaterial])

  useEffect(() => {
    const built = surfaces
    for (const surface of Object.values(built)) {
      surface.material.side = DoubleSide
      surface.material.polygonOffset = true
      surface.material.polygonOffsetFactor = 1
    }
    built.ground.material.polygonOffsetUnits = OFFSET_GROUND
    built.sand.material.polygonOffsetUnits = OFFSET_AREA
    built.grass.material.polygonOffsetUnits = OFFSET_AREA
    built.pitch.material.polygonOffsetUnits = OFFSET_AREA
    built.water.material.polygonOffsetUnits = OFFSET_WATER
    built.reclaimed.material.polygonOffsetUnits = OFFSET_RECLAIMED
    return () => {
      for (const surface of Object.values(built)) surface.material.dispose()
    }
  }, [surfaces])

  return (
    <group>
      {/*
        The horizon sea is no longer drawn here. marine/water's Backwaters
        draws it with the water's own shader (one quad, same draw count), so
        the open water and the horizon have the same colour, waves and sky
        and there is no seam where the water mesh ends.
      */}

      {/*
        Every ground fill is double-sided. They are flat, so the extra
        rasterising is free, and it means a winding slip can never punch a hole
        straight through the world.
      */}
      {geometries.ground && (
        <mesh
          geometry={geometries.ground}
          material={surfaces.ground.material}
          receiveShadow
          renderOrder={GROUND_FILL_RENDER_ORDER}
        />
      )}
      {geometries.banks && (
        <mesh name="bank-walls" geometry={geometries.banks} material={bankMaterial} receiveShadow />
      )}
      {geometries.sand && (
        <mesh geometry={geometries.sand} material={surfaces.sand.material} receiveShadow />
      )}
      {geometries.grass && (
        <mesh geometry={geometries.grass} material={surfaces.grass.material} receiveShadow />
      )}
      {geometries.pitch && (
        <mesh geometry={geometries.pitch} material={surfaces.pitch.material} receiveShadow />
      )}
      {geometries.water && (
        <mesh geometry={geometries.water} material={surfaces.water.material} />
      )}
      {geometries.reclaimed && (
        <mesh
          geometry={geometries.reclaimed}
          material={surfaces.reclaimed.material}
          receiveShadow
        />
      )}

      {/*
        The near field. Hung off the terrain because it IS the terrain's
        surface -- the grit at the kerb, the wet band at the waterline, the
        tufts and the litter -- and because that keeps one switch for whether
        the ground is drawn at all.
      */}
      <GroundDetail night={night} grassColor={colors.grass} />
    </group>
  )
}
