/**
 * EVERYONE ELSE IN THE ROOM, AS THE PERSON THEY CHOSE.
 *
 * Three promises, none of which a typecheck can keep:
 *
 *   1. WHO. A player who chose a figure is drawn as that figure on every
 *      screen. A player who sent none — an older client, or an id this build
 *      does not ship — is drawn as a figure picked from their PLAYER ID, so it
 *      is still the same figure on every screen, and never a child.
 *   2. WHAT THEY ARE DOING. The pose code and the ground actually covered pick
 *      a motion-capture clip, and a gait is played at the rate that matches the
 *      ground, so feet do not slide.
 *   3. WHAT IT COSTS. One shared renderer however many players there are, and
 *      a figure nobody is wearing is switched off.
 *
 * `RemotePeople` is driven here exactly as `RemotePlayers.tsx` drives it, over
 * the real asset index (`fakePeople`: the shipped ids, clips and gait speeds
 * with a three-vertex stand-in for each mesh). The instance buffers are read
 * back, because "it ran without throwing" is not evidence anybody was drawn.
 */

import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'
import { Group, Matrix4, Vector3, type InstancedMesh } from 'three'

import { STATE } from '../../src/net/protocol'
import { handshakeLook, wirePose } from '../../src/net/useRoom'
import { localIdentity, setLocalIdentity } from '../../src/player/localIdentity'
import { localPose, setLocalMotion } from '../../src/player/localPose'
import { AVATAR_PRESETS, findAvatarPreset } from '../../src/player/avatarPresets'
import { ClipBlend, gaitRate } from '../../src/world/people/clipBlend'
import { pinToWorld } from '../../src/world/people/pinToWorld'
import {
  RealPlayer,
  pickPlayerAvatar,
  resolvePlayerAvatar,
} from '../../src/world/people/realPlayer'
import { RemotePeople, remoteClip } from '../../src/world/people/remotePeople'
import { clipAtRow, fakePeople } from '../helpers/fakePeople'

const people = fakePeople()
const FRAME = 1 / 60

/** The mesh one figure type is drawn with. */
function meshOf(remote: RemotePeople, avatarId: string): InstancedMesh {
  const mesh = remote.group.children.find((child) => child.name === `people:${avatarId}`)
  if (mesh === undefined) throw new Error(`no mesh for ${avatarId}`)
  return mesh as InstancedMesh
}

/** Draw calls the group would issue: visible meshes with something in them. */
function drawCalls(remote: RemotePeople): number {
  return remote.group.children.filter(
    (child) => child.visible && (child as InstancedMesh).count > 0,
  ).length
}

/** Walk one player in a straight line at `speed` for `seconds`. */
function walk(
  remote: RemotePeople,
  id: string,
  person: string | null,
  speed: number,
  seconds: number,
  motion: Parameters<RemotePeople['place']>[7],
  startX = 0,
): number {
  let x = startX
  for (let t = 0; t < seconds; t += FRAME) {
    x += speed * FRAME
    remote.begin()
    remote.place(id, person, x, 0, 0, 0, 1.7, motion, FRAME)
    remote.end(FRAME)
  }
  return x
}

// ===========================================================================
// Who
// ===========================================================================

