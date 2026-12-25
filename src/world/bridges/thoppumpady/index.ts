/**
 * Thoppumpady Bridge — Kochi's old harbour lift bridge, between map pins B9
 * (Tree Side) and B7 (Party Side) across the canal.
 *
 *   import ThoppumpadyBridge from './world/bridges/thoppumpady'
 *   <ThoppumpadyBridge night={daylight.nightFactor} />
 *
 * World metres, mounts itself. Walking is wired through
 * `navigation/festivalSolids` (`bridgeHeightAt`, the solid table and the shore
 * gap), all from `thoppumpadySite.ts`.
 */

export { default, ThoppumpadyBridge } from './ThoppumpadyBridge'
export type { ThoppumpadyBridgeProps } from './ThoppumpadyBridge'
export * from './thoppumpadySite'
export {
  THOPPUMPADY_DRAW_CALLS,
  THOPPUMPADY_ORIGIN,
  THOPPUMPADY_PAINT,
  PORTAL_HEADROOM,
  buildThoppumpadyGeometry,
  triangleCount,
} from './thoppumpadyGeometry'
