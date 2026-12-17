/**
 * A1 — Master layout builder.
 *
 * Turns the raw Overpass extract into the one layout file every other part of
 * the world must follow. Nothing downstream may invent geometry: if it is not
 * in here, it does not exist in Fort Kochi.
 *
 * Projection: local tangent plane in metres, 1 unit = 1 m.
 *   x = east (+)      z = south (+)   so north is -z, matching three.js forward
 * Origin: Parade Ground centre — the midnight focal point, central to the brief's area.
 *
 * Source data © OpenStreetMap contributors, ODbL. Attribution must be visible
 * in any build that ships geometry derived from it.
 *
 * Usage: node scripts/build-layout.mjs data/fort-kochi.osm.json data/fort-kochi-layout.json
 */
import { readFileSync, writeFileSync } from 'node:fs'

const [, , inPath, outPath, originName, originLabel] = process.argv
if (!inPath || !outPath) {
  console.error('usage: build-layout.mjs <osm.json> <layout.json> [originName] [originLabel]')
  process.exit(1)
}
/**
 * Which feature the local frame is measured from. Defaults to the Parade
 * Ground so the original Fort Kochi layout rebuilds byte-identically; pass a
 * name to survey a different site, e.g. "Marine Drive Ground".
 */
const ORIGIN_NAME = originName || 'Parade Ground'
const ORIGIN_LABEL = originLabel || `${ORIGIN_NAME} centre`

const osm = JSON.parse(readFileSync(inPath, 'utf8'))
const nodes = new Map()
for (const e of osm.elements) if (e.type === 'node') nodes.set(e.id, e)

/** The origin feature's centre, computed from its own OSM way — never hand-written. */
const paradeWay = osm.elements.find((e) => e.tags?.name === ORIGIN_NAME)
if (!paradeWay) throw new Error(`${ORIGIN_NAME} not found in survey data`)

const centreOf = (el) => {
  if (el.type === 'node') return { lat: el.lat, lon: el.lon }
  const pts = (el.nodes || []).map((id) => nodes.get(id)).filter(Boolean)
  if (!pts.length) return null
  return {
    lat: pts.reduce((s, p) => s + p.lat, 0) / pts.length,
    lon: pts.reduce((s, p) => s + p.lon, 0) / pts.length,
  }
}

const ORIGIN = centreOf(paradeWay)
const M_PER_DEG_LAT = 110540
const M_PER_DEG_LON = 111320 * Math.cos((ORIGIN.lat * Math.PI) / 180)

const r1 = (v) => Math.round(v * 10) / 10
const project = (lat, lon) => [
  r1((lon - ORIGIN.lon) * M_PER_DEG_LON),
  r1(-(lat - ORIGIN.lat) * M_PER_DEG_LAT),
]
const projectEl = (el) => {
  const c = centreOf(el)
  return c ? project(c.lat, c.lon) : null
}
const wayPoints = (el) =>
  (el.nodes || [])
    .map((id) => nodes.get(id))
    .filter(Boolean)
    .map((n) => project(n.lat, n.lon))

/** Lane widths in metres, so A2 does not have to guess. */
const ROAD_WIDTH = {
  primary: 10, secondary: 8.5, tertiary: 7, unclassified: 5.5,
  residential: 5, living_street: 4.5, service: 3.5, pedestrian: 6,
  footway: 2, path: 1.8, steps: 1.8, cycleway: 2,
}

/** The landmarks the brief names, matched against real OSM features. */
const LANDMARK_RULES = [
  { key: 'parade_ground', test: (t) => t.name === 'Parade Ground' },
  { key: 'veli_ground', test: (t) => t.name === 'Veli Ground' },
  { key: 'veli_park', test: (t) => t.name === 'Veli Park' },
  { key: 'karippalam_ground', test: (t) => t.name === 'Karippalam Ground' },
  { key: 'vasco_da_gama_square', test: (t) => t.name === 'Vasco da Gama Square' },
  { key: 'chinese_fishing_nets', test: (t) => t.name === 'Chinese Fishing Nets' },
  { key: 'fort_kochi_beach', test: (t) => t.name === 'Fort Kochi Beach' },
  { key: 'santa_cruz_basilica', test: (t) => /Santa Cruz Cathedral Basilica/i.test(t.name || '') },
  { key: 'st_francis_church', test: (t) => /^St Francis Church$/i.test(t.name || '') },
  { key: 'santa_cruz_ground', test: (t) => t.name === 'Santa Cruz Ground' },
  { key: 'cochin_united_club', test: (t) => t.name === 'Cochin United Club' },
  { key: 'nehru_childrens_park', test: (t) => t.name === 'Nehru Childrens Park' },
  { key: 'dutch_cemetery', test: (t) => t.name === 'Dutch Cemetery' },
  { key: 'beach_breakwater', test: (t) => t.name === 'Fort Kochi Beach Break Water' },
  { key: 'bastion_bungalow', test: (t) => t.name === 'Bastion Bungalow' },
  { key: 'cabral_yard', test: (t) => t.name === 'Cabral Yard' },
  { key: 'beach_market', test: (t) => t.name === 'Beach Market' },
]

