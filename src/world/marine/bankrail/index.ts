/**
 * The canal railing and its fingerposts.
 *
 *   bankRailPlan      where the railing runs (found from the water and what opens
 *                     the bank), the signs and the walks they point along, the solids
 *   bankRailGeometry  the merged iron and the painted faces, the atlas painter
 *   BankRail          the two meshes
 */

export { default, default as BankRail } from './BankRail'
export { planBankRail, bankRailSolids, BANK_RAIL_DRAW_CALLS } from './bankRailPlan'
