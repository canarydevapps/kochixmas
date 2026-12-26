import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  CatmullRomCurve3,
  Color,
  TubeGeometry,
  Vector3,
  type MeshBasicMaterial,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { createRng } from '../layout'
import {
  STAGE_DECK_HEIGHT,
  STAGE_DEPTH,
  STAGE_WIDTH,
} from './audienceZones'
import { STAGE_SITE, STAGE_SITE_YAW } from './site'
import { advanceBeatClock, alignBeatClock } from './beatClock'
import { STAGE_BAND_BPM, stageBandBeatsAt } from '../../audio/stageBandScore'
import { serverNow } from '../../net/serverClock'
import { createLedWall } from './ledWall'
import {
  GREETING_ENGLISH,
  GREETING_MALAYALAM,
  IDLE_T,
  liveSequenceSeconds,
  midnightStateAt,
} from '../pappanji/midnightSequence'
import { mergePanels, mergeStruts, trussStruts, type Panel, type Strut } from './meshKit'
import Performers from './Performers'
import { createStageLightRig } from './stageLights'
import type { LightingPreset, PerformerRole } from './programme'

/**
 * The main stage, on Party Side west of the DJ, facing the Pappanji — placed
 * by `STAGE_SITE` / `STAGE_SITE_YAW` in `site.ts`, the one place to move it.
 *
 * Sized like a real touring stage rather than a plinth: a 12 m × 6 m deck at
 * 1.4 m, four lattice towers carrying a roof at 10.4 m, a 7 × 4 m LED wall
 * upstage, flown line arrays either side with ground-stacked subs, a run of
 * crowd barrier 2.5 m off the downstage edge, a front-of-house tower 40 m out
 * on the centre line, and the cable, cases and stairs that make a stage look
 * worked rather than modelled.
 *
 * TALLEST POINT: 10.4 m at the roof apex, 67 m from the rain tree's trunk and
 * well outside its 34.6 m crown — no canopy interaction at all. Deck size and
 * height come from `audienceZones.ts`; the position does not (see site.ts).
 *
 * Local frame: origin at the deck centre on the ground, +Z downstage toward
 * the crowd, +Y up. The group is placed and rotated into world space once.
 */

const DECK = STAGE_DECK_HEIGHT
const HALF_WIDTH = STAGE_WIDTH / 2
const HALF_DEPTH = STAGE_DEPTH / 2

/** Roof height at the trusses. Real roofs on a 12 m stage run 9–11 m. */
const ROOF_Y = 10.4
/** Tower feet sit just outside the deck so the deck can be walked to its edge. */
const TOWER_X = HALF_WIDTH + 0.65
const TOWER_BACK_Z = -HALF_DEPTH - 0.4
const TOWER_FRONT_Z = HALF_DEPTH + 0.4

/** Drum riser. Set far enough downstage to leave the drummer clear of the wall. */
const RISER_HEIGHT = 0.4
const RISER_Z = -1.95
const RISER_DEPTH = 2

const LED_WIDTH = 7
const LED_HEIGHT = 4
const LED_Z = -HALF_DEPTH + 0.2
const LED_CENTRE_Y = DECK + RISER_HEIGHT + LED_HEIGHT / 2 + 0.55

/** Barrier stands 2.5 m off the downstage edge — the standard safety gap. */
const BARRIER_Z = HALF_DEPTH + 2.5
const BARRIER_HALF_SPAN = 13

/** Front-of-house mix position, matching the keep-out in `audienceZones.ts`. */
const FOH_Z = HALF_DEPTH + 40