describe('which figure a player is drawn as', () => {
  it('the figure they chose, for every figure there is', () => {
    people.avatars.forEach((avatar, index) => {
      expect(resolvePlayerAvatar(people, avatar.id, 'any-player-id')).toBe(index)
    })
  })

  it('no figure, or one that does not exist: a stable adult picked from the player id', () => {
    for (const person of [null, undefined, '', 'male-99', 'kochi-man', '__proto__']) {
      for (const id of ['a1', 'b2', 'zz9', 'p-7', '']) {
        const index = resolvePlayerAvatar(people, person, id)
        expect(index).toBe(pickPlayerAvatar(people, id))
        // The same on every client, every frame, every visit.
        expect(resolvePlayerAvatar(people, person, id)).toBe(index)
        expect(people.avatars[index]?.child, `${id} was made a child by a hash`).toBe(false)
      }
    }
  })

  it('the fallback spreads players over the adults rather than cloning one', () => {
    const seen = new Set<number>()
    for (let i = 0; i < 200; i++) seen.add(pickPlayerAvatar(people, `p${i.toString(36)}`))
    const adults = people.avatars.filter((avatar) => !avatar.child).length
    expect(seen.size).toBe(adults)
  })

  it('the room draws each player as their own person, and re-resolves when the record arrives', () => {
    const remote = new RemotePeople(people, 50)
    remote.begin()
    remote.place('ann', 'female-05', 0, 0, 0, 0, 1.62, 'idle', FRAME)
    remote.place('raj', 'male-09', 2, 0, 0, 0, 1.74, 'idle', FRAME)
    // A snapshot row can overtake the join frame: no figure known yet.
    remote.place('late', null, 4, 0, 0, 0, 1.7, 'idle', FRAME)
    remote.end(FRAME)

    expect(remote.avatarIdOf('ann')).toBe('female-05')
    expect(remote.avatarIdOf('raj')).toBe('male-09')
    expect(remote.avatarIdOf('late')).toBe(people.avatars[pickPlayerAvatar(people, 'late')]?.id)
    expect(remote.count).toBe(3)
    expect(meshOf(remote, 'female-05').count).toBe(1)
    expect(meshOf(remote, 'male-09').count).toBe(1)

    // The join frame lands a tick later and names who they really are.
    remote.begin()
    remote.place('late', 'male-child-01', 4, 0, 0, 0, 1.45, 'idle', FRAME)
    remote.end(FRAME)
    expect(remote.avatarIdOf('late')).toBe('male-child-01')
    expect(meshOf(remote, 'male-child-01').count).toBe(1)
    remote.dispose()
  })

  it('stands them where they are, facing where they face, at the height they sent', () => {
    const remote = new RemotePeople(people, 50)
    const heading = 0.6
    remote.begin()
    remote.place('raj', 'male-09', 12.5, 1.6, -40, heading, 1.74, 'idle', FRAME)
    remote.end(FRAME)

    const mesh = meshOf(remote, 'male-09')
    const m = mesh.instanceMatrix.array
    expect(m[12]).toBeCloseTo(12.5, 5)
    expect(m[13]).toBeCloseTo(1.6, 5)
    expect(m[14]).toBeCloseTo(-40, 5)

    // Scaled so the figure's own height comes out at the height sent: that is
    // what keeps the name tag over the head it belongs to.
    const avatar = people.avatars.find((entry) => entry.id === 'male-09')
    if (avatar === undefined) throw new Error('no male-09')
    // Models are in centimetres, so the matrix scale is metres-per-centimetre.
    const scale = Math.hypot(m[0] ?? 0, m[2] ?? 0)
    expect(scale * 100 * avatar.height).toBeCloseTo(1.74, 4)

    // A heading of 0 looks north (-z); the figure faces +z at yaw 0. So the
    // figure's forward axis (its local +z, the matrix's third column) must
    // point along (-sin h, -cos h).
    expect((m[8] ?? 0) / scale).toBeCloseTo(-Math.sin(heading), 5)
    expect((m[10] ?? 0) / scale).toBeCloseTo(-Math.cos(heading), 5)
    remote.dispose()
  })
})

// ===========================================================================
// What they are doing
// ===========================================================================