const layout = {
  meta: {
    name: `${ORIGIN_NAME} — master layout`,
    generated: new Date().toISOString().slice(0, 10),
    scale: '1 unit = 1 metre',
    axes: { x: 'east', y: 'up', z: 'south (north is -z)' },
    origin: { lat: r1(ORIGIN.lat * 1e6) / 1e6, lon: r1(ORIGIN.lon * 1e6) / 1e6, of: ORIGIN_LABEL },
    source: 'OpenStreetMap via Overpass API',
    license: 'ODbL — "© OpenStreetMap contributors" must be shown in the UI',
  },
  landmarks: [],
  roads: [],
  buildings: [],
  areas: [],
  coastline: [],
  water: [],
  pois: [],
}

const seenLandmark = new Set()
for (const el of osm.elements) {
  const t = el.tags
  if (!t) continue

  // Landmarks
  for (const rule of LANDMARK_RULES) {
    if (seenLandmark.has(rule.key) || !rule.test(t)) continue
    const p = projectEl(el)
    if (!p) continue
    seenLandmark.add(rule.key)
    layout.landmarks.push({
      key: rule.key, name: t.name, osm: `${el.type}/${el.id}`,
      x: p[0], z: p[1],
      outline: el.type === 'way' ? wayPoints(el) : undefined,
    })
  }

  if (el.type === 'way') {
    const pts = wayPoints(el)
    if (pts.length < 2) continue

    if (t.highway && ROAD_WIDTH[t.highway]) {
      layout.roads.push({
        osm: el.id, name: t.name, kind: t.highway,
        width: ROAD_WIDTH[t.highway],
        surface: t.surface, oneway: t.oneway === 'yes' || undefined,
        points: pts,
      })
    } else if (t.building) {
      layout.buildings.push({
        osm: el.id, name: t.name,
        kind: t.building === 'yes' ? (t.amenity || t.tourism || 'building') : t.building,
        levels: Number(t['building:levels']) || undefined,
        points: pts,
      })
    } else if (t.natural === 'coastline') {
      layout.coastline.push({ osm: el.id, points: pts })
    } else if (t.natural === 'water' || t.waterway) {
      layout.water.push({ osm: el.id, name: t.name, points: pts })
    } else if (t.natural === 'beach') {
      layout.areas.push({ osm: el.id, name: t.name, kind: 'beach', points: pts })
    } else if (t.leisure || t.landuse) {
      layout.areas.push({
        osm: el.id, name: t.name,
        kind: t.leisure || t.landuse,
        points: pts,
      })
    }
  }

  // Points of interest, for A7's shop and stall placement
  if (el.type === 'node' && (t.shop || t.amenity || t.tourism)) {
    if (!t.name) continue
    layout.pois.push({
      osm: el.id, name: t.name,
      kind: t.shop ? `shop:${t.shop}` : t.amenity ? `amenity:${t.amenity}` : `tourism:${t.tourism}`,
      cuisine: t.cuisine,
      x: project(el.lat, el.lon)[0], z: project(el.lat, el.lon)[1],
    })
  }
}

writeFileSync(outPath, JSON.stringify(layout))

const missing = LANDMARK_RULES.filter((r) => !seenLandmark.has(r.key)).map((r) => r.key)
console.log(`origin (${ORIGIN_NAME}):`, ORIGIN.lat.toFixed(6), ORIGIN.lon.toFixed(6))
console.log('landmarks :', layout.landmarks.length, missing.length ? `(MISSING: ${missing.join(', ')})` : '(all found)')
console.log('roads     :', layout.roads.length)
console.log('buildings :', layout.buildings.length)
console.log('areas     :', layout.areas.length)
console.log('coastline :', layout.coastline.length)
console.log('water     :', layout.water.length)
console.log('pois      :', layout.pois.length)
console.log('\n=== landmark positions (metres from Parade Ground) ===')
for (const l of layout.landmarks) {
  const d = Math.round(Math.hypot(l.x, l.z))
  console.log(`  ${l.key.padEnd(24)} x=${String(l.x).padStart(8)}  z=${String(l.z).padStart(8)}   ${String(d).padStart(5)}m away`)
}
