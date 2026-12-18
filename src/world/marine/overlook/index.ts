/**
 * The bridgehead overlooks — the public surface.
 *
 *   import BridgeOverlook from './marine/overlook'
 *   import { BRIDGE_NAV } from './navigation'
 *
 *   // World frame, no transform. Mount beside <RainbowBridge>.
 *   <BridgeOverlook night={night} bridge={BRIDGE_NAV} />
 *
 * And for navigation, which has to know what is solid and where the handrail
 * is open:
 *
 *   out.push(...overlookSolids(BRIDGE_NAV))
 *   overlookDeckHeightAt(BRIDGE_NAV, x, z)   // bay floors, or null
 *   railRuns(BRIDGE_NAV, z0, z1)             // handrail minus the bay mouths
 *
 * Everything here is laid out from the bridge's own published contract, so the
 * crossing can move again without a coordinate in this module changing.
 */

export { default, default as BridgeOverlook } from './BridgeOverlook'
export type { BridgeOverlookProps } from './BridgeOverlook'

export {
  LAMP_HEIGHT,
  BENCH_HALF_DEPTH,
  BENCH_HALF_LENGTH,
  OVERLOOK_TUNING,
  lampById,
  overlookDeckHeightAt,
  overlookPavedRuns,
  overlookSite,
  overlookSolids,
  railRuns,
} from './site'
export type {
  Apron,
  BenchSpot,
  BinSpot,
  BollardSpot,
  BridgeDeckContract,
  FestoonSpan,
  LampSpot,
  OverlookSite,
  ParapetRun,
  PlanterSpot,
  Rect,
  ViewingBay,
} from './site'

export { buildOverlook, overlookGlow } from './build'
export type { OverlookBuild } from './build'
