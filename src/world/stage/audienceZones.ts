/**
 * Where people stand on the Parade Ground, in world metres.
 *
 * This module owns the *site* geometry for the event: the real ground outline,
 * the stage anchor derived from it, and the audience zones in front of the
 * stage. It renders nothing. The crowd simulation (another agent) fills these
 * polygons; the stage, the stalls and the shopfronts all position themselves
 * against the same frame so nothing ends up standing inside a speaker stack.
 *
 * Coordinates come straight from `data/fort-kochi-layout.json`
 * (`landmarks.parade_ground.outline`, OSM way/722602635). The outline is baked
 * in as a constant rather than imported from JSON so that this module has no
 * build-time dependency on the data file's module resolution and so the
 * numbers are reviewable next to the reasoning that uses them.
 */

export type Vec2 = { x: number; z: number }

/**
 * The real Parade Ground, 4.42 acres (17,906 m²), centroid (-2.9, -5.8).
 * Listed clockwise as seen from above with x east and z south, starting at the
 * north-east corner. The closing repeat of the first point is dropped.
 */
export const PARADE_GROUND_OUTLINE: readonly Vec2[] = [
  { x: 84.1, z: -69.7 }, // north-east corner
  { x: 16.5, z: 83.4 }, // south-east corner (Parade Road / Ridsdale Road side)
  { x: 7.7, z: 82.2 },
  { x: -100, z: 40.1 }, // south-west corner (Napier Street side)
  { x: -104.1, z: 33.7 },
  { x: 11.8, z: -100 }, // north-west corner (Church Road side)
]

/**
 * Named edges of the real outline, by index into `PARADE_GROUND_OUTLINE`
 * (the edge runs from vertex `i` to vertex `i + 1`).
 *
 * - 0: the 167 m south-east frontage along Parade Road. 22 of the real POIs
 *   sit within 70 m of it, so this is the commercial side — shops and stalls.
 * - 2: the 116 m south-west end toward Napier Street.
 * - 4: the 177 m north-west flank toward Church Road and the Dutch Cemetery.
 * - 5: the 78 m north-east end. Shortest edge, fewest neighbours (5 POIs
 *   within 70 m), and the one the service road reaches — so this is where a
 *   real production would put the stage and its trucks.
 */
export const GROUND_EDGE = {
  parade_road: 0,
  napier_end: 2,
  church_road: 4,
  stage_end: 5,
} as const

const STAGE_EDGE = GROUND_EDGE.stage_end

function edgeFrame(index: number) {
  const a = PARADE_GROUND_OUTLINE[index]
  const b = PARADE_GROUND_OUTLINE[(index + 1) % PARADE_GROUND_OUTLINE.length]
  const dx = b.x - a.x
  const dz = b.z - a.z
  const length = Math.hypot(dx, dz)
  const tangent: Vec2 = { x: dx / length, z: dz / length }
  // The outline is wound so that (tangent.z, -tangent.x) points out of the ground.
  const outward: Vec2 = { x: tangent.z, z: -tangent.x }
  return {
    a,
    b,
    length,
    tangent,
    outward,
    inward: { x: -outward.x, z: -outward.z } as Vec2,
    mid: { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 } as Vec2,
  }
}

/** Frames for every edge, so stalls and shopfronts can walk the real boundary. */
export const GROUND_EDGES = PARADE_GROUND_OUTLINE.map((_, i) => edgeFrame(i))

/** Deck size, matching a real 12 m × 6 m festival stage on a 1.4 m deck. */
export const STAGE_WIDTH = 12
export const STAGE_DEPTH = 6
export const STAGE_DECK_HEIGHT = 1.4

/**
 * How far inside the north-east boundary the deck centre sits. Ten metres
 * leaves ~7 m of back-of-house between the LED wall and the edge of the ground
 * for cases, the generator and the band's van, and still keeps 33 m of clear
 * ground either side of the towers.
 */
const STAGE_SETBACK = 10

const stageEdge = edgeFrame(STAGE_EDGE)

