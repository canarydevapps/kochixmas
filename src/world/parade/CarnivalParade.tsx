/**
 * THE FORT KOCHI CARNIVAL PARADE, on the maidan, at set times on the shared
 * clock: banner, chenda melam, the Pappanji float, Kathakali, the snake boat,
 * Theyyam, the elephant with its nettipattam, Pappanji masks, and HAPPY NEW
 * YEAR to close.
 *
 * WORLD METRES, NO TRANSFORM: mount it at the scene root.
 *
 * COST, measured by tests/unit/parade.test.ts:
 *   the parade   ONE draw call (every marcher, float, the banner and the sign
 *                are one merged geometry; the vertex shader places them).
 *   watchers     real people (`people/standIns`), three figure types: at most
 *                three draw calls plus one for their contact shadows, and none
 *                when nobody is within `WATCHER_DRAW_RADIUS`.
 *   per frame    two uniform arrays of 31 vec4 written in place; no buffer
 *                uploads, no allocations. The sign's text is redrawn once a
 *                parade, when its words change.
 *
 * PLAYERS AND THE PARADE: the column passes THROUGH players, with no
 * collision. A moving solid in the player's collision world would mean a
 * per-frame rebuild of a structure shared by every system that asks "can I
 * stand here?" (and owned by other modules); a parade that shoves you sideways
 * at 1.2 m/s is also worse to be in than one you can step into the middle of
 * for a photo. The route keeps to open ground, so nothing else is affected.
 */

import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { CanvasTexture, Mesh, SRGBColorSpace } from 'three'
import { serverNow } from '../../net/serverClock'
import { usePeople } from '../people/usePeople'
import { StandIns, chooseAvatar, groundDistanceSq, type StandIn } from '../people/standIns'
import { ATLAS_H, ATLAS_W, drawSign, drawStaticAtlas } from './atlas'
import { createUnitPose, headDistance, poseUnit } from './column'
import {
  ANIM,
  FIGURE_UNITS,
  FLOAT_UNITS,
  PARADE_DRAW_RADIUS,
  WATCHER_COUNT,
  WATCHER_DRAW_RADIUS,
  figureLook,
} from './config'
import { UNIT_ORDER, buildParadeGeometry } from './geometry'
import { createParadeMaterial } from './material'
import { LOOP_CENTRE, SIGN_SPOT } from './route'
import { forcedParadeStart, paradeStateAt, signLines, type ParadeState } from './schedule'
import { WATCHER_SPOTS, createWatcherPose, poseWatcher } from './watchers'

function hash01(i: number, salt: number): number {
  const v = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453
  return v - Math.floor(v)
}

