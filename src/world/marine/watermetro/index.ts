/**
 * THE KOCHI WATER METRO TERMINAL -- the second, non-luxury pier on the
 * promenade, to the right of the luxury boat jetty as you look out at the water.
 *
 * ```tsx
 * import WaterMetroTerminal from './marine/watermetro'
 * <WaterMetroTerminal night={night} waterHeightAt={waterHeightAt} />
 * ```
 *
 * Walkable: `navigation/playerNav.groundAt` asks `waterMetroHeightAt` before it
 * tests for water, `festivalSolids` rails every open edge and gaps the
 * promenade's sea-wall railing and shoreline wall over
 * `inWaterMetroFootprint(x, z, 1)`, and `Scene.tsx` hands the same predicate to
 * the drawn railing. See `waterMetroSite.ts` for the placement and levels.
 */

export {
  default,
  default as WaterMetroTerminal,
  type WaterMetroTerminalProps,
} from './WaterMetroTerminal'
export { waterMetroBudget, WATER_METRO_DRAW_CALLS } from './waterMetroGeometry'
export {
  WATER_METRO_GATE,
  WATER_METRO_RAILS,
  WATER_METRO_ROOT,
  WATER_METRO_ZONES,
  WM_BOX,
  WM_FERRY,
  WM_PASSPORT_SPOT,
  WM_PONTOON_Y,
  inWaterMetroFootprint,
  waterMetroHeightAt,
} from './waterMetroSite'