/** Centre of the deck, on the ground plane. */
export const STAGE_POSITION: Vec2 = {
  x: stageEdge.mid.x + stageEdge.inward.x * STAGE_SETBACK,
  z: stageEdge.mid.z + stageEdge.inward.z * STAGE_SETBACK,
}

/** Unit vector from the stage toward the audience (and the Pappanji). */
export const STAGE_FORWARD: Vec2 = { ...stageEdge.inward }

/** Unit vector along the stage front, stage-left to stage-right as seen by the crowd. */
export const STAGE_RIGHT: Vec2 = { ...stageEdge.tangent }

/**
 * Y rotation for anything built facing its own local +Z. −22.74°: the stage
 * squares up to the real north-east boundary, which puts the Pappanji at the
 * ground's centre 84.6 m dead ahead of the downstage edge.
 */
export const STAGE_YAW = Math.atan2(STAGE_FORWARD.x, STAGE_FORWARD.z)

/** Centre of the downstage edge — the origin of the audience frame. */
export const STAGE_FRONT: Vec2 = {
  x: STAGE_POSITION.x + STAGE_FORWARD.x * (STAGE_DEPTH / 2),
  z: STAGE_POSITION.z + STAGE_FORWARD.z * (STAGE_DEPTH / 2),
}

/** The Pappanji effigy stands at the centre of the ground; another agent owns it. */
export const PAPPANJI_POSITION: Vec2 = { x: 0, z: 0 }
/** Barricade ring the crowd must stay out of, because the effigy is set alight. */
export const PAPPANJI_KEEP_OUT_RADIUS = 14

/** Distance from the downstage edge to the effigy, down the ground's long axis. */
export const STAGE_TO_PAPPANJI = Math.hypot(
  PAPPANJI_POSITION.x - STAGE_FRONT.x,
  PAPPANJI_POSITION.z - STAGE_FRONT.z,
)

/**
 * Convert stage-frame metres to world metres.
 * @param forward metres out from the downstage edge
 * @param lateral metres to the crowd's right of the centre line
 */
export function stageFrameToWorld(forward: number, lateral: number): Vec2 {
  return {
    x: STAGE_FRONT.x + STAGE_FORWARD.x * forward + STAGE_RIGHT.x * lateral,
    z: STAGE_FRONT.z + STAGE_FORWARD.z * forward + STAGE_RIGHT.z * lateral,
  }
}

/** Inverse of `stageFrameToWorld`, for deciding which zone a point is in. */
export function worldToStageFrame(point: Vec2): { forward: number; lateral: number } {
  const dx = point.x - STAGE_FRONT.x
  const dz = point.z - STAGE_FRONT.z
  return {
    forward: dx * STAGE_FORWARD.x + dz * STAGE_FORWARD.z,
    lateral: dx * STAGE_RIGHT.x + dz * STAGE_RIGHT.z,
  }
}

export type ZoneKind =
  | 'pit' // crushed against the barrier
  | 'dance' // the dance floor proper
  | 'standing' // watching, drink in hand
  | 'wing' // side-on view past the PA
  | 'queue' // waiting at a stall
  | 'promenade' // walking the ring, not watching

export type AudienceZone = {
  id: string
  kind: ZoneKind
  /** Convex polygon in world metres, consistently wound, on y = 0. */
  polygon: readonly Vec2[]
  areaSqM: number
  /** People per m² when the ground is completely full (23:50). */
  peakDensity: number
  /** Direction the people in this zone should face. */
  facing: Vec2
  /** 0 = standing still, 1 = jumping. Scales the crowd animation. */
  energy: number
  /** Zones near the front fill last and empty first; 0..1 weight by fill level. */
  fillOrder: number
}

export type KeepOut =
  | { shape: 'circle'; id: string; centre: Vec2; radius: number }
  | { shape: 'polygon'; id: string; polygon: readonly Vec2[] }

function polygonArea(polygon: readonly Vec2[]): number {
  let total = 0
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]
    const b = polygon[(i + 1) % polygon.length]
    total += a.x * b.z - b.x * a.z
  }
  return Math.abs(total) / 2
}

