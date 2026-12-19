/**
 * How far out the city is built, in metres from `composition.TREE`.
 *
 * ITS OWN MODULE, and plain `.ts`, for one reason: two places need it and only
 * one of them can import a `.tsx`. `city/Terrain.tsx` and
 * `navigation/festivalSolids.ts` both read it. It used to live in `Scene.tsx`,
 * so navigation carried a hand-copied `LAND_RADIUS = 230` with a comment
 * admitting it could not import the real one and asking whoever changed one to
 * remember the other.
 *
 * Nobody remembers. This tree has already shipped three copies of a sprint
 * speed, a stall ring that went stale by 1.5 m and a water level that was 6 cm
 * out, all the same way. The specific failure here is the quiet one: shrink
 * the terrain and forget the copy, and the player's bounds still permit
 * walking out to the old radius -- across ground that is no longer there, which
 * reads as standing on the open sea.
 *
 * ---------------------------------------------------------------------------
 * THIS IS NO LONGER WHERE THE LAND STOPS.
 *
 * It was, and the value was 170: a square of `TREE +/- 170`, deliberately tight.
 * The client then asked for the empty ground to go and for the land to end in a
 * natural edge, and a square centred on the rain tree cannot do either. The
 * tree is not in the middle of the festival -- the bridge is 67 m up-frame of
 * it and the promenade runs 153 m down-frame -- so pulling the radius in to
 * trim the dead ground behind the tree cuts the south end of the walkway off
 * first. Measured: the smallest tree-centred square that holds every kept site
 * plus the margin the client asked for has a radius of 194 m, BIGGER than the
 * 170 it had.
 *
 * So the land now has its own centre and its own shoreline, both derived from
 * the footprints the festival modules publish, in `city/extent.ts`. Read that
 * file before changing anything here.
 *
 * What is left of this number is ONE job, and `extent.ts` computes it: how much
 * of the OpenStreetMap extract -- surveyed land uses, water bodies, coastline,
 * far-bank patches -- the terrain clips in. It is the furthest corner of the
 * land from the tree, so the survey clip can never cut inside the ground it is
 * painted on. It is not a boundary any more, and nothing may treat it as one.
 */
export { LAND_REACH_FROM_TREE as CITY_RADIUS } from './extent'
