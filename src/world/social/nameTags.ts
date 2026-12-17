/**
 * Choosing which name tags to draw.
 *
 * THE PROBLEM. A name tag is useful exactly when it tells you who the person in
 * front of you is. In a crowd it stops being useful and becomes a grey wall
 * across the middle of the screen that hides the thing you came to look at. The
 * brief's number is 880 people; drawing 880 labels is not a performance problem
 * (one instanced draw call handles it) — it is a LEGIBILITY problem, and no
 * amount of transparency fixes it.
 *
 * THE RULE, in priority order:
 *   1. A hard budget. At most MAX_TAGS labels exist, ever, at any crowd size.
 *      The budget is a property of the screen, not of the room.
 *   2. Nearest first. The people whose names you want are the people you could
 *      talk to.
 *   3. No two labels may overlap on screen. This is the one that actually
 *      solves the wall: in a dense crowd the nearest dozen people project into
 *      a small patch of screen, so overlap rejection alone collapses forty
 *      candidates into five or six readable labels, automatically, without any
 *      tuning per crowd density.
 *   4. Priority overrides distance. Someone who is SPEAKING, or who just waved
 *      at you, gets their name shown even from further back — because that is
 *      precisely the moment the name is the answer to a question you are asking.
 *   5. Occluded tags are hidden, not clipped. Half a name behind a stall reads
 *      as a rendering bug.
 *
 * WHAT THIS FILE IS NOT. It does not draw anything and it does not know what a
 * camera is. Projection arrives as a callback, so the whole selection is pure
 * arithmetic over plain numbers and can be run against 880 synthetic people in
 * Node to prove the drawn count stays bounded — which is the claim that matters
 * and the one that is easy to get wrong.
 */

/** Hard cap on labels on screen. Also the number of cells in the tag atlas, so
 *  the renderer stays at one draw call. Raising it means a bigger atlas. */
export const MAX_TAGS = 16

/**
 * How many candidates get projected and overlap-tested.
 *
 * Three times the budget. Overlap rejection throws candidates away, so the
 * shortlist has to be longer than the budget or a tight knot of six people
 * would leave twelve slots empty while legible labels existed further back.
 * Three is where the drawn count stops increasing in the dense tests.
 */
export const SHORTLIST = MAX_TAGS * 3

/** Past this a name is not worth a label even if a slot is free. */
export const TAG_MAX_DISTANCE = 46
/** Priority candidates — speaking, or emoting at you — carry this far. */
export const TAG_PRIORITY_DISTANCE = 72

/** Full-size label footprint, in CSS pixels at the chosen scale. */
export const TAG_PIXEL_WIDTH = 146
export const TAG_PIXEL_HEIGHT = 36

/** Inside this, a tag is drawn at full size. */
export const TAG_FULL_DISTANCE = 12
/** Smallest a tag may shrink to. Below ~0.55 the name stops being readable, so
 *  there is no point drawing it smaller — it should be dropped instead. */
export const TAG_MIN_SCALE = 0.55

/** Where the fade begins and ends, as a fraction of the distance limit. */
const FADE_START = 0.62

export type TagCandidate = {
  id: string
  /** Already sanitised. See `displayName` — this module will not trust it. */
  name: string
  /** World anchor: usually a little above the head. */
  x: number
  y: number
  z: number
  /**
   * 0 ordinary, 1 worth keeping at range (speaking, emoting at you), 2 pinned
   * (a friend you came with). Higher priority beats nearer distance.
   */
  priority: number
}

export type PlannedTag = {
  id: string
  name: string
  x: number
  y: number
  z: number
  distance: number
  /** 0..1 */
  opacity: number
  /** Multiplier on the full-size footprint. */
  scale: number
  /** Normalised device coordinates of the anchor, for debugging and for the
   *  renderer that needs no second projection. */
  ndcX: number
  ndcY: number
  priority: number
}

export function emptyPlannedTag(): PlannedTag {
  return {
    id: '',
    name: '',
    x: 0,
    y: 0,
    z: 0,
    distance: 0,
    opacity: 0,
    scale: 1,
    ndcX: 0,
    ndcY: 0,
    priority: 0,
  }
}