/** Rectangle in the stage frame, returned as a world polygon. */
function stageRect(
  forwardNear: number,
  forwardFar: number,
  lateralLeft: number,
  lateralRight: number,
): Vec2[] {
  return [
    stageFrameToWorld(forwardNear, lateralLeft),
    stageFrameToWorld(forwardNear, lateralRight),
    stageFrameToWorld(forwardFar, lateralRight),
    stageFrameToWorld(forwardFar, lateralLeft),
  ]
}

/**
 * Trapezoid in the stage frame. Needed on the west side, where the real
 * boundary runs away from the stage axis at about 10°, so a rectangle would
 * either waste ground or hang over the wall.
 */
function stageQuad(
  forwardNear: number,
  nearLeft: number,
  nearRight: number,
  forwardFar: number,
  farLeft: number,
  farRight: number,
): Vec2[] {
  return [
    stageFrameToWorld(forwardNear, nearLeft),
    stageFrameToWorld(forwardNear, nearRight),
    stageFrameToWorld(forwardFar, farRight),
    stageFrameToWorld(forwardFar, farLeft),
  ]
}

/** Everyone in front of the stage looks back at it. */
const TOWARD_STAGE: Vec2 = { x: -STAGE_FORWARD.x, z: -STAGE_FORWARD.z }

function zone(
  id: string,
  kind: ZoneKind,
  polygon: readonly Vec2[],
  peakDensity: number,
  energy: number,
  fillOrder: number,
  facing: Vec2 = TOWARD_STAGE,
): AudienceZone {
  return {
    id,
    kind,
    polygon,
    areaSqM: polygonArea(polygon),
    peakDensity,
    facing,
    energy,
    fillOrder,
  }
}

/**
 * Measured against the real outline: in the stage frame the ground runs from
 * lateral −42 to +38 at the downstage edge and widens to −75 on the west side
 * by 100 m out, while the east (Parade Road) boundary stays at about +38 all
 * the way — that edge happens to be within 1.3° of parallel with the stage
 * axis, which is exactly why the stage squares up to this end so well.
 *
 * Densities are what crowds actually reach: a pressed front pit is 2+
 * people/m², a dance floor about 1, people standing with a drink about 0.5,
 * strollers under 0.2.
 */
export const AUDIENCE_ZONES: readonly AudienceZone[] = [
  zone('pit', 'pit', stageRect(2.6, 14, -14, 14), 2.1, 1, 0.95),
  zone('dancefloor', 'dance', stageRect(14, 34, -24, 24), 1.15, 0.9, 0.8),
  zone('standing-mid', 'standing', stageRect(34, 56, -32, 28), 0.62, 0.55, 0.55),
  zone('standing-rear', 'standing', stageRect(56, 70, -40, 28), 0.38, 0.3, 0.3),
  zone('wing-left', 'wing', stageRect(3, 26, -36, -20), 0.55, 0.5, 0.45),
  zone('wing-right', 'wing', stageRect(3, 26, 20, 34), 0.55, 0.5, 0.45),
  // Past the effigy the ground keeps going; people drift down there to look
  // back at the stage and up at the Pappanji.
  zone('far-field', 'standing', stageQuad(70, -46, 28, 100, -58, 28), 0.22, 0.2, 0.15),
  // The ring where people walk between the stalls and the crowd. Facing is
  // along the ring rather than at the stage, so walkers read as walking.
  zone('promenade-east', 'promenade', stageRect(4, 98, 29, 34.5), 0.2, 0.15, 0.25, {
    x: STAGE_FORWARD.x,
    z: STAGE_FORWARD.z,
  }),
  zone(
    'promenade-west',
    'promenade',
    stageQuad(18, -44, -38, 96, -70, -62),
    0.18,
    0.15,
    0.2,
    { x: -STAGE_FORWARD.x, z: -STAGE_FORWARD.z },
  ),
]

