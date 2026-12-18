/**
 * How far out the city is built, in metres from `composition.TREE`.
 *
 * ITS OWN MODULE, and plain `.ts`, for one reason: two places need it and only
 * one of them can import a `.tsx`. `city/Terrain.tsx` fills a square of
 * `centre ± radius` with ground at y = 0, and `navigation/festivalSolids.ts`
 * derives the player's bounds from the same square. It used to live in
 * `Scene.tsx`, so navigation carried a hand-copied `LAND_RADIUS = 230` with a
 * comment admitting it could not import the real one and asking whoever
 * changed one to remember the other.
 *
 * Nobody remembers. This tree has already shipped three copies of a sprint
 * speed, a stall ring that went stale by 1.5 m and a water level that was 6 cm
 * out, all the same way. The specific failure here is the quiet one: shrink
 * the terrain and forget the copy, and the player's bounds still permit
 * walking out to the old radius — across ground that is no longer there, which
 * reads as standing on the open sea.
 *
 * Deliberately TIGHT. The festival -- ground, tree, park, promenade, bridge
 * and the water -- is composed to fit well inside this, and everything past it
 * is city the visitor never walks to. A wide radius cost frame rate and, worse,
 * made the festival itself look small in frame.
 */
export const CITY_RADIUS = 170