function buildStructure() {
  const struts: Strut[] = []

  // --- four lattice towers -------------------------------------------------
  for (const x of [-TOWER_X, TOWER_X]) {
    for (const z of [TOWER_BACK_Z, TOWER_FRONT_Z]) {
      struts.push(...trussStruts([x, 0.1, z], [x, ROOF_Y, z], 0.42, 1.2, 0.034))
      // Ballast feet.
      struts.push({ from: [x - 0.6, 0.1, z], to: [x + 0.6, 0.1, z], radius: 0.05 })
      struts.push({ from: [x, 0.1, z - 0.6], to: [x, 0.1, z + 0.6], radius: 0.05 })
    }
  }

  // --- roof grid: two side beams and three cross trusses -------------------
  for (const x of [-TOWER_X, TOWER_X]) {
    struts.push(
      ...trussStruts([x, ROOF_Y, TOWER_BACK_Z], [x, ROOF_Y, TOWER_FRONT_Z], 0.42, 1.2, 0.03),
    )
  }
  for (const z of [TOWER_BACK_Z, 0, TOWER_FRONT_Z]) {
    struts.push(
      ...trussStruts([-TOWER_X, ROOF_Y, z], [TOWER_X, ROOF_Y, z], 0.42, 1.25, 0.03),
    )
  }

  // --- the two lighting trusses the fixtures hang from ---------------------
  struts.push(
    ...trussStruts([-5.8, 7.4, -2.5], [5.8, 7.4, -2.5], 0.32, 1.1, 0.026),
    ...trussStruts([-5.0, 7.8, 2.1], [5.0, 7.8, 2.1], 0.32, 1.1, 0.026),
  )
  // Hanging motors / steels from the roof grid down to the lighting trusses.
  for (const x of [-5.4, 0, 5.4]) {
    struts.push({ from: [x, ROOF_Y - 0.2, -2.5], to: [x, 7.4, -2.5], radius: 0.012 })
  }
  for (const x of [-4.6, 0, 4.6]) {
    struts.push({ from: [x, ROOF_Y - 0.2, 2.1], to: [x, 7.8, 2.1], radius: 0.012 })
  }

  // --- LED wall support ----------------------------------------------------
  struts.push(
    ...trussStruts(
      [-LED_WIDTH / 2 - 0.3, LED_CENTRE_Y + LED_HEIGHT / 2 + 0.3, LED_Z - 0.35],
      [LED_WIDTH / 2 + 0.3, LED_CENTRE_Y + LED_HEIGHT / 2 + 0.3, LED_Z - 0.35],
      0.3,
      1.1,
      0.024,
    ),
  )

  // --- PA hang steels ------------------------------------------------------
  for (const x of [-TOWER_X, TOWER_X]) {
    struts.push({ from: [x, ROOF_Y - 0.4, 0.4], to: [x, 7.6, 0.6], radius: 0.014 })
  }

  return mergeStruts(struts, 5)
}

/**
 * Everything dark and boxy: the PA cabinets, the subs, road cases, the stairs
 * and the monitor wedges. One merged geometry, one mesh, because a phone does
 * not care how many boxes there are but does care how many meshes.
 */
function buildBoxes(rng: () => number) {
  const panels: Panel[] = []

  // Flown line array: eight cabinets a side, splayed progressively downward.
  for (const side of [-1, 1]) {
    let y = 7.4
    let pitch = 0.03
    for (let i = 0; i < 8; i++) {
      panels.push({
        at: [side * TOWER_X, y, 0.55 + i * 0.03],
        size: [1.05, 0.33, 0.52],
        pitch,
      })
      y -= 0.37
      // Each box tips a little further than the last, which is what gives a
      // line array its curved look.
      pitch += 0.035 + i * 0.012
    }
    // Ground-stacked subs just outside the deck — matches the PA keep-outs.
    for (let i = 0; i < 3; i++) {
      panels.push({
        at: [side * (HALF_WIDTH + 1.5), 0.42 + i * 0.78, 0.9],
        size: [1.3, 0.74, 1.15],
      })
    }
  }

  // Monitor wedges along the downstage edge, angled back at the band.
  for (const x of [-4.2, -1.4, 1.4, 4.2]) {
    panels.push({ at: [x, DECK + 0.17, HALF_DEPTH - 0.45], size: [0.62, 0.3, 0.44], pitch: -0.5 })
  }
  // Drum fill and side fill.
  panels.push({ at: [1.3, DECK + RISER_HEIGHT + 0.25, -1.4], size: [0.5, 0.42, 0.4], pitch: -0.4 })

  // Stairs up stage-left.
  for (let i = 0; i < 4; i++) {
    panels.push({
      at: [-HALF_WIDTH - 0.55, 0.175 + i * 0.35, HALF_DEPTH - 1.1 - i * 0.32],
      size: [1.2, 0.35, 0.34],
    })
  }

  // Road cases and an amp rack stacked in the wings and behind the wall.
  const caseSpots: [number, number, number][] = [
    [-HALF_WIDTH - 1.9, 0, 1.6],
    [-HALF_WIDTH - 1.9, 0, 0.2],
    [HALF_WIDTH + 2.4, 0, -1.2],
    [-1.6, 0, TOWER_BACK_Z - 1.5],
    [1.1, 0, TOWER_BACK_Z - 1.9],
    [2.9, 0, TOWER_BACK_Z - 1.4],
  ]
  for (const [x, , z] of caseSpots) {
    const height = 0.55 + rng() * 0.4
    panels.push({
      at: [x, height / 2, z],
      size: [1.15, height, 0.72],
      yaw: (rng() - 0.5) * 0.5,
    })
    if (rng() > 0.45) {
      const stacked = 0.34 + rng() * 0.2
      panels.push({
        at: [x + (rng() - 0.5) * 0.2, height + stacked / 2, z + (rng() - 0.5) * 0.2],
        size: [1.0, stacked, 0.66],
        yaw: (rng() - 0.5) * 0.7,
      })
    }
  }

  // Front-of-house: a low riser with the mix desk on top of it.
  panels.push({ at: [0, 0.2, FOH_Z], size: [3.2, 0.4, 2.6] })
  panels.push({ at: [0, 0.75, FOH_Z - 0.2], size: [1.7, 0.7, 0.75] })
  panels.push({ at: [0, 1.14, FOH_Z - 0.26], size: [2.1, 0.08, 0.85], pitch: -0.14 })

  return mergePanels(panels)
}