/** Structures the crowd simulation must route around. */
export const CROWD_KEEP_OUT: readonly KeepOut[] = [
  {
    shape: 'polygon',
    id: 'stage-and-backstage',
    // Deck, towers and the back-of-house strip behind the LED wall.
    polygon: stageRect(-13, 2.4, -11, 11),
  },
  {
    shape: 'polygon',
    id: 'pa-stack-left',
    polygon: stageRect(-1.5, 2.5, -11.2, -7.6),
  },
  {
    shape: 'polygon',
    id: 'pa-stack-right',
    polygon: stageRect(-1.5, 2.5, 7.6, 11.2),
  },
  {
    shape: 'circle',
    id: 'foh-tower',
    // Front-of-house mix position, on the centre line where it has to be.
    centre: stageFrameToWorld(40, 0),
    radius: 3.6,
  },
  {
    shape: 'circle',
    id: 'pappanji',
    centre: PAPPANJI_POSITION,
    radius: PAPPANJI_KEEP_OUT_RADIUS,
  },
]

/**
 * How many people a zone holds at a given ground-fill level.
 * Front zones stay empty until the ground is busy, which is why each zone
 * carries a `fillOrder`: at fill 0.3 the pit is still thin and the promenade
 * is already moving.
 */
export function zonePopulation(zoneItem: AudienceZone, fill: number): number {
  const clamped = Math.min(Math.max(fill, 0), 1)
  // Smoothstep from "nobody here yet" to full, centred on the zone's fill order.
  const t = Math.min(Math.max((clamped - zoneItem.fillOrder * 0.6) / 0.45, 0), 1)
  const eased = t * t * (3 - 2 * t)
  return Math.round(zoneItem.areaSqM * zoneItem.peakDensity * eased)
}

/** Total people the zones want at a given fill level. */
export function audiencePopulation(fill: number): number {
  return AUDIENCE_ZONES.reduce((sum, z) => sum + zonePopulation(z, fill), 0)
}

function pointInPolygon(point: Vec2, polygon: readonly Vec2[]): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]
    const b = polygon[j]
    if (
      a.z > point.z !== b.z > point.z &&
      point.x < ((b.x - a.x) * (point.z - a.z)) / (b.z - a.z) + a.x
    ) {
      inside = !inside
    }
  }
  return inside
}

/** True when a point is inside the real ground outline. */
export function isOnParadeGround(point: Vec2): boolean {
  return pointInPolygon(point, PARADE_GROUND_OUTLINE)
}

/** True when a point falls inside any structure the crowd must avoid. */
export function isBlocked(point: Vec2): boolean {
  for (const block of CROWD_KEEP_OUT) {
    if (block.shape === 'circle') {
      if (Math.hypot(point.x - block.centre.x, point.z - block.centre.z) < block.radius) {
        return true
      }
    } else if (pointInPolygon(point, block.polygon)) {
      return true
    }
  }
  return false
}

/**
 * Sample a free standing position inside a zone. Rejection-sampled against the
 * keep-outs; gives up after a bounded number of tries so a caller filling
 * thousands of slots can never stall.
 */
export function sampleZone(
  zoneItem: AudienceZone,
  rng: () => number,
  attempts = 8,
): Vec2 | null {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const p of zoneItem.polygon) {
    if (p.x < minX) minX = p.x
    if (p.x > maxX) maxX = p.x
    if (p.z < minZ) minZ = p.z
    if (p.z > maxZ) maxZ = p.z
  }
  for (let i = 0; i < attempts; i++) {
    const candidate: Vec2 = {
      x: minX + rng() * (maxX - minX),
      z: minZ + rng() * (maxZ - minZ),
    }
    if (
      pointInPolygon(candidate, zoneItem.polygon) &&
      isOnParadeGround(candidate) &&
      !isBlocked(candidate)
    ) {
      return candidate
    }
  }
  return null
}

/** Which zone a world point sits in, or null if it is outside all of them. */
export function zoneAt(point: Vec2): AudienceZone | null {
  for (const zoneItem of AUDIENCE_ZONES) {
    if (pointInPolygon(point, zoneItem.polygon)) return zoneItem
  }
  return null
}