describe('which clip a remote player is shown with', () => {
  it('standing: the pose code decides', () => {
    expect(remoteClip('idle', 0, null)).toBe('idle')
    expect(remoteClip('cheer', 0, null)).toBe('cheer')
    expect(remoteClip('wave', 0, null)).toBe('wave')
    expect(remoteClip('dance', 0, null)).toBe('dance')
    // Says walking, covers no ground: the interpolator is holding a pose.
    expect(remoteClip('walk', 0, null)).toBe('idle')
    expect(remoteClip('run', 0.05, 'walk')).toBe('idle')
  })

  it('moving: the ground covered decides, with the pose code as the tie-break', () => {
    expect(remoteClip('walk', 0.6, null)).toBe('stroll')
    expect(remoteClip('walk', 1.4, null)).toBe('walk')
    expect(remoteClip('run', 3.2, null)).toBe('run')
    // Running by the code, at a speed that would otherwise be a fast walk.
    expect(remoteClip('run', 2.3, null)).toBe('run')
    expect(remoteClip('walk', 2.3, null)).toBe('walk')
    // The code lags the body by a render delay: still "idle", already moving.
    expect(remoteClip('idle', 1.4, null)).toBe('walk')
    // Nobody waves while they stride.
    expect(remoteClip('wave', 1.4, 'wave')).toBe('walk')
  })

  it('does not flap between two clips at a threshold', () => {
    // Just under the stroll/walk line: whichever they are in, they stay in.
    expect(remoteClip('walk', 0.95, 'stroll')).toBe('stroll')
    expect(remoteClip('walk', 0.95, 'walk')).toBe('walk')
    // Slowing to a stop: a walker keeps walking below the speed a stander
    // would need to start.
    expect(remoteClip('walk', 0.2, 'walk')).toBe('stroll')
    expect(remoteClip('walk', 0.2, 'idle')).toBe('idle')
  })

  it('every clip it can name exists for every figure that ships', () => {
    const motions = ['idle', 'walk', 'run', 'cheer', 'wave', 'dance'] as const
    const names = new Set<string>()
    for (const motion of motions) {
      for (const speed of [0, 0.5, 1.4, 3.4]) names.add(remoteClip(motion, speed, null))
    }
    expect([...names].sort()).toEqual(['cheer', 'dance', 'idle', 'run', 'stroll', 'walk', 'wave'])
    for (const avatar of people.avatars) {
      for (const name of names) {
        expect(avatar.clips.has(name), `${avatar.id} has no '${name}' clip`).toBe(true)
      }
    }
  })

  it('a player walking across the ground is shown walking, in step with the ground', () => {
    const remote = new RemotePeople(people, 50)
    walk(remote, 'raj', 'male-09', 1.4, 2, 'walk')
    expect(remote.clipOf('raj')).toBe('walk')

    // The row in the buffer really is a row of that figure's walk clip.
    const avatar = people.avatars.find((entry) => entry.id === 'male-09')
    if (avatar === undefined) throw new Error('no male-09')
    const mesh = meshOf(remote, 'male-09')
    const pose = mesh.geometry.getAttribute('aPose').array
    expect(clipAtRow(avatar, pose[0] ?? -1)).toBe('walk')

    // And they stop when they stop.
    for (let t = 0; t < 1; t += FRAME) {
      remote.begin()
      remote.place('raj', 'male-09', 2.8, 0, 0, 0, 1.7, 'idle', FRAME)
      remote.end(FRAME)
    }
    expect(remote.clipOf('raj')).toBe('idle')
    remote.dispose()
  })

  it('running is a run, and a wave is a wave once they stand still', () => {
    const remote = new RemotePeople(people, 50)
    const x = walk(remote, 'ann', 'female-05', 3.2, 2, 'run')
    expect(remote.clipOf('ann')).toBe('run')

    for (let t = 0; t < 1.5; t += FRAME) {
      remote.begin()
      remote.place('ann', 'female-05', x, 0, 0, 0, 1.62, 'wave', FRAME)
      remote.end(FRAME)
    }
    expect(remote.clipOf('ann')).toBe('wave')
    const avatar = people.avatars.find((entry) => entry.id === 'female-05')
    if (avatar === undefined) throw new Error('no female-05')
    const pose = meshOf(remote, 'female-05').geometry.getAttribute('aPose').array
    expect(clipAtRow(avatar, pose[0] ?? -1)).toBe('wave')
    // Settled: no cross-fade still running.
    expect(pose[2]).toBe(0)
    remote.dispose()
  })

  it('a respawn across the map is not a sprint', () => {
    const remote = new RemotePeople(people, 50)
    walk(remote, 'raj', 'male-09', 0, 0.5, 'idle')
    remote.begin()
    remote.place('raj', 'male-09', 400, 0, 0, 0, 1.7, 'idle', FRAME)
    remote.end(FRAME)
    expect(remote.clipOf('raj')).toBe('idle')
    remote.dispose()
  })
})

