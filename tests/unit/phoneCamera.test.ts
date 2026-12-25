/**
 * The phone framing: "in phone view the camera feels too zoomed in". Checked:
 *   - which profile a viewport gets (by size, aspect and touch, never the UA);
 *   - desktop is exactly the old camera;
 *   - the phone booms are 35-50 % longer, a little higher, and the wheel zoom's
 *     range still contains the new rest;
 *   - a real rig, settled on a phone config, actually sits that far back and
 *     that much higher;
 *   - boat chase views are pulled back, the Flash Tower's boxed-in one is not.
 */

import { describe, expect, it } from 'vitest'

import {
  FOLLOW_CAMERA,
  createFollowCamera,
  updateFollowCamera,
  type FollowCameraConfig,
  type FollowCameraInput,
} from '../../src/world/avatar/camera/followCamera'
import { EMPTY_OBSTACLES } from '../../src/world/avatar/camera/obstacles'
import {
  PHONE_CAMERA,
  cameraOverridesFor,
  cameraProfileFor,
  pullBackChase,
  readCameraProfile,
} from '../../src/world/avatar/camera/phoneCamera'
import { createRideView, rideCameraConfig } from '../../src/world/avatar/camera/rideView'
import { CHASE } from '../../src/world/flashtower/nav'
import { FERRY_CAMERA, YACHT_CAMERA } from '../../src/world/marine/trips/tripBoats'

describe('which camera profile a screen gets', () => {
  it('phone portrait: a touch screen taller than wide', () => {
    expect(cameraProfileFor({ width: 390, height: 844, coarse: true })).toBe('phone-portrait')
    expect(cameraProfileFor({ width: 360, height: 740, coarse: true })).toBe('phone-portrait')
    // A tablet held upright is just as narrow across.
    expect(cameraProfileFor({ width: 820, height: 1180, coarse: true })).toBe('phone-portrait')
  })

  it('phone landscape: a touch screen on its side with a short side of a phone', () => {
    expect(cameraProfileFor({ width: 844, height: 390, coarse: true })).toBe('phone-landscape')
    expect(cameraProfileFor({ width: 932, height: 430, coarse: true })).toBe('phone-landscape')
  })

  it('desktop: any mouse, and a big touch screen on its side', () => {
    expect(cameraProfileFor({ width: 1920, height: 1080, coarse: false })).toBe('desktop')
    // A narrow desktop window is still a desktop: no finger, no change.
    expect(cameraProfileFor({ width: 390, height: 844, coarse: false })).toBe('desktop')
    expect(cameraProfileFor({ width: 1180, height: 820, coarse: true })).toBe('desktop')
    expect(cameraProfileFor({ width: 1366, height: 768, coarse: true })).toBe('desktop')
    // Not laid out yet.
    expect(cameraProfileFor({ width: 0, height: 0, coarse: true })).toBe('desktop')
  })

  it('reads as desktop where there is no window (node, SSR)', () => {
    expect(readCameraProfile()).toBe('desktop')
  })
})

