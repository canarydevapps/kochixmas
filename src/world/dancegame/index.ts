/**
 * The dance game at the Veli DJ: a rhythm round on the DJ's own beat, and
 * dance-offs between two players on the floor.
 *
 *   Scene (inside the Canvas):  <DanceGameRig beat={beat} phase={phase} room={room} inWorld={inWorld} />
 *   App (DOM overlay):          <DanceGameOverlay inWorld={inWorld} />  (src/components/dancegame)
 *
 * Network: `wire.ts` (client) and `server/danceoff.mjs` (server).
 */
export { default as DanceGameRig } from './DanceGameRig'
export { onDanceFloorWorld } from './floor'
export type { DanceGameRigProps } from './DanceGameRig'
export { default as DanceAwareController } from './DanceAwareController'
export {
  closeDanceGame,
  danceSnapshot,
  openDanceGame,
  useDanceGame,
  useDanceGameOpen,
} from './controller'
export type { DanceSnapshot, GamePhase, RoundResults } from './controller'