/** One crowd-barrier section: top rail, two uprights, a foot plate and infill. */
function buildBarrier(sections: number) {
  const struts: Strut[] = []
  const width = (BARRIER_HALF_SPAN * 2) / sections
  for (let i = 0; i < sections; i++) {
    const x = -BARRIER_HALF_SPAN + width * (i + 0.5)
    const left = x - width / 2 + 0.03
    const right = x + width / 2 - 0.03
    // Top rail and mid rail.
    struts.push({ from: [left, 1.12, BARRIER_Z], to: [right, 1.12, BARRIER_Z], radius: 0.028 })
    struts.push({ from: [left, 0.62, BARRIER_Z], to: [right, 0.62, BARRIER_Z], radius: 0.02 })
    // Uprights.
    for (const px of [left, right]) {
      struts.push({ from: [px, 0.05, BARRIER_Z], to: [px, 1.12, BARRIER_Z], radius: 0.026 })
      // The kicked-back foot the crowd stands on.
      struts.push({ from: [px, 0.05, BARRIER_Z], to: [px, 0.05, BARRIER_Z + 0.6], radius: 0.022 })
    }
    // Vertical infill, sparse enough to stay cheap.
    for (let v = 1; v < 4; v++) {
      const px = left + ((right - left) * v) / 4
      struts.push({ from: [px, 0.62, BARRIER_Z], to: [px, 1.12, BARRIER_Z], radius: 0.013 })
    }
  }
  return mergeStruts(struts, 5)
}

/** Cable runs: stage to FOH, and loops dressed along the downstage edge. */
function buildCables(rng: () => number) {
  const tubes: TubeGeometry[] = []
  const runs: Vector3[][] = [
    // The snake out to front of house, taped down across the ground.
    [
      new Vector3(-HALF_WIDTH + 0.5, DECK + 0.05, HALF_DEPTH - 0.3),
      new Vector3(-HALF_WIDTH - 0.9, 0.04, HALF_DEPTH + 1.2),
      new Vector3(-7.5, 0.03, 12),
      new Vector3(-4.5, 0.03, 26),
      new Vector3(-0.6, 0.03, FOH_Z - 1.2),
    ],
    // Power from the generator behind the wall.
    [
      new Vector3(2.4, 0.04, TOWER_BACK_Z - 2.2),
      new Vector3(1.2, 0.05, TOWER_BACK_Z - 0.6),
      new Vector3(0.4, DECK + 0.04, -HALF_DEPTH + 0.6),
      new Vector3(-2.2, DECK + 0.04, -1.2),
    ],
  ]
  for (let i = 0; i < 4; i++) {
    // Dressed loops on the deck, the way spare multicore actually sits.
    const cx = -5 + rng() * 10
    const cz = -1 + rng() * 3
    const r = 0.22 + rng() * 0.18
    const loop: Vector3[] = []
    for (let a = 0; a <= 8; a++) {
      const angle = (a / 8) * Math.PI * 2
      loop.push(
        new Vector3(
          cx + Math.cos(angle) * r,
          DECK + 0.035 + Math.sin(angle * 3) * 0.01,
          cz + Math.sin(angle) * r * 0.75,
        ),
      )
    }
    runs.push(loop)
  }
  for (const run of runs) {
    const curve = new CatmullRomCurve3(run)
    tubes.push(new TubeGeometry(curve, Math.max(12, run.length * 5), 0.018, 4, false))
  }
  const merged = mergeGeometries(tubes, false)
  for (const tube of tubes) tube.dispose()
  return merged
}

