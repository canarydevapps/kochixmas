/**
 * Shops and stalls around the event grounds.
 *
 * Two separate things live here:
 *
 * 1. `Stalls` — the walk-up stalls that ring the ground on the night: chaya,
 *    snacks, ice cream (cart and van), balloons, light-up toys, Santa caps.
 *    Placed from the real Parade Ground outline, plus the band of stalls under
 *    the rain tree at Veli Ground.
 *
 *    ```tsx
 *    <Stalls night={daylight.nightFactor} rings={['parade', 'veli']} />
 *    ```
 *
 * 2. `createShopfronts` — painted frontages for 63 real Fort Kochi businesses
 *    at their real surveyed positions, each turned to face the real road
 *    nearest it. These are façade panels about 400 mm deep, meant to be laid
 *    against the city agent's building walls:
 *
 *    ```ts
 *    const fronts = createShopfronts({ inset: 0.2 })
 *    scene.add(fronts.group)
 *    // each frame: fronts.update(night, elapsedTime)
 *    ```
 *
 * Shop names appear as plain painted text only. No logo, wordmark or brand
 * styling is reproduced for any real business.
 *
 * The POI data is OpenStreetMap, ODbL — the UI must carry
 * "© OpenStreetMap contributors".
 */

export {
  default as Stalls,
  stallSites,
  STALL_MAX_HEIGHT,
  VELI_TREE_CENTRE,
  type StallKind,
  type StallSite,
  type StallsProps,
} from './Stalls'

export {
  createShopfronts,
  FORT_KOCHI_SHOPFRONTS,
  type ShopfrontPoi,
  type Shopfronts,
  type ShopfrontsOptions,
} from './shopfronts'

export {
  buildSignAtlas,
  createSignMesh,
  SIGN_CAPACITY,
  type SignAtlas,
  type SignBoard,
  type SignMesh,
  type SignRequest,
} from './signAtlas'
