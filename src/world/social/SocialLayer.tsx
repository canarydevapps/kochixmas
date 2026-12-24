/**
 * The social layer: one component, one render loop, four draw calls.
 *
 * Mounted INSIDE the Canvas. It owns every per-frame decision the module makes
 * — which emotes are playing, which name tags are drawn, who is in the midnight
 * count, where the lanterns are — and writes the results straight into instanced
 * buffers. It holds no React state and never re-renders while anything moves.
 *
 * WHY ONE LOOP AND NOT FOUR COMPONENTS. Everything here reads the same two
 * things: the room's sampled players and the camera. Four components would
 * sample the room four times a frame (each sample walks every track and
 * interpolates it), and would have no defined order — so a name tag could be
 * placed from one frame's positions and a plume from the next. One loop samples
 * once and spends it four ways.
 *
 * DRAW CALLS, stated plainly:
 *   1. emote plumes + beacons  — instanced quads, additive, depth-tested
 *   2. emote ground rings      — instanced analytic annuli, additive
 *   3. name tags               — instanced quads, alpha, drawn over the world
 *   4. released lanterns       — instanced quads, additive
 * Four, constant, whatever the crowd size. Triangles: 2 per instance for the
 * quad fields and 2 for the rings, so the ceiling is
 * (1088 + 64 + 16 + 72) x 2 = 2,480 triangles. There are no lights: every
 * material is unlit and emissive.
 */

import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { CanvasTexture, Object3D, Raycaster, SRGBColorSpace, Vector3 } from 'three'

import type { RemotePlayerView } from '../../net/interpolation'
import {
  ATLAS_COLUMNS,
  ATLAS_ROWS,
  CELL_LANTERN,
  angularScale,
  burstInstanceBudget,
  distanceVisibility,
  emptyQuad,
  evaluateBeacon,
  evaluateParticle,
  evaluateRing,
  particleCountFor,
  PARTICLES_PER_EMOTE,
  type GroundRing,
} from './burst'
import {
  buildGlyphAtlasCanvas,
  buildTagAtlasCanvas,
  paintTagCell,
  TAG_ATLAS_COLUMNS,
  TAG_ATLAS_ROWS,
} from './atlas'
import { socialBus } from './bus'
import {
  EMOTE_COLOR,
  LOCAL_EMOTE_RATE,
  TokenBucket,
  type EmoteBatch,
  type EmoteId,
  emoteFromCode,
} from './emotes'
import { EmoteRegistry, hashId, MAX_ACTIVE_EMOTES, type ActiveEmoteView } from './emoteState'
import { setLocalEmote } from './localEmote'
import { LanternFlock, MAX_LANTERNS, type LanternView } from './lanterns'
import { RemoteCheerWatcher } from '../midnight/crowdCheer'
import { readSharedTimeline } from '../midnight/sharedTimeline'
import {
  CountIn,
  joinWindowOpen,
  momentIntensity,
  type MidnightTimeline,
} from './midnight'
import {
  MAX_TAGS,
  NameTagPlanner,
  TAG_PIXEL_HEIGHT,
  TAG_PIXEL_WIDTH,
  displayName,
  type PlannedTag,
  type TagCandidate,
} from './nameTags'
import { OcclusionScheduler } from './occlusion'
import { createQuadField, createRingField, createTagField, writeQuad, writeRing } from './quadField'
import {
  UnisonMeter,
  crowdJoinIntensity,
  emptyUnisonReading,
  type UnisonReading,
} from './unison'

/** Where a name tag floats relative to the avatar's own height. */
const TAG_HEAD_FACTOR = 1.06
/** Plumes start at the head, not the feet. */
const BURST_HEAD_FACTOR = 1.0
/** Appearance heights arrive in centimetres. */
const CM = 0.01

/** Accent ring colours on a name plate. Speaking beats emoting: knowing who the
 *  voice belongs to is more urgent than knowing who waved. */
const SPEAKING_ACCENT = 'rgba(120, 220, 255, 0.85)'
const EMOTING_ACCENT = 'rgba(255, 205, 120, 0.8)'