export type StageProps = {
  /** 0 = day, 1 = night. */
  night: number
  /** Who is on the deck right now, from `programme.ts`. */
  cast: readonly PerformerRole[]
  /** Lighting preset for the rig and the wall. */
  preset: LightingPreset
  /** Tempo for the shared beat clock. */
  bpm: number
  /** 0..1 programme energy. */
  energy: number
  /** What the LED wall shows. Newlines split lines; '' clears it. */
  message: string
  seed?: number
}

export default function Stage({
  night,
  cast,
  preset,
  bpm,
  energy,
  message,
  seed = 20261231,
}: StageProps) {
  // The programme's `bpm` is the act's nominal tempo; what is audible is the
  // band stage's live band, so that is what everything moves to.
  void bpm
  const bandBpm = STAGE_BAND_BPM
  const structure = useMemo(() => buildStructure(), [])
  const boxes = useMemo(() => buildBoxes(createRng(seed)), [seed])
  const barrier = useMemo(() => buildBarrier(12), [])
  const cables = useMemo(() => buildCables(createRng(seed + 7)), [seed])

  const ledWall = useMemo(() => createLedWall({ width: LED_WIDTH, height: LED_HEIGHT }), [])
  const lightRig = useMemo(() => createStageLightRig(), [])

  const edgeStrip = useRef<MeshBasicMaterial>(null)
  const stripColor = useMemo(() => new Color(), [])

  useEffect(() => {
    return () => {
      structure.dispose()
      boxes.dispose()
      barrier.dispose()
      cables.dispose()
      ledWall.dispose()
      lightRig.dispose()
    }
  }, [structure, boxes, barrier, cables, ledWall, lightRig])

  useEffect(() => {
    ledWall.setMessage(message)
  }, [ledWall, message])

  useFrame((state) => {
    /*
     * The band plays to the music you HEAR (2026-12-25). The band stage has
     * its own live band now (audio/stageBand.ts) at a fixed tempo on the world
     * clock, so the rig, the wall and the performers follow that tempo and
     * phase rather than the programme's nominal bpm, which nothing plays.
     */
    alignBeatClock(stageBandBeatsAt(serverNow()))
    const beat = advanceBeatClock(state.clock.elapsedTime, bandBpm, energy)
    const lights = lightRig.update({ beat, night, preset })
    ledWall.update({ beat, night, preset, strobe: lights.strobe })

    /*
     * The wall carries the count.
     *
     * The midnight sequence turns the whole crowd to face the stage at T-60,
     * and for that to mean anything there has to be something on the stage to
     * face. `countdownSeconds` exists for exactly this -- it is the figure the
     * sequence describes as getting rendered twelve metres tall -- but nothing
     * was rendering it, so the crowd was turning to look at a band's programme
     * slide. The wall shows the bare numeral, which `drawMessage` fits to the
     * panel width: as the count drops from two digits to one the glyph roughly
     * doubles in height on its own, so the last ten seconds escalate without
     * any special case. Then it holds the bilingual greeting while the sky is
     * going up, and falls back to the programme message after that.
     *
     * Read from the sequence rather than from a prop because the programme
     * message arrives on an hour-based clock from Scene, which knows nothing
     * about a rehearsal; this reads the same `liveSequenceSeconds()` the rest
     * of the moment runs on, so `?seq=` rehearses the wall too. `setMessage`
     * early-returns on an unchanged string, so this costs a canvas redraw once
     * a second during the count and nothing at all the rest of the evening.
     */
    const t = liveSequenceSeconds()
    if (t > IDLE_T / 2) {
      const moment = midnightStateAt(t)
      if (moment.countdownActive) {
        ledWall.setMessage(String(moment.countdownSeconds))
      } else if (moment.greetingVisible) {
        ledWall.setMessage(`${GREETING_MALAYALAM}\n${GREETING_ENGLISH}`)
      } else {
        ledWall.setMessage(message)
      }
    }

    // The LED strip along the deck edge is the cheapest way to tie the
    // structure into the music: it is one emissive quad reading the same beat.
    const strip = edgeStrip.current
    if (strip) {
      const level = (0.25 + 0.75 * Math.pow(beat.pulse, 0.6)) * Math.max(night, 0.2)
      stripColor.copy(lights.wash).multiplyScalar(0.4 + level * 1.6)
      strip.color.copy(stripColor)
    }
  })

  return (
    /*
      Rooted at the SITE, not at the surveyed Parade Ground position.
      `STAGE_POSITION` in audienceZones.ts is a real fact about the real ground
      1.67 km away; mounting the deck there put it past the fog, where the
      countdown nobody could see appeared on an LED wall nobody could see.
      See site.ts for the whole story and for the one line to change if the
      Scene ever mounts this outside its Veli-frame group.
    */
    <group position={[STAGE_SITE[0], 0, STAGE_SITE[1]]} rotation={[0, STAGE_SITE_YAW, 0]}>
      {/* Deck: plywood top over a black skirt, as every hired stage is. */}
      <mesh position={[0, DECK - 0.045, 0]} receiveShadow castShadow>
        <boxGeometry args={[STAGE_WIDTH, 0.09, STAGE_DEPTH]} />
        <meshStandardMaterial color="#3b3a37" roughness={0.9} />
      </mesh>
      <mesh position={[0, (DECK - 0.09) / 2, 0]}>
        <boxGeometry args={[STAGE_WIDTH - 0.08, DECK - 0.09, STAGE_DEPTH - 0.08]} />
        <meshStandardMaterial color="#121214" roughness={1} />
      </mesh>

      {/* Drum riser. */}
      <mesh position={[0, DECK + RISER_HEIGHT / 2, RISER_Z]} receiveShadow>
        <boxGeometry args={[3.2, RISER_HEIGHT, RISER_DEPTH]} />
        <meshStandardMaterial color="#17171a" roughness={0.95} />
      </mesh>

      {/* Towers, roof grid, lighting truss and hang steels — one mesh. */}
      <mesh geometry={structure} castShadow>
        <meshStandardMaterial color="#9aa0a8" roughness={0.45} metalness={0.65} />
      </mesh>

      {/* Roof membrane, with a valance across the front. */}
      <mesh position={[0, ROOF_Y + 0.5, 0]} castShadow>
        <boxGeometry args={[TOWER_X * 2 + 0.8, 0.12, STAGE_DEPTH + 1.6]} />
        <meshStandardMaterial color="#1a1b1f" roughness={0.95} />
      </mesh>
      <mesh position={[0, ROOF_Y - 0.1, TOWER_FRONT_Z + 0.12]}>
        <boxGeometry args={[TOWER_X * 2 + 0.8, 1.1, 0.06]} />
        <meshStandardMaterial color="#141418" roughness={1} />
      </mesh>

      {/* LED wall and its bezel. */}
      <group position={[0, LED_CENTRE_Y, LED_Z]}>
        <primitive object={ledWall.mesh} />
        <mesh position={[0, 0, -0.08]}>
          <boxGeometry args={[LED_WIDTH + 0.16, LED_HEIGHT + 0.16, 0.14]} />
          <meshStandardMaterial color="#0b0b0e" roughness={1} />
        </mesh>
      </group>

      {/* PA, subs, wedges, cases, stairs and the FOH desk — one mesh. */}
      <mesh geometry={boxes} castShadow>
        <meshStandardMaterial color="#17181c" roughness={0.78} />
      </mesh>

      {/* Crowd barrier. */}
      <mesh geometry={barrier} castShadow>
        <meshStandardMaterial color="#8b9097" roughness={0.5} metalness={0.55} />
      </mesh>

      {/* Cable runs and dressed loops. */}
      <mesh geometry={cables}>
        <meshStandardMaterial color="#0d0d10" roughness={1} />
      </mesh>

      {/* Deck-edge LED strip, pulsing on the beat. */}
      <mesh position={[0, DECK - 0.015, HALF_DEPTH + 0.01]}>
        <planeGeometry args={[STAGE_WIDTH, 0.1]} />
        <meshBasicMaterial
          ref={edgeStrip}
          toneMapped={false}
          blending={AdditiveBlending}
          transparent
        />
      </mesh>

      {/* Beams, fixture bodies, blinders and the rig's two real lights. */}
      <primitive object={lightRig.group} />

      <Performers night={night} cast={cast} bpm={bandBpm} energy={energy} seed={seed} />
    </group>
  )
}