describe('the playhead both the visitor and the room are drawn from', () => {
  const avatar = people.avatars[0]
  if (avatar === undefined) throw new Error('no avatars')
  const clip = (name: string) => {
    const found = avatar.clips.get(name)
    if (found === undefined) throw new Error(`no ${name}`)
    return found
  }

  it('plays a gait at the rate that matches the ground, within sane limits', () => {
    const stride = clip('walk')
    expect(gaitRate(stride, stride.speed, 1)).toBeCloseTo(1, 6)
    expect(gaitRate(stride, stride.speed * 1.3, 1)).toBeCloseTo(1.3, 6)
    // A figure scaled down takes shorter strides, so it steps faster.
    expect(gaitRate(stride, stride.speed, 0.9)).toBeCloseTo(1 / 0.9, 6)
    // Never slow motion, never a cartoon.
    expect(gaitRate(stride, 0.01, 1)).toBe(0.4)
    expect(gaitRate(stride, 40, 1)).toBe(2.6)
    // A clip that stays on the spot plays at its own speed whatever is passed.
    expect(gaitRate(clip('wave'), 3, 1)).toBe(1)
    expect(gaitRate(clip('idle'), 0, 1)).toBe(1)
  })

  it('cross-fades into a new clip and then lets go of the old one', () => {
    const playhead = new ClipBlend()
    playhead.play(clip('idle'), 1, FRAME)
    expect(playhead.blend).toBe(0)
    expect(clipAtRow(avatar, playhead.rowA)).toBe('idle')

    playhead.play(clip('wave'), 1, FRAME)
    expect(playhead.blend).toBeGreaterThan(0)
    expect(playhead.blend).toBeLessThan(1)
    expect(clipAtRow(avatar, playhead.rowA)).toBe('idle')
    expect(clipAtRow(avatar, playhead.rowB)).toBe('wave')

    for (let t = 0; t < 0.4; t += FRAME) playhead.play(clip('wave'), 1, FRAME)
    expect(playhead.blend).toBe(0)
    expect(clipAtRow(avatar, playhead.rowA)).toBe('wave')
    expect(playhead.rowB).toBe(playhead.rowA)
  })

  it('keeps the stride in phase from one gait to another', () => {
    const playhead = new ClipBlend()
    const from = clip('walk')
    const to = clip('run')
    // 40% of the way through a walk cycle...
    for (let t = 0; t < from.duration * 0.4; t += FRAME / 4) playhead.play(from, 1, FRAME / 4)
    const before = (playhead.rowA - from.row) / from.frames
    playhead.play(to, 1, 0)
    // ...is 40% of the way through the run cycle.
    const after = (playhead.rowB - to.row) / to.frames
    expect(Math.abs(after - before)).toBeLessThan(0.12)
  })

  it("the visitor's own body is the figure asked for, at one mesh", () => {
    const index = resolvePlayerAvatar(people, 'female-07', 'look')
    const player = new RealPlayer(people, index)
    expect(player.avatarId).toBe('female-07')
    player.update(1, 0, 2, 0, 1.61, 'walk', 1.3, FRAME)
    const meshes = player.group.children.filter((child) => child.name.startsWith('people:f'))
    // One figure mesh (plus the shadow disc): not one per figure in the set.
    expect(meshes.map((mesh) => mesh.name)).toEqual(['people:female-07'])
    expect((meshes[0] as InstancedMesh).count).toBe(1)
    player.dispose()
  })
})

// ===========================================================================
// What it costs
// ===========================================================================