export type SocialLayerProps = {
  /** False in the lobby. Everything is parked and the loop early-outs. */
  active: boolean
  /** The local player's server id. Null when offline — emotes still play
   *  locally, which is what makes single player feel the same. */
  selfId: string | null
  /** The local avatar's feet position and facing. Called once per frame; pass
   *  `localPose` from src/player. */
  getSelf: () => { x: number; z: number; heading: number }
  /** Exactly `RoomApi.sample`. Pull-based and allocation-free. */
  sample: (out: RemotePlayerView[]) => number
  /** Puts one emote on the wire. Returns false with no socket, in which case
   *  the emote still plays locally. */
  sendEmote?: (emote: EmoteId) => boolean
  /** Subscribes to relayed emote batches. Returns an unsubscribe. */
  subscribeEmotes?: (listener: (batch: EmoteBatch) => void) => () => void
  /** Terrain height under a world position. Defaults to flat zero, matching
   *  what Scene currently hands RemotePlayers. */
  groundHeight?: (x: number, z: number) => number
  /** Blocked players: no body, no tag, no plume, no lantern. */
  blockedIds?: ReadonlySet<string>
  /** Who is currently talking. Their tags are prioritised and accented. */
  speakingIds?: ReadonlySet<string>
  /**
   * Seconds until midnight by the SERVER clock; negative afterwards.
   *
   * A prop only changes when the parent re-renders, which for `useCountdown` is
   * once a second. That is right for the integer being DRAWN and wrong for the
   * strike, which has to land on a frame: a once-a-second prop can fire the
   * lantern release up to a second late, and late is the one thing a shared
   * moment cannot be. Pass `getSecondsToMidnight` as well (or instead) and the
   * render loop reads the clock itself, every frame.
   */
  secondsToMidnight?: number
  /** Per-frame reader for the above. `() => (EVENT.target - serverNow()) / 1000`.
   *  Preferred; the prop is the fallback for a caller that has no getter. */
  getSecondsToMidnight?: () => number
  /** Supplied by the midnight agent. Absent, the default phases are derived. */
  timeline?: MidnightTimeline
  /** Per-frame reader for the above, for the same reason as the clock getter. */
  getTimeline?: () => MidnightTimeline
  /** App's 0..1 evening fill, for the ambient crowd's share of the roar. */
  phase?: number
  /** Scene objects to raycast for name-tag occlusion. Undefined or empty means
   *  no occlusion test — tags are then simply drawn over the world. */
  occluders?: Object3D[]
  /**
   * The crowd reading, reported once a frame. THIS IS THE HOOK the midnight,
   * crowd, audio and grade agents consume.
   *
   * `derived.moment` is how loud the MOMENT is (a function of time alone) and
   * `reading.roar` is how many PEOPLE are in it. They are kept separate because
   * multiplying them is what makes a well-attended midnight overwhelming and a
   * quiet one honest, and only the consumer knows which it wants.
   * `derived.crowdJoin` is how hard the ambient 880 should join in.
   */
  onUnison?: (
    reading: Readonly<UnisonReading>,
    timeline: MidnightTimeline,
    derived: { moment: number; crowdJoin: number },
  ) => void
  /** Off during photo mode, or by preference. */
  showNameTags?: boolean
}