describe('the phone framing', () => {
  it('desktop overrides nothing: the camera is exactly the old one', () => {
    expect(cameraOverridesFor('desktop')).toEqual({})
    expect({ ...FOLLOW_CAMERA, ...cameraOverridesFor('desktop') }).toEqual(FOLLOW_CAMERA)
  })

  for (const [name, profile] of [
    ['portrait', 'phone-portrait'],
    ['landscape', 'phone-landscape'],
  ] as const) {
    it(`${name}: a 35-50 % longer boom, a higher lens and aim, inside the zoom and obstacle limits`, () => {
      const cfg: FollowCameraConfig = { ...FOLLOW_CAMERA, ...cameraOverridesFor(profile) }
      const ratio = cfg.distance / FOLLOW_CAMERA.distance
      expect(ratio).toBeGreaterThanOrEqual(1.35)
      expect(ratio).toBeLessThanOrEqual(1.5)
      expect(cfg.pitch).toBeGreaterThan(FOLLOW_CAMERA.pitch)
      expect(cfg.aimHeight).toBeGreaterThan(FOLLOW_CAMERA.aimHeight)
      expect(cfg.fov).toBeGreaterThanOrEqual(FOLLOW_CAMERA.fov)
      expect(cfg.fov).toBeLessThanOrEqual(65)
      // The wheel's dolly is clamped to [min - rest, max - rest]: the new rest
      // is inside it, and there is still room to zoom both ways.
      expect(cfg.minDistance).toBeLessThan(cfg.distance - 1)
      expect(cfg.maxDistance).toBeGreaterThan(cfg.distance + 1)
      // Rest + sprint pull-back fits under the cap, and every boom is well
      // inside the controller's 14 m obstacle window.
      expect(cfg.distance + cfg.sprintDistance).toBeLessThanOrEqual(cfg.maxDistance)
      expect(cfg.maxDistance).toBeLessThan(14 - 2)
      // Collision settings are the desktop's own.
      expect(cfg.collisionRadius).toBe(FOLLOW_CAMERA.collisionRadius)
      expect(cfg.collisionMinDistance).toBe(FOLLOW_CAMERA.collisionMinDistance)
    })
  }

  it('portrait widens the FOV; landscape (already wide across) does not', () => {
    expect(PHONE_CAMERA.portrait.fov).toBeGreaterThan(FOLLOW_CAMERA.fov)
    expect(PHONE_CAMERA.landscape.fov).toBe(FOLLOW_CAMERA.fov)
  })

  it('a real rig settles that far back and that much higher', () => {
    const settle = (cfg: FollowCameraConfig) => {
      const state = createFollowCamera(cfg, 0)
      const input: FollowCameraInput = {
        x: 0, y: 0, z: 0, groundY: 0, heading: 0, speed: 0, topSpeed: 13.5, zoom: 0, time: 0,
      }
      for (let i = 0; i < 300; i++) {
        input.time += 1 / 60
        updateFollowCamera(state, cfg, input, 1 / 60, EMPTY_OBSTACLES)
      }
      return { back: Math.hypot(state.x, state.z), up: state.y, fov: state.fov }
    }
    const desk = settle(FOLLOW_CAMERA)
    const portrait = settle({ ...FOLLOW_CAMERA, ...PHONE_CAMERA.portrait })
    const landscape = settle({ ...FOLLOW_CAMERA, ...PHONE_CAMERA.landscape })
    console.log(
      `  lens at rest — desktop ${desk.back.toFixed(2)} m back / ${desk.up.toFixed(2)} m up; ` +
        `portrait ${portrait.back.toFixed(2)} / ${portrait.up.toFixed(2)}; ` +
        `landscape ${landscape.back.toFixed(2)} / ${landscape.up.toFixed(2)}`,
    )
    expect(portrait.back / desk.back).toBeGreaterThan(1.3)
    expect(landscape.back / desk.back).toBeGreaterThan(1.25)
    expect(portrait.up).toBeGreaterThan(desk.up + 0.5)
    expect(landscape.up).toBeGreaterThan(desk.up + 0.4)
    expect(portrait.fov).toBeCloseTo(PHONE_CAMERA.portrait.fov, 3)
    expect(desk.fov).toBeCloseTo(FOLLOW_CAMERA.fov, 3)
  })
})

describe('ride views on a phone', () => {
  const chaseFor = (c: { distance: number; minDistance: number; maxDistance: number; pitch: number; pitchMin: number; pitchMax: number }) => {
    const view = createRideView()
    Object.assign(view.chaseStore, c)
    return rideCameraConfig(FOLLOW_CAMERA, view.chaseStore, { ...FOLLOW_CAMERA })
  }

  it('boat chase views pull back, capped at their own max; desktop is unchanged', () => {
    for (const boat of [FERRY_CAMERA, YACHT_CAMERA]) {
      expect(pullBackChase(chaseFor(boat), 'desktop').distance).toBe(boat.distance)
      const phone = pullBackChase(chaseFor(boat), 'phone-portrait')
      expect(phone.distance).toBeCloseTo(Math.min(boat.maxDistance, boat.distance * PHONE_CAMERA.chaseScale), 6)
      expect(phone.distance).toBeGreaterThan(boat.distance)
      expect(phone.distance).toBeLessThanOrEqual(boat.maxDistance)
      expect(phone.minDistance).toBe(boat.minDistance)
    }
  })

  it('the Flash Tower seat, boxed in by its lattice, is left alone', () => {
    const tower = pullBackChase(chaseFor(CHASE), 'phone-portrait')
    expect(tower.distance).toBe(CHASE.distance)
  })
})