describe('one shared renderer for the whole room', () => {
  it('a full room of the same figure fits, in one draw call and one for shadows', () => {
    const remote = new RemotePeople(people, 50)
    remote.begin()
    for (let i = 0; i < 49; i++) {
      expect(remote.place(`p${i}`, 'male-09', i, 0, 0, 0, 1.74, 'idle', FRAME)).toBe(true)
    }
    remote.end(FRAME)
    expect(remote.count).toBe(49)
    expect(meshOf(remote, 'male-09').count).toBe(49)
    expect(drawCalls(remote)).toBe(2)
    remote.dispose()
  })

  it('costs nothing while nobody is here, and only the figures in use while they are', () => {
    const remote = new RemotePeople(people, 50)
    expect(drawCalls(remote)).toBe(0)
    expect(remote.group.children.every((child) => !child.visible)).toBe(true)

    remote.begin()
    remote.place('ann', 'female-05', 0, 0, 0, 0, 1.62, 'idle', FRAME)
    remote.place('raj', 'male-09', 2, 0, 0, 0, 1.74, 'idle', FRAME)
    remote.place('bea', 'female-05', 4, 0, 0, 0, 1.62, 'idle', FRAME)
    remote.end(FRAME)
    // Two figure types and the shadows.
    expect(drawCalls(remote)).toBe(3)

    // Everybody leaves.
    remote.begin()
    remote.end(FRAME)
    expect(drawCalls(remote)).toBe(0)
    expect(remote.count).toBe(0)
    remote.dispose()
  })

  it('somebody behind the camera is not drawn but is still mid-stride when they come back', () => {
    const remote = new RemotePeople(people, 50)
    let x = 0
    for (let t = 0; t < 1.5; t += FRAME) {
      x += 1.4 * FRAME
      remote.begin()
      remote.place('raj', 'male-09', x, 0, 0, 0, 1.74, 'walk', FRAME, false)
      remote.end(FRAME)
    }
    expect(remote.count).toBe(0)
    expect(drawCalls(remote)).toBe(0)
    expect(remote.clipOf('raj')).toBe('walk')
    remote.dispose()
  })

  it('forgets a player who has left, and brings one back standing in their clip', () => {
    const remote = new RemotePeople(people, 50)
    walk(remote, 'raj', 'male-09', 1.4, 1, 'walk')
    expect(remote.avatarIdOf('raj')).toBe('male-09')

    // Gone for a second (out of range, or blocked): on return they do not
    // blend out of a clip from a second ago, and their speed starts from rest.
    for (let t = 0; t < 1; t += FRAME) {
      remote.begin()
      remote.end(FRAME)
    }
    remote.begin()
    remote.place('raj', 'male-09', 50, 0, 0, 0, 1.74, 'idle', FRAME)
    remote.end(FRAME)
    expect(remote.clipOf('raj')).toBe('idle')
    const pose = meshOf(remote, 'male-09').geometry.getAttribute('aPose').array
    expect(pose[2]).toBe(0)

    // Gone for good.
    for (let t = 0; t < 12; t += 0.1) {
      remote.begin()
      remote.end(0.1)
    }
    expect(remote.avatarIdOf('raj')).toBeNull()
    remote.dispose()
  })
})

// ===========================================================================
// What this client tells the room about itself
// ===========================================================================

describe('what the handshake says about the local visitor', () => {
  it('nothing chosen yet: no figure is sent, and the configured tuple goes out untouched', () => {
    localIdentity.person = null
    localIdentity.heightCm = null
    expect(handshakeLook([2, 3, 170])).toEqual({ appearance: [2, 3, 170], person: null })
  })

  it('the person the visitor entered as, and the height that person stands at', () => {
    for (const preset of AVATAR_PRESETS) {
      setLocalIdentity(preset.id)
      const look = handshakeLook([2, 3, 170])
      expect(look.person).toBe(preset.person)
      expect(look.appearance).toEqual([2, 3, Math.round(preset.heightM * 100)])
      // Inside what the server will relay unclamped, so the height other
      // players draw is the height the visitor sees themselves at.
      expect(look.appearance[2]).toBeGreaterThanOrEqual(140)
      expect(look.appearance[2]).toBeLessThanOrEqual(200)
    }
  })

  it('an id from an older profile still sends a real person, of the same sex', () => {
    setLocalIdentity('kochi-woman')
    const person = handshakeLook([0, 0, 170]).person
    expect(findAvatarPreset(person ?? '')?.sex).toBe('f')
    setLocalIdentity('kochi-man')
    expect(findAvatarPreset(handshakeLook([0, 0, 170]).person ?? '')?.sex).toBe('m')
  })

  it('a wave goes out as a wave and a dance as a dance; everything else is left alone', () => {
    // The move report folds all three emotes into CHEER; the controller's own
    // state says which.
    setLocalMotion('wave')
    expect(wirePose(STATE.CHEER)).toBe(STATE.WAVE)
    setLocalMotion('dance')
    expect(wirePose(STATE.CHEER)).toBe(STATE.DANCE)
    setLocalMotion('cheer')
    expect(wirePose(STATE.CHEER)).toBe(STATE.CHEER)

    // A stale emote on the pose must never turn walking into waving.
    setLocalMotion('wave')
    expect(wirePose(STATE.IDLE)).toBe(STATE.IDLE)
    expect(wirePose(STATE.WALK)).toBe(STATE.WALK)
    expect(wirePose(STATE.RUN)).toBe(STATE.RUN)

    // And with no emote reported, a CHEER is a cheer.
    setLocalMotion('idle')
    expect(wirePose(STATE.CHEER)).toBe(STATE.CHEER)
    expect(localPose.motion).toBe('idle')
  })
})