export default function SocialLayer({
  active,
  selfId,
  getSelf,
  sample,
  sendEmote,
  subscribeEmotes,
  groundHeight,
  blockedIds,
  speakingIds,
  secondsToMidnight = Number.POSITIVE_INFINITY,
  getSecondsToMidnight,
  timeline,
  getTimeline,
  phase = 1,
  occluders,
  onUnison,
  showNameTags = true,
}: SocialLayerProps) {
  const size = useThree((state) => state.size)

  /*
   * Everything with a lifetime longer than a frame. One useMemo with no
   * dependencies: these are allocated on mount and disposed on unmount, and a
   * dependency that changed mid-evening would throw away the registry — which
   * means every plume in the air vanishing because a prop was re-created.
   */
  const core = useMemo(() => {
    const registry = new EmoteRegistry()
    const meter = new UnisonMeter()
    const planner = new NameTagPlanner()
    const occlusion = new OcclusionScheduler()
    const flock = new LanternFlock()
    const countIn = new CountIn()
    const cheers = new RemoteCheerWatcher()
    /* Seeded at zero rather than `Date.now()`: reading the clock during render
     * is impure, and the first `refill` sees an enormous elapsed time and fills
     * the bucket — which is exactly what walking into the world should do. */
    const bucket = new TokenBucket(LOCAL_EMOTE_RATE, 0)

    const glyphCanvas = buildGlyphAtlasCanvas()
    const tagCanvas = buildTagAtlasCanvas()
    const glyphTexture = new CanvasTexture(glyphCanvas ?? undefined)
    glyphTexture.colorSpace = SRGBColorSpace
    const tagTexture = new CanvasTexture(tagCanvas ?? undefined)
    tagTexture.colorSpace = SRGBColorSpace

    const plumes = createQuadField({
      capacity: burstInstanceBudget(MAX_ACTIVE_EMOTES),
      texture: glyphTexture,
      atlasColumns: ATLAS_COLUMNS,
      atlasRows: ATLAS_ROWS,
      renderOrder: 6,
    })
    const rings = createRingField(MAX_ACTIVE_EMOTES)
    rings.mesh.renderOrder = 5
    const lanterns = createQuadField({
      capacity: MAX_LANTERNS,
      texture: glyphTexture,
      atlasColumns: ATLAS_COLUMNS,
      atlasRows: ATLAS_ROWS,
      renderOrder: 6,
    })
    const tags = createTagField({
      capacity: MAX_TAGS,
      texture: tagTexture,
      atlasColumns: TAG_ATLAS_COLUMNS,
      atlasRows: TAG_ATLAS_ROWS,
      // Tags are hidden explicitly by the occlusion scheduler, never clipped by
      // the depth buffer: half a name cut on the diagonal of a stall roof reads
      // as a broken renderer, not as "behind a stall".
      depthTest: false,
      renderOrder: 20,
    })

    return {
      registry,
      meter,
      planner,
      occlusion,
      flock,
      countIn,
      cheers,
      bucket,
      glyphTexture,
      tagTexture,
      tagContext: tagCanvas?.getContext('2d') ?? null,
      plumes,
      rings,
      lanterns,
      tags,
      /** Slot bookkeeping for the tag atlas, so a cell is only repainted when
       *  the name in it actually changes. */
      slotOf: new Map<string, number>(),
      slotNames: new Array<string>(MAX_TAGS).fill(''),
      slotAccents: new Array<string | null>(MAX_TAGS).fill(null),
      slotPlateWidth: new Float32Array(MAX_TAGS).fill(1),
      slotUsed: new Array<boolean>(MAX_TAGS).fill(false),
      raycaster: new Raycaster(),
      hidden: new Set<string>(),
      emotingIds: new Set<string>(),
    }
  }, [])

  useEffect(() => {
    /*
     * React StrictMode runs this effect twice in development with a cleanup in
     * between, but `core` comes from useMemo and is NOT rebuilt for the second
     * pass — so the second pass inherits handles the first pass's cleanup
     * disposed. three.js re-uploads a disposed geometry or material
     * transparently the next time it is drawn; a texture has to be told. Doing
     * it here, rather than suppressing the dispose, leaves the PRODUCTION
     * unmount path disposing exactly once, which is the case that matters.
     */
    core.glyphTexture.needsUpdate = true
    core.tagTexture.needsUpdate = true
    return () => {
      core.plumes.dispose()
      core.rings.dispose()
      core.lanterns.dispose()
      core.tags.dispose()
      core.glyphTexture.dispose()
      core.tagTexture.dispose()
    }
  }, [core])

  /* Scratch, reused forever. None of this allocates after mount. */
  const scratch = useRef({
    views: [] as RemotePlayerView[],
    emotes: [] as ActiveEmoteView[],
    candidates: [] as TagCandidate[],
    planned: [] as PlannedTag[],
    lanternViews: [] as LanternView[],
    lateIds: [] as string[],
    intents: [] as EmoteId[],
    testIds: [] as string[],
    plannedIds: [] as string[],
    quad: emptyQuad(),
    ring: { radius: 0, alpha: 0 } as GroundRing,
    reading: emptyUnisonReading(),
    derived: { moment: 0, crowdJoin: 0 },
    ndc: { x: 0, y: 0, z: 0 },
    rayTarget: new Vector3(),
    rayDirection: new Vector3(),
    projected: new Vector3(),
    lastPruneAt: 0,
  })

  /* Inbound emotes. Subscribed outside the render loop; the registry's own
   * per-sender budget is what protects it from a flood. */
  useEffect(() => {
    if (subscribeEmotes === undefined) return
    const { registry, meter } = core
    return subscribeEmotes((batch) => {
      const now = Date.now()
      for (const row of batch.rows) {
        const emote = emoteFromCode(row[1])
        if (emote === null) continue
        if (row[0] === selfId) continue
        if (blockedIds !== undefined && blockedIds.has(row[0])) continue
        if (!registry.trigger(row[0], emote, now)) continue
        meter.record(hashId(row[0]), now)
      }
      meter.recordRoomTick(batch.roomCount, now)
    })
  }, [core, subscribeEmotes, selfId, blockedIds])

  /* Leaving the world clears everything, so nothing from the last session is on
   * screen when the player comes back. */
  useEffect(() => {
    if (active) return
    core.registry.clear()
    core.meter.clear()
    core.flock.clear()
    core.occlusion.clear()
    core.countIn.clear()
    core.cheers.clear()
    socialBus.reset()
  }, [active, core])

  useFrame((state, delta) => {
    const {
      registry,
      meter,
      planner,
      occlusion,
      flock,
      countIn,
      bucket,
      plumes,
      rings,
      lanterns,
      tags,
    } = core
    const s = scratch.current
    const camera = state.camera
    // Date.now(), not clock.elapsedTime: inbound emotes are stamped on arrival
    // with the wall clock, and a registry fed two different time bases expires
    // half its entries immediately.
    const now = Date.now()

    // Resolved fresh every frame, preferring whichever source is live. The
    // midnight agent's timeline wins when present; otherwise the phases are
    // derived here from the clock, so the module works before that lands.
    // The derived default follows the midnight SEQUENCE's clock (rehearsals and
    // hourly replays included) so the count lands with the effigy and the sky.
    const phases =
      getTimeline?.() ??
      timeline ??
      readSharedTimeline(getSecondsToMidnight?.() ?? secondsToMidnight)

    // A finished moment resets for the next one (an hourly replay, a looping
    // rehearsal), or the lanterns would only ever go up once per page load.
    if (phases.phase === 'off' && countIn.fired) countIn.clear()

    if (!active) {
      plumes.commit(0)
      rings.commit(0)
      tags.commit(0)
      lanterns.commit(0)
      return
    }

    const self = getSelf()
    const ground = groundHeight ?? zeroGround

    // ---- 1. The local player's own emotes.
    const intentCount = socialBus.drainEmotes(s.intents)
    for (let i = 0; i < intentCount; i++) {
      const emote = s.intents[i]
      if (!bucket.take(now)) continue
      // Play locally FIRST and unconditionally. A player who presses wave must
      // see themselves wave whether or not there is a server, whether or not the
      // packet lands, and without waiting a round trip for permission.
      setLocalEmote(emote, now)
      const id = selfId
      if (id !== null) {
        registry.trigger(id, emote, now, true)
        meter.record(hashId(id), now)
        if (joinWindowOpen(phases)) countIn.join(id, true)
      } else {
        // Offline: still count yourself, so the midnight prompt responds.
        if (joinWindowOpen(phases)) countIn.join('self', true)
        meter.record(hashId('self'), now)
      }
      sendEmote?.(emote)
    }

    // ---- 2. Everyone else.
    const viewCount = sample(s.views)

    // Remote emotes arrive as the avatar's pose (STATE.CHEER and friends). With
    // no emote relay wired, the start of that pose IS the emote: draw its plume
    // and count it, so a remote player's cheer at midnight is seen and heard in
    // the roar exactly like your own.
    if (subscribeEmotes === undefined) {
      for (let i = 0; i < viewCount; i++) {
        const view = s.views[i]
        const started = core.cheers.observe(view.id, view.state, now)
        if (started === null) continue
        if (blockedIds !== undefined && blockedIds.has(view.id)) continue
        if (registry.trigger(view.id, started, now)) meter.record(hashId(view.id), now)
      }
    }

    // ---- 3. The crowd reading. One number, computed once, read by everything.
    meter.read(now, delta, s.reading)
    const roar = s.reading.roar
    const moment = momentIntensity(phases)
    // The ambient crowd's share. Published rather than applied: the 880 are
    // another agent's, and two modules animating the same bodies is worse than
    // one module publishing a number.
    const crowdJoin = crowdJoinIntensity(roar, phase)

    // ---- 4. Emote visuals.
    const emoteCount = registry.sample(now, s.emotes)
    core.emotingIds.clear()
    for (let i = 0; i < emoteCount; i++) core.emotingIds.add(s.emotes[i].id)

    /*
     * Anyone emoting inside the join window is IN the count.
     *
     * Enrolled here rather than in the inbound-emote subscription, for two
     * reasons. The subscription does not know what phase it is — it would have
     * to close over the timeline, which changes every frame, and so would be
     * torn down and rebuilt sixty times a second. And doing it from the
     * registry means the rule is the same for everyone: the local player, a
     * remote player, and a player whose emote arrived late all enrol by the
     * same evidence, which is that they are visibly cheering right now.
     */
    if (joinWindowOpen(phases)) {
      for (let i = 0; i < emoteCount; i++) countIn.join(s.emotes[i].id)
    }

    let plumeIndex = 0
    let ringIndex = 0
    for (let i = 0; i < emoteCount; i++) {
      const emote = s.emotes[i]
      if (blockedIds !== undefined && blockedIds.has(emote.id)) continue

      // Where the emoter is. The local player is not in `views`, so they are
      // resolved from the pose feed instead.
      let px = 0
      let pz = 0
      let height = 1.7
      if (emote.id === selfId) {
        px = self.x
        pz = self.z
      } else {
        const view = findView(s.views, viewCount, emote.id)
        if (view === null) continue
        px = view.x
        pz = view.z
        height = view.appearance[2] * CM
      }
      const py = ground(px, pz)

      const dx = px - camera.position.x
      const dy = py - camera.position.y
      const dz = pz - camera.position.z
      const distance = Math.sqrt(dx * dx + dy * dy + dz * dz)
      const visibility = distanceVisibility(emote.emote, distance)
      if (visibility <= 0) continue
      const grow = angularScale(distance)

      const color = EMOTE_COLOR[emote.emote]
      const headY = py + height * BURST_HEAD_FACTOR

      if (evaluateBeacon(emote.emote, emote.age, roar, s.quad) && plumeIndex < plumes.capacity) {
        writeQuad(
          plumes,
          plumeIndex++,
          px + s.quad.x,
          headY + s.quad.y,
          pz + s.quad.z,
          s.quad.width * grow,
          // The beacon's HEIGHT is deliberately not grown with distance: a
          // column that gets taller as it recedes looks like a searchlight.
          // Only its width is held to a minimum apparent size.
          s.quad.height,
          color[0],
          color[1],
          color[2],
          s.quad.alpha * visibility,
          s.quad.cell,
        )
      }

      const particles = particleCountFor(emote.emote, roar)
      for (let p = 0; p < particles && plumeIndex < plumes.capacity; p++) {
        // Stride through the particle indices so a reduced count still spans the
        // whole launch window; taking the first N would make a low-roar plume a
        // short burst rather than a thin one.
        const index = Math.floor((p * PARTICLES_PER_EMOTE) / particles)
        if (!evaluateParticle(emote.emote, emote.age, emote.seed, index, roar, s.quad)) continue
        writeQuad(
          plumes,
          plumeIndex++,
          px + s.quad.x,
          headY + s.quad.y,
          pz + s.quad.z,
          s.quad.width * grow,
          s.quad.height * grow,
          color[0],
          color[1],
          color[2],
          s.quad.alpha * visibility,
          s.quad.cell,
        )
      }

      if (evaluateRing(emote.emote, emote.age, roar, s.ring) && ringIndex < rings.capacity) {
        writeRing(
          rings,
          ringIndex++,
          px,
          // A hair above the ground, or z-fighting turns the ring into a
          // flickering stencil of the paving.
          py + 0.035,
          pz,
          s.ring.radius,
          color[0],
          color[1],
          color[2],
          s.ring.alpha * visibility,
        )
      }
    }
    plumes.commit(plumeIndex)
    rings.commit(ringIndex)

    // ---- 5. The midnight release.
    if (countIn.fire(now, phases)) {
      // Every joined player's lantern leaves on the SAME frame. Position comes
      // from wherever they are standing at that instant, which is why the
      // picture is of a crowd rather than of a grid.
      countIn.forEach((id) => {
        if (id === selfId || id === 'self') {
          flock.release(id, self.x, self.z, ground(self.x, self.z), now)
          return
        }
        const view = findView(s.views, viewCount, id)
        if (view === null) return
        flock.release(id, view.x, view.z, ground(view.x, view.z), now)
      })
    }
    // Anyone who joined a frame or two after the strike (the cheer everybody
    // does at zero lands just after it) still sends their lantern up.
    if (countIn.fired) {
      const lateCount = countIn.takeLate(s.lateIds)
      for (let i = 0; i < lateCount; i++) {
        const id = s.lateIds[i]
        if (id === selfId || id === 'self') {
          flock.release(id, self.x, self.z, ground(self.x, self.z), now)
          continue
        }
        const view = findView(s.views, viewCount, id)
        if (view !== null) flock.release(id, view.x, view.z, ground(view.x, view.z), now)
      }
    }

    const lanternCount = flock.sample(now, s.lanternViews)
    for (let i = 0; i < lanternCount; i++) {
      const lantern = s.lanternViews[i]
      // Warm paper, shifting very slightly per lantern — nobody buys forty
      // identical ones.
      const warm = 0.82 + lantern.tint * 0.18
      writeQuad(
        lanterns,
        i,
        lantern.x,
        lantern.y,
        lantern.z,
        lantern.scale,
        lantern.scale * 1.35,
        1,
        warm,
        0.52 + lantern.tint * 0.2,
        lantern.alpha,
        CELL_LANTERN,
      )
    }
    lanterns.commit(lanternCount)

    // ---- 6. Name tags.
    let tagCount = 0
    if (showNameTags && !socialBus.photo.active) {
      occlusion.collectHidden(now, core.hidden)

      let candidateCount = 0
      for (let i = 0; i < viewCount; i++) {
        const view = s.views[i]
        const name = displayName(view.name)
        if (name.length === 0) continue
        const height = view.appearance[2] * CM
        const candidate = s.candidates[candidateCount] ?? {
          id: '',
          name: '',
          x: 0,
          y: 0,
          z: 0,
          priority: 0,
        }
        if (s.candidates[candidateCount] === undefined) s.candidates.push(candidate)
        candidate.id = view.id
        candidate.name = name
        candidate.x = view.x
        candidate.y = ground(view.x, view.z) + height * TAG_HEAD_FACTOR + 0.3
        candidate.z = view.z
        candidate.priority =
          speakingIds !== undefined && speakingIds.has(view.id)
            ? 2
            : core.emotingIds.has(view.id)
              ? 1
              : 0
        candidateCount++
      }

      tagCount = planner.plan(
        {
          candidates: s.candidates,
          count: candidateCount,
          cameraX: camera.position.x,
          cameraY: camera.position.y,
          cameraZ: camera.position.z,
          project: (x, y, z, out) => {
            s.projected.set(x, y, z).project(camera)
            out.x = s.projected.x
            out.y = s.projected.y
            out.z = s.projected.z
            // z outside 0..1 after projection is behind the near plane or past
            // the far plane; either way there is nothing to label.
            return s.projected.z > -1 && s.projected.z < 1
          },
          viewportWidth: size.width,
          viewportHeight: size.height,
          hidden: core.hidden,
          blocked: blockedIds,
        },
        s.planned,
      )

      // Slot assignment. Keeping a player in the same atlas cell between frames
      // is what makes repainting rare: a cell is redrawn only when the name or
      // the accent in it changes, which for a stable crowd is never.
      for (let i = 0; i < MAX_TAGS; i++) core.slotUsed[i] = false
      for (let i = 0; i < tagCount; i++) {
        const tag = s.planned[i]
        const existing = core.slotOf.get(tag.id)
        if (existing !== undefined && existing < MAX_TAGS) core.slotUsed[existing] = true
      }

      // The vertical field of view, converted to world units per pixel at a
      // given distance. This is the exact inverse of the planner's NDC box
      // maths, so the overlap test and the drawn quad agree to the pixel.
      const fov = 'fov' in camera && typeof camera.fov === 'number' ? camera.fov : 50
      const tanHalfFov = Math.tan((fov * Math.PI) / 360)
      const viewportHeight = size.height > 0 ? size.height : 1

      for (let i = 0; i < tagCount; i++) {
        const tag = s.planned[i]
        let slot = core.slotOf.get(tag.id)
        if (slot === undefined || slot >= MAX_TAGS) {
          slot = -1
          for (let candidate = 0; candidate < MAX_TAGS; candidate++) {
            if (!core.slotUsed[candidate]) {
              slot = candidate
              break
            }
          }
          if (slot === -1) continue
          core.slotUsed[slot] = true
          // Whoever held this cell no longer does.
          for (const [id, held] of core.slotOf) {
            if (held === slot && id !== tag.id) core.slotOf.delete(id)
          }
          core.slotOf.set(tag.id, slot)
        }

        const accent =
          tag.priority >= 2 ? SPEAKING_ACCENT : tag.priority === 1 ? EMOTING_ACCENT : null
        if (core.tagContext !== null && (core.slotNames[slot] !== tag.name || core.slotAccents[slot] !== accent)) {
          core.slotPlateWidth[slot] = paintTagCell(core.tagContext, slot, tag.name, accent)
          core.slotNames[slot] = tag.name
          core.slotAccents[slot] = accent
          core.tagTexture.needsUpdate = true
        }

        const unitPerPixel = (2 * tag.distance * tanHalfFov) / viewportHeight
        writeQuad(
          tags,
          i,
          tag.x,
          tag.y,
          tag.z,
          TAG_PIXEL_WIDTH * tag.scale * unitPerPixel,
          TAG_PIXEL_HEIGHT * tag.scale * unitPerPixel,
          1,
          1,
          1,
          tag.opacity,
          slot,
        )
        s.plannedIds[i] = tag.id
      }
      tags.commit(tagCount)

      // Occlusion, time-sliced. At most RAYS_PER_FRAME casts, round-robin over
      // the tags actually drawn — a tag that lost its slot to distance or
      // overlap is not worth a ray.
      if (occluders !== undefined && occluders.length > 0 && tagCount > 0) {
        const tests = occlusion.next(s.plannedIds, tagCount, s.testIds)
        for (let t = 0; t < tests; t++) {
          const id = s.testIds[t]
          const tag = findPlanned(s.planned, tagCount, id)
          if (tag === null) continue
          s.rayTarget.set(tag.x, tag.y, tag.z)
          s.rayDirection.copy(s.rayTarget).sub(camera.position)
          const length = s.rayDirection.length()
          if (length < 0.5) continue
          s.rayDirection.multiplyScalar(1 / length)
          core.raycaster.set(camera.position, s.rayDirection)
          core.raycaster.near = 0.2
          // Stop short of the tag itself, or the avatar's own head occludes its
          // own name.
          core.raycaster.far = Math.max(0.3, length - 0.75)
          const hits = core.raycaster.intersectObjects(occluders, true)
          occlusion.report(id, hits.length > 0, now)
        }
      }
    } else {
      tags.commit(0)
    }

    // ---- 7. Slow housekeeping. Once a second, not per frame: these walk maps
    // whose only job is to not leak, and leaking slowly is fine.
    if (now - s.lastPruneAt > 1000) {
      s.lastPruneAt = now
      occlusion.prune(now)
      registry.pruneBuckets(now)
      core.cheers.prune(now)
    }

    // ---- 8. Publish. The UI polls this; nothing is pushed at React.
    const readout = socialBus.readout
    readout.unison = s.reading
    readout.phase = phases.phase
    readout.count = phases.count
    readout.joined = countIn.count
    readout.selfJoined = countIn.selfIsIn
    readout.emoteCooldown = bucket.cooldownSeconds(now)
    readout.tagsDrawn = tagCount
    readout.burstsDrawn = emoteCount
    readout.lanterns = lanternCount
    readout.emotesRefused = bucket.refusedCount
    readout.emotesDropped = registry.droppedCount
    readout.moment = moment
    readout.crowdJoin = crowdJoin

    s.derived.moment = moment
    s.derived.crowdJoin = crowdJoin
    onUnison?.(s.reading, phases, s.derived)
  })

  return (
    <group>
      <primitive object={core.plumes.mesh} />
      <primitive object={core.rings.mesh} />
      <primitive object={core.lanterns.mesh} />
      <primitive object={core.tags.mesh} />
    </group>
  )
}

function zeroGround(): number {
  return 0
}

/**
 * Finds a sampled view by id.
 *
 * A linear scan, not a Map. The room holds at most 50 people and this runs a
 * few dozen times a frame, so the scan is a handful of cache-friendly
 * comparisons — while a Map would have to be rebuilt every frame, because
 * `sample()` reuses and overwrites its view objects in place.
 */
function findView(
  views: readonly RemotePlayerView[],
  count: number,
  id: string,
): RemotePlayerView | null {
  for (let i = 0; i < count; i++) {
    if (views[i].id === id) return views[i]
  }
  return null
}

function findPlanned(planned: readonly PlannedTag[], count: number, id: string): PlannedTag | null {
  for (let i = 0; i < count; i++) {
    if (planned[i].id === id) return planned[i]
  }
  return null
}
