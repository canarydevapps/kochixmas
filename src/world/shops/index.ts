/**
 * Shops and stalls around the event grounds.
 *
 * Two separate things live here:
 *
 * 1. `Stalls` — the walk-up night market: chaya, banana fritters and kappa,
 *    grilled corn, ice cream from a chest and from a van, cotton candy,
 *    balloons, light-up toys and Santa caps. A vendor works behind every
 *    counter and there is a queue at every counter.
 *
 *    ```tsx
 *    <Stalls night={daylight.nightFactor} />
 *    ```
 *
 *    It defaults to the Veli bazaar only — a packed ring under the rain tree
 *    plus a double-sided lane you can walk down. Pass
 *    `rings={['parade', 'veli']}` to add the Parade Ground frontage 1.6 km
 *    north, which is correct survey but is currently unreachable.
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

export { default as Stalls, type StallsProps } from './Stalls'

export {
  CRAFT_OF,
  PROP,
  REACH,
  RUN_PITCH,
  STALL_DEPTH,
  STALL_HEIGHT,
  STALL_MAX_HEIGHT,
  STALL_STATIONS,
  STALL_WIDTH,
  TARP_APEX,
  VELI_TREE_CENTRE,
  VENDOR_STAND_OUT,
  stallBasis,
  stallKeepOut,
  VELI_RING_RADIUS,
  stallSites,
  stallToWorld,
  runBackSeams,
  BACK_SHEET_OUT,
  BACK_SHEET_TOP,
  type BackSeam,
  type StallKind,
  type StallRing,
  type StallSite,
  type Station,
  type VendorCraft,
} from './stallLayout'

export {
  LIGHT,
  STALL_SIGN_REQUESTS,
  buildStalls,
  type BalloonInstance,
  type GlowQuad,
  type LightCloud,
  type PersonSpec,
  type StallBuild,
} from './stallBuild'

export { createBaker, type Baker } from './meshBake'

export {
  createVendorFrame,
  drawCustomerProps,
  drawVendorProps,
  phoneIsOut,
  poseCustomer,
  poseVendor,
  stallPalette,
  type CustomerRole,
  type VendorActivity,
  type VendorFrame,
} from './vendorWork'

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
  STALL_SIGN_LAYOUT,
  type SignAtlas,
  type SignBoard,
  type SignLayout,
  type SignMesh,
  type SignRequest,
} from './signAtlas'