/** Projection into NDC. Returns false when the point is behind the camera or
 *  outside the frustum — the caller supplies this so the planner never imports
 *  three.js and stays testable. */
export type ProjectFn = (
  x: number,
  y: number,
  z: number,
  out: { x: number; y: number; z: number },
) => boolean

export type PlanInput = {
  candidates: readonly TagCandidate[]
  /** Valid entries in `candidates`; the array is reused and longer than this. */
  count: number
  cameraX: number
  cameraY: number
  cameraZ: number
  project: ProjectFn
  /** Viewport in CSS pixels, for converting label footprints into NDC boxes. */
  viewportWidth: number
  viewportHeight: number
  /** Ids currently behind geometry. Supplied by the occlusion scheduler. */
  hidden?: ReadonlySet<string>
  /** Ids the local player has blocked: no body, no name, nothing. */
  blocked?: ReadonlySet<string>
  /** Tags off entirely (photo mode). Returns 0 without touching anything. */
  enabled?: boolean
  budget?: number
}

type Shortlisted = {
  index: number
  distanceSq: number
  priority: number
}

/** Ranking key. Priority dominates distance completely, so a speaking player
 *  40 m away outranks a silent one at 3 m — which is the whole point of having
 *  a priority at all. Within a priority band, nearer wins. */
function better(aPriority: number, aDistSq: number, bPriority: number, bDistSq: number): boolean {
  if (aPriority !== bPriority) return aPriority > bPriority
  return aDistSq < bDistSq
}

export class NameTagPlanner {
  private readonly shortlist: Shortlisted[] = []
  private shortlistCount = 0
  private readonly ndc = { x: 0, y: 0, z: 0 }
  /** Accepted NDC boxes this frame: minX, minY, maxX, maxY per slot. */
  private readonly boxes = new Float64Array(MAX_TAGS * 4)
  /** Diagnostics. Not for the renderer — for proving the thing works. */
  private lastConsidered = 0
  private lastProjected = 0
  private lastRejectedOverlap = 0

  constructor() {
    for (let i = 0; i < SHORTLIST; i++) {
      this.shortlist.push({ index: -1, distanceSq: Infinity, priority: -1 })
    }
  }

  get consideredCount(): number {
    return this.lastConsidered
  }
  get projectedCount(): number {
    return this.lastProjected
  }
  get overlapRejectedCount(): number {
    return this.lastRejectedOverlap
  }