/* ------------------------------------------------------------------ *
 * 4. WHERE. In the world, not in whatever frame the component sits in.
 * ------------------------------------------------------------------ */

describe('other players stand where the room says, wherever they are mounted', () => {
  /*
   * The bug this pins down: `RemotePlayers` is mounted inside the group that
   * carries the Veli cluster to Marine Drive, about 1.7 km. Positions off the
   * wire are world metres, so every body was drawn 1.7 km from its name tag
   * and no visitor ever saw another one. Nothing failed; nobody was there.
   */
  const VELI_TO_MARINE = new Vector3(-316.9, 0, -1667.8)

  function mounted(): { carrier: Group; bodies: Group; figure: Group } {
    const scene = new Group()
    const carrier = new Group()
    carrier.position.copy(VELI_TO_MARINE)
    const wrapper = new Group()
    const bodies = new Group()
    // Stands in for the instanced figures: identity, placed by world position.
    const figure = new Group()
    figure.matrixAutoUpdate = false
    scene.add(carrier)
    carrier.add(wrapper)
    wrapper.add(bodies)
    bodies.add(figure)
    return { carrier, bodies, figure }
  }

  it('NEGATIVE CONTROL: unpinned, the carrying group drags the bodies off with it', () => {
    const { carrier, figure } = mounted()
    carrier.parent?.updateMatrixWorld(true)
    const at = new Vector3().setFromMatrixPosition(figure.matrixWorld)
    expect(at.distanceTo(VELI_TO_MARINE)).toBeLessThan(1e-6)
    expect(at.length()).toBeGreaterThan(1000)
  })

  it('pinned, a figure given a world position is drawn at that world position', () => {
    const { carrier, bodies, figure } = mounted()
    pinToWorld(bodies)
    // What the renderer does before it draws.
    carrier.parent?.updateMatrixWorld()
    expect(figure.matrixWorld.equals(new Matrix4())).toBe(true)
  })

  it('stays pinned when the parent is rotated, scaled or moved afterwards', () => {
    const { carrier, bodies, figure } = mounted()
    pinToWorld(bodies)
    carrier.parent?.updateMatrixWorld()
    carrier.position.set(40, 3, -12)
    carrier.rotation.y = 1.1
    carrier.scale.setScalar(2)
    pinToWorld(bodies)
    carrier.parent?.updateMatrixWorld()
    const identity = new Matrix4()
    for (let i = 0; i < 16; i++) {
      expect(figure.matrixWorld.elements[i]).toBeCloseTo(identity.elements[i], 9)
    }
  })

  it('needs no parent, and does nothing surprising mounted at the scene root', () => {
    const loose = new Group()
    loose.position.set(5, 5, 5)
    pinToWorld(loose)
    loose.updateMatrixWorld()
    expect(loose.matrixWorld.equals(new Matrix4())).toBe(true)
  })

  it('is what the component that draws them actually calls', () => {
    // The helper is worthless if the component stops using it; a render test
    // of a whole react-three-fiber tree would be slower than the bug is subtle.
    const source = readFileSync(
      new URL('../../src/world/RemotePlayers.tsx', import.meta.url),
      'utf8',
    )
    expect(source).toMatch(/pinToWorld\(/)
    expect(source).toMatch(/<group ref=\{bodies\}/)
  })
})
