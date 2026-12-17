/**
 * The player, as the crowd sees them.
 *
 * Until now the crowd was something you flew over. It is now something you walk
 * into, and the first thing a walking player notices is whether anybody noticed
 * them — a stream of people that marches through your chest reads as a video
 * playing on the ground, however good the bodies are.
 *
 * THE SEAM. This module deliberately does NOT import from `src/player` or
 * `src/world/avatar`. The crowd declares the SHAPE of the thing it needs and
 * nothing more:
 *
 *     type PlayerPose = { x: number; z: number; heading?: number; speed?: number }
 *
 * `src/player/localPose.ts` already exports an object of exactly that shape,
 * updated by the third-person controller every frame and read on their own
 * schedules by the room socket, proximity voice and spatial audio. Passing it
 * straight through — `<Crowd player={localPose} />` — costs nothing and adds no
 * dependency in either direction, and because it is a stable mutable object
 * rather than a value, handing it to React does not re-render anything.
 *
 * WHY A MUTABLE OBJECT AND NOT A PROP VALUE. A prop carrying `{x, z}` would
 * have to be a new object every frame, which means a new element every frame,
 * which means React reconciling the entire crowd sixty times a second for a
 * number no component displays. The existing `localPose` pattern is the right
 * one and this follows it.
 *
 * COORDINATE FRAME: world survey metres, the same frame as `agent.x/agent.z`
 * and `camera.position`. The controller is mounted with no transform, so its
 * reported position is already in it. If you ever pass a pose from inside a
 * positioned group, convert it first — a crowd that avoids a player a kilometre
 * away avoids nobody, silently.
 */

/**
 * What the crowd needs to know. Structural on purpose: `localPose` satisfies
 * it, and so does any object with an x and a z.
 */
export type PlayerPose = {
  readonly x: number
  readonly z: number
  /** Radians. Forward is (-sin heading, 0, -cos heading), as the avatar uses. */
  readonly heading?: number
  /** Ground speed, m/s. Widens the yield cone when the player is moving. */
  readonly speed?: number
}

/**
 * The resolved presence, recomputed once a frame and hung off `CrowdWorld`.
 *
 * `active` is the gate every piece of avoidance tests first, so a world with no
 * player in it — the orbit camera, a screenshot, a unit test — runs exactly the
 * code it ran before this file existed.
 */
export type PlayerPresence = {
  active: boolean
  x: number
  z: number
  /** Where they were last frame, so the crowd can anticipate rather than react. */
  prevX: number
  prevZ: number
  /** Unit vector the player is facing. Zero-length until a heading is known. */
  fx: number
  fz: number
  /** Ground speed, m/s, smoothed. */
  speed: number
  /**
   * Seconds the player has been standing still inside the crowd. The promenade
   * reads it: somebody who pauses for a moment is walked around, somebody who
   * plants themselves becomes an obstacle the stream queues behind.
   */
  stillTime: number
}

export function createPlayerPresence(): PlayerPresence {
  return {
    active: false,
    x: 0,
    z: 0,
    prevX: 0,
    prevZ: 0,
    fx: 0,
    fz: -1,
    speed: 0,
    stillTime: 0,
  }
}

/* -------------------------------------------------------------------------- */
/* The override                                                                 */
/* -------------------------------------------------------------------------- */

const manual: { x: number; z: number; heading: number; speed: number } = {
  x: 0,
  z: 0,
  heading: 0,
  speed: 0,
}
let manualActive = false
let override: PlayerPose | null = null

/**
 * Drive the crowd's idea of the player from code, without a prop.
 *
 * Two users: a controller that would rather push than be read, and the numeric
 * checks, which walk a scripted path through the densest parts of the crowd
 * with no React in sight. The `player` prop wins if both are set.
 */
export function setCrowdPlayer(x: number, z: number, heading = 0, speed = 0): void {
  manual.x = x
  manual.z = z
  manual.heading = heading
  manual.speed = speed
  manualActive = true
  override = manual
}

/** Takes the player back out of the world. Avoidance stops immediately. */
export function clearCrowdPlayer(): void {
  manualActive = false
  if (override === manual) override = null
}

/** Whatever `setCrowdPlayer` was last given, or null. */
export function crowdPlayerOverride(): PlayerPose | null {
  return manualActive ? override : null
}

/* -------------------------------------------------------------------------- */
/* Per-frame resolve                                                            */
/* -------------------------------------------------------------------------- */

/** How hard the smoothed speed chases the reported one, per second. */
const SPEED_TRACK = 6
/** Below this the player counts as standing still. */
const STILL_SPEED = 0.12

/**
 * Folds a pose source into the presence. Call once a frame, BEFORE stepping the
 * crowd; `dt` is the same delta the step is about to get.
 *
 * `source` is the `player` prop. When it is null the module-level override is
 * used, and when that is absent too the presence goes inactive — which is the
 * default, so nothing here costs anything until somebody opts in.
 *
 * The reported speed is preferred when the source publishes one, because a
 * controller knows its own intended speed and a position difference does not
 * (a player standing on a moving surface, or one whose frame was long, both
 * read wrong). It falls back to the position delta when it has to.
 */
export function updatePlayerPresence(
  presence: PlayerPresence,
  source: PlayerPose | null | undefined,
  dt: number,
): void {
  const pose = source ?? crowdPlayerOverride()
  if (!pose || !Number.isFinite(pose.x) || !Number.isFinite(pose.z)) {
    presence.active = false
    presence.speed = 0
    presence.stillTime = 0
    return
  }

  const first = !presence.active
  presence.prevX = first ? pose.x : presence.x
  presence.prevZ = first ? pose.z : presence.z
  presence.active = true
  presence.x = pose.x
  presence.z = pose.z

  const heading = pose.heading
  if (heading !== undefined && Number.isFinite(heading)) {
    // The avatar's forward is (-sin h, 0, -cos h). Kept in that convention
    // rather than converted, so a reader can check it against the controller.
    presence.fx = -Math.sin(heading)
    presence.fz = -Math.cos(heading)
  }

  const reported = pose.speed
  const stepped =
    dt > 1e-4
      ? Math.hypot(presence.x - presence.prevX, presence.z - presence.prevZ) / dt
      : presence.speed
  const measured =
    reported !== undefined && Number.isFinite(reported) ? reported : Math.min(stepped, 12)
  const k = dt > 0 ? Math.min(1, dt * SPEED_TRACK) : 1
  presence.speed += (measured - presence.speed) * k

  if (presence.speed < STILL_SPEED) presence.stillTime += dt
  else presence.stillTime = 0
}