  /**
   * Fills `out` with the tags to draw and returns how many.
   *
   * `out` is caller-owned and reused; entries past the returned count are stale
   * leftovers and must be ignored. The return value never exceeds
   * `min(budget, MAX_TAGS)` whatever the crowd size — that is the invariant the
   * whole file exists to guarantee.
   */
  plan(input: PlanInput, out: PlannedTag[]): number {
    this.lastConsidered = 0
    this.lastProjected = 0
    this.lastRejectedOverlap = 0

    if (input.enabled === false) return 0

    const budget = Math.min(MAX_TAGS, Math.max(0, input.budget ?? MAX_TAGS))
    if (budget === 0) return 0

    const viewportWidth = input.viewportWidth > 0 ? input.viewportWidth : 1
    const viewportHeight = input.viewportHeight > 0 ? input.viewportHeight : 1

    // ---- 1. Shortlist by (priority, distance). One pass, no allocation, and
    // in the common case one comparison per candidate — the early-out against
    // the worst shortlisted entry is what keeps 880 candidates cheap.
    for (const slot of this.shortlist) {
      slot.index = -1
      slot.distanceSq = Infinity
      slot.priority = -1
    }
    this.shortlistCount = 0

    const count = Math.min(input.count, input.candidates.length)
    for (let i = 0; i < count; i++) {
      const candidate = input.candidates[i]
      if (candidate.name.length === 0) continue
      if (input.blocked !== undefined && input.blocked.has(candidate.id)) continue
      if (input.hidden !== undefined && input.hidden.has(candidate.id)) continue

      const dx = candidate.x - input.cameraX
      const dy = candidate.y - input.cameraY
      const dz = candidate.z - input.cameraZ
      const distanceSq = dx * dx + dy * dy + dz * dz
      if (!Number.isFinite(distanceSq)) continue

      const priority = candidate.priority > 0 ? Math.min(2, Math.floor(candidate.priority)) : 0
      const limit = priority > 0 ? TAG_PRIORITY_DISTANCE : TAG_MAX_DISTANCE
      if (distanceSq > limit * limit) continue

      this.lastConsidered++

      // Worse than everything already shortlisted, and the list is full: skip.
      if (this.shortlistCount === SHORTLIST) {
        const worst = this.shortlist[SHORTLIST - 1]
        if (!better(priority, distanceSq, worst.priority, worst.distanceSq)) continue
      }

      // Insertion into a sorted fixed array. Bounded by SHORTLIST, and only
      // reached by candidates that actually beat the current worst.
      let position = Math.min(this.shortlistCount, SHORTLIST - 1)
      while (
        position > 0 &&
        better(priority, distanceSq, this.shortlist[position - 1].priority, this.shortlist[position - 1].distanceSq)
      ) {
        const target = this.shortlist[position]
        const source = this.shortlist[position - 1]
        target.index = source.index
        target.distanceSq = source.distanceSq
        target.priority = source.priority
        position--
      }
      const entry = this.shortlist[position]
      entry.index = i
      entry.distanceSq = distanceSq
      entry.priority = priority
      if (this.shortlistCount < SHORTLIST) this.shortlistCount++
    }

    // ---- 2. Project, de-overlap, accept.
    let written = 0
    for (let s = 0; s < this.shortlistCount && written < budget; s++) {
      const slot = this.shortlist[s]
      if (slot.index < 0) continue
      const candidate = input.candidates[slot.index]

      if (!input.project(candidate.x, candidate.y, candidate.z, this.ndc)) continue
      const ndcX = this.ndc.x
      const ndcY = this.ndc.y
      if (!Number.isFinite(ndcX) || !Number.isFinite(ndcY)) continue
      // A small margin outside the viewport, so a tag does not pop as its
      // owner walks in from the edge.
      if (ndcX < -1.25 || ndcX > 1.25 || ndcY < -1.25 || ndcY > 1.25) continue
      this.lastProjected++

      const distance = Math.sqrt(slot.distanceSq)
      const scale = scaleForDistance(distance)

      // Label footprint in NDC. NDC spans 2 units across the viewport, so one
      // pixel is 2 / viewport units and a W-pixel box has half-extent
      // W / viewport.
      const halfWidth = (TAG_PIXEL_WIDTH * scale) / viewportWidth
      const halfHeight = (TAG_PIXEL_HEIGHT * scale) / viewportHeight
      const minX = ndcX - halfWidth
      const maxX = ndcX + halfWidth
      const minY = ndcY - halfHeight
      const maxY = ndcY + halfHeight

      let overlaps = false
      for (let b = 0; b < written; b++) {
        const base = b * 4
        if (
          minX < this.boxes[base + 2] &&
          maxX > this.boxes[base] &&
          minY < this.boxes[base + 3] &&
          maxY > this.boxes[base + 1]
        ) {
          overlaps = true
          break
        }
      }
      if (overlaps) {
        this.lastRejectedOverlap++
        continue
      }

      const base = written * 4
      this.boxes[base] = minX
      this.boxes[base + 1] = minY
      this.boxes[base + 2] = maxX
      this.boxes[base + 3] = maxY

      const limit = slot.priority > 0 ? TAG_PRIORITY_DISTANCE : TAG_MAX_DISTANCE
      const tag = out[written] ?? emptyPlannedTag()
      if (out[written] === undefined) out.push(tag)
      tag.id = candidate.id
      tag.name = candidate.name
      tag.x = candidate.x
      tag.y = candidate.y
      tag.z = candidate.z
      tag.distance = distance
      tag.opacity = opacityForDistance(distance, limit)
      tag.scale = scale
      tag.ndcX = ndcX
      tag.ndcY = ndcY
      tag.priority = slot.priority
      written++
    }

    return written
  }
}

/**
 * Label size as a fraction of full, by distance.
 *
 * Constant SCREEN size (scale 1 everywhere) is what a lot of games do and it is
 * wrong here: it makes someone 40 m away shout as loudly as someone beside you,
 * and it is the fastest route to the grey wall. Constant WORLD size is wrong the
 * other way — at 30 m the name is three pixels tall. So: full size where you can
 * talk to the person, then a gentle taper with a floor, because a label is
 * either readable or it should not be drawn.
 */