export default function CarnivalParade({ night }: { night: number }) {
  const camera = useThree((s) => s.camera)
  const meshRef = useRef<Mesh>(null)

  const { geometry, material, uniforms, atlas, canvas } = useMemo(() => {
    const canvas = document.createElement('canvas')
    canvas.width = ATLAS_W
    canvas.height = ATLAS_H
    const ctx = canvas.getContext('2d')
    if (ctx) drawStaticAtlas(ctx)
    const atlas = new CanvasTexture(canvas)
    atlas.colorSpace = SRGBColorSpace
    atlas.anisotropy = 4
    const geometry = buildParadeGeometry()
    const { material, uniforms } = createParadeMaterial(atlas)
    return { geometry, material, uniforms, atlas, canvas }
  }, [])

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
      atlas.dispose()
    },
    [geometry, material, atlas],
  )

  // The watchers: real people, three figure types, cast once.
  const people = usePeople()
  const watchers = useMemo(() => {
    if (people === null || people === 'failed') return null
    const taken = new Set<string>()
    const ids = [
      chooseAvatar(people, 'm', ['male-12', 'male-08'], taken).id,
      chooseAvatar(people, 'f', ['female-06', 'female-05'], taken).id,
      chooseAvatar(people, 'm', ['male-17', 'male-09'], taken).id,
    ]
    const set = new StandIns(people, { pick: (a) => ids.includes(a.id), capacityPerAvatar: Math.ceil(WATCHER_COUNT / 3) + 1 })
    const cast: StandIn[] = WATCHER_SPOTS.map((_w, i) => set.cast(i * 7 + 3))
    return { set, cast }
  }, [people])
  useEffect(() => () => watchers?.set.dispose(), [watchers])

  const scratch = useMemo(
    () => ({
      unit: createUnitPose(),
      watcher: createWatcherPose(),
      state: { active: false, startMs: 0, elapsedS: 0, nextStartMs: 0, untilNextS: 0 } as ParadeState,
      /** What the sign last showed: the next start, negated while a parade is on. */
      signKey: NaN,
    }),
    [],
  )

  useFrame(() => {
    const mesh = meshRef.current
    if (!mesh) return
    const t = serverNow()
    const state = paradeStateAt(t, forcedParadeStart(t), scratch.state)
    const cam = camera.position
    const near = groundDistanceSq(LOOP_CENTRE[0], LOOP_CENTRE[1], cam.x, cam.z) < PARADE_DRAW_RADIUS * PARADE_DRAW_RADIUS
    mesh.visible = near

    // The sign's words: worked out and redrawn only when they change (once a parade).
    const signKey = state.active ? -state.nextStartMs : state.nextStartMs
    if (signKey !== scratch.signKey) {
      scratch.signKey = signKey
      const [l1, l2] = signLines(state)
      const ctx = canvas.getContext('2d')
      if (ctx) {
        drawSign(ctx, l1, l2)
        atlas.needsUpdate = true
      }
    }

    if (near) {
      uniforms.uTime.value = (t / 1000) % 3600
      uniforms.uGlowGain.value = 0.22 + 1.4 * night
      const xf = uniforms.uXf.value
      const an = uniforms.uAnim.value
      const head = state.active ? headDistance(state.elapsedS) : -1e6
      const pose = scratch.unit
      for (let u = 0; u < UNIT_ORDER.length; u++) {
        const slot = UNIT_ORDER[u]
        const o = u * 4
        if (slot.kind === 'sign') {
          xf[o] = SIGN_SPOT.x
          xf[o + 1] = SIGN_SPOT.z
          xf[o + 2] = SIGN_SPOT.yaw
          xf[o + 3] = 1
          an[o] = ANIM.still
          an[o + 1] = 0
          an[o + 2] = 0
          continue
        }
        const unit = slot.kind === 'figure' ? FIGURE_UNITS[slot.index] : FLOAT_UNITS[slot.index]
        poseUnit(unit, head, pose)
        xf[o] = pose.x
        xf[o + 1] = pose.z
        xf[o + 2] = pose.yaw
        xf[o + 3] = pose.visible ? 1 : 0
        an[o] = slot.kind === 'figure' ? figureLook(unit.kind).anim : ANIM.float
        // Drummers share one phase: every stick comes down on the melam's beat.
        an[o + 1] = unit.kind === 'drummer' ? 0 : hash01(u, 5)
        an[o + 2] = Math.max(0, pose.s)
      }
    }

    if (watchers) {
      const { set, cast } = watchers
      set.begin()
      const now = t / 1000
      const w = scratch.watcher
      const r2 = WATCHER_DRAW_RADIUS * WATCHER_DRAW_RADIUS
      for (let i = 0; i < cast.length; i++) {
        poseWatcher(i, state, w)
        if (!w.visible) continue
        if (groundDistanceSq(w.x, w.z, cam.x, cam.z) > r2) continue
        set.place(cast[i], w.x, 0, w.z, w.yaw, w.clip, now)
      }
      set.end()
      set.setFill(night)
    }
  })

  return (
    <group name="carnival-parade">
      <mesh ref={meshRef} geometry={geometry} material={material} frustumCulled={false} castShadow={false} receiveShadow={false} />
      {watchers && <primitive object={watchers.set.group} />}
    </group>
  )
}