export function scaleForDistance(distance: number): number {
  if (!Number.isFinite(distance) || distance <= TAG_FULL_DISTANCE) return 1
  const scale = Math.sqrt(TAG_FULL_DISTANCE / distance)
  return Math.max(TAG_MIN_SCALE, Math.min(1, scale))
}

/**
 * Opacity by distance, with a smooth tail so tags fade rather than pop.
 *
 * The fade starts well before the limit (at 62% of it) for a specific reason:
 * de-overlap means the tag at the limit may be the one that gets dropped next
 * frame as someone walks past it, and a tag that was already faint when it
 * disappeared is not noticed. A tag at full opacity that vanishes is.
 */
export function opacityForDistance(distance: number, limit = TAG_MAX_DISTANCE): number {
  if (!Number.isFinite(distance) || distance < 0) return 0
  if (distance >= limit) return 0
  const start = limit * FADE_START
  if (distance <= start) return 1
  const t = (distance - start) / (limit - start)
  return Math.max(0, Math.min(1, 1 - t * t))
}

/**
 * What a name is allowed to contain, enforced again at the point of DRAWING.
 *
 * The entry panel caps names at 16 characters and the room server runs the same
 * sanitiser on hello (`sanitizeName` in server/protocol.mjs strips control
 * characters and angle brackets, collapses whitespace and slices to
 * MAX_NAME_LENGTH) — so the wire is already defended. This runs anyway, because
 * this is the function that puts a stranger's bytes in front of a crowd and it
 * must not depend on a server version, a relay, or a future refactor for that
 * to be safe.
 *
 * On top of the server's rules it also:
 *   - strips combining marks, which is the Zalgo trick: a 16-character name of
 *     stacked diacritics draws a vertical smear over half the screen and no
 *     length cap stops it, because every mark is one character.
 *   - strips zero-width and bidi-override characters, which are invisible in
 *     the entry field and reorder everything after them.
 *   - collapses any run of the same character past four, so "!!!!!!!!!!!!!!!!"
 *     is a name rather than a banner.
 *   - hard-caps at NAME_DRAW_LIMIT graphemes-ish, below the wire cap, because a
 *     16-character name in a wide script still has to fit the plate.
 */
export const NAME_DRAW_LIMIT = 16

export function displayName(raw: string): string {
  if (typeof raw !== 'string' || raw.length === 0) return ''
  const stripped = raw
    // Control characters, DEL, and angle brackets. Same set as the server.
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    // Combining marks (Zalgo), zero-width, bidi overrides, and the invisible
    // formatting block. None of these belong in a name over someone's head.
    // The combining marks are the TARGET of this strip, not an accident of
    // one. The linter's suggestion — normalise to NFC — would COMPOSE them onto
    // the base letter rather than remove them, which is the exact opposite of
    // what a Zalgo guard has to do.
    // oxlint-disable-next-line no-misleading-character-class
    .replace(/[\u0300-\u036f\u0483-\u0489\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20f0\ufe00-\ufe0f\ufe20-\ufe2f]/g, '')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
    // Lone surrogate halves. A name can arrive truncated mid-emoji — any byte
    // cap upstream can do it — and a half pair renders as a replacement box
    // whose WIDTH differs between platforms, so the overlap boxes this module
    // computes would no longer match what is drawn. Paired surrogates are left
    // alone; only orphans go.
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g, '')
    .replace(/(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()

  if (stripped.length === 0) return ''

  // Collapse long runs. Walks code points, not UTF-16 units, so an emoji run is
  // collapsed as emoji rather than as surrogate halves.
  let collapsed = ''
  let previous = ''
  let run = 0
  for (const character of stripped) {
    if (character === previous) {
      run++
      if (run >= 4) continue
    } else {
      previous = character
      run = 1
    }
    collapsed += character
  }

  // Cap by code point, so slicing never splits a surrogate pair into a lone
  // half — which renders as a replacement box and, worse, is a different string
  // on every platform.
  let limited = ''
  let used = 0
  for (const character of collapsed) {
    if (used >= NAME_DRAW_LIMIT) break
    limited += character
    used++
  }
  return limited
}
