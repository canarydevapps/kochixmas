/**
 * Marine Drive, Ernakulam, Kochi -- the surveyed festival site.
 *
 * Every coordinate here is REAL, projected from OpenStreetMap onto a local
 * tangent plane: 1 unit = 1 metre, +x is east, +z is SOUTH, y = 0 is ground.
 * The origin is the centre of Marine Drive Ground, OSM way/134065715.
 *
 *   origin  9.981824 N, 76.274468 E
 *
 * This file is the single source of truth for where things are. Modules take
 * these shapes as PROPS and never hardcode positions of their own: a module
 * written against an assumed frame compiles, runs, throws nothing, and renders
 * a kilometre off camera. That has happened twice on this project.
 *
 * Map data (c) OpenStreetMap contributors, ODbL.
 */

/** The projection origin, for anyone who needs to go back to lat/lon. */
export const MARINE_ORIGIN = { lat: 9.981824, lon: 76.274468 } as const

/** Metres per degree at this latitude, for the same reason. */
export const MARINE_SCALE = { perLon: 109634.9, perLat: 110574 } as const

/** The festival ground itself. OSM way/134065715. */
export const MARINE_DRIVE_GROUND: readonly (readonly [number, number])[] =
  [[-16.72, -107.42], [-76.5, -80.59], [-23.69, 23.34], [38.72, 151.56], [94.65, 120.82], [-16.72, -107.42]]

/**
 * Rainbow Hanging Bridge, OSM way/798506492, tagged bridge:structure=arch.
 *
 * NOTE: OSM maps this as an AREA, not a line -- the five nodes are a closed
 * footprint, so an end-to-end distance across them is zero. The span below
 * comes from the separate walking line, way/180345777, which is the real
 * deck centreline.
 */
export const RAINBOW_BRIDGE = {
  /** The deck centreline, shore to shore. */
  deck: [[71.27, 226.28], [68.11, 219.96], [59.63, 203.11]] as readonly (readonly [number, number])[],
  /** Mapped footprint of the structure. */
  footprint: [[52.75, 201.65], [67.74, 229.41], [78.33, 224.44], [69.8, 194.94], [52.75, 201.65]] as readonly (readonly [number, number])[],
  /** Metres between abutments, measured along the deck line. */
  span: 25.9,
  /** Deck bearing in radians, three.js convention (0 = -z = north). */
  yaw: -0.4655,
  centre: [65.45, 214.69] as readonly [number, number],
} as const

/**
 * The open backwaters: Vembanad lagoon, OSM relation/8492960
 * (natural=water, water=lagoon, tidal=yes), clipped to a 900 m working box.
 *
 * This is a MULTIPOLYGON. Its 30 outer member ways carry no tags of their
 * own, which is exactly why an earlier scan of way-level tags missed it and
 * picked up the canal below instead. Two agents caught that independently.
 * Nearest shoreline point to the festival ground: 161 m.
 */
export const BACKWATERS: readonly (readonly (readonly [number, number])[])[] = [
  [[-513.14, -900], [-511.52, -896.56], [-379.19, -645.5], [-382.43, -639.32], [-319.6, -512.07], [-300.32, -475.19], [-243.59, -372.92], [-194.39, -274.35], [-187.26, -263.46], [27.87, 158.47], [53.48, 208.7], [56.25, 214.03], [61.44, 222.62], [85.57, 280.44], [249.9, 629.07], [361.45, 900], [-900, 900], [-900, -900]],
]

/**
 * The canal the Rainbow Bridge actually crosses, OSM way/755937128
 * (natural=water, water=canal). Mean width 11.3 m -- a ribbon, not a basin.
 * Kept separate from the lagoon because they are different bodies of water
 * and conflating them put a 260 m "basin" in the brief that does not exist.
 */
export const CANAL: readonly (readonly [number, number])[] =
  [[184.06, -321.44], [192.17, -324.39], [211.15, -268.66], [226.29, -223.51], [248.43, -162.16], [262.08, -120.49], [280.9, -67.24], [288.22, -46.08], [291.06, -38.3], [294.38, -39.45], [311.87, 19.25], [286.9, 27.3], [285.89, 30.33], [241.11, 75.64], [219.63, 96.48], [188.17, 130.88], [170.68, 148.24], [169.35, 149.56], [173.01, 157.34], [109.42, 200.33], [73.96, 218.2], [72.29, 216.21], [60.8, 221], [61.44, 222.62], [56.25, 214.03], [53.48, 208.7], [55.31, 209.43], [75.79, 199.84], [123.07, 176.69], [151.7, 154.03], [174.18, 128.73], [209.64, 90.69], [232.28, 67.04], [256.43, 42.41], [279.57, 19.75], [278.07, 12.31], [271.91, -5.23], [268.91, -14.49], [269.75, -18.95], [272.9, -26.39], [276.4, -32.34], [280.06, -34], [281.73, -34.83], [282.59, -41.28], [278.51, -51.15], [273.17, -65.47], [264.61, -88.38], [255.21, -117.39], [238.3, -166.71], [231.67, -188.89], [224.48, -210.63], [216.88, -230.78], [202.93, -271.11], [184.06, -321.44]]

/** Marine Drive Walkway: six OSM ways chained end to end, 838 m. */
export const WALKWAY_PATH: readonly (readonly [number, number])[] =
  [[71.27, 226.28], [143.04, 369.96], [200.77, 494.21], [246.46, 586.71], [272.66, 640], [295.86, 690.95], [335.34, 791.48], [348.26, 820.81], [395.63, 937.96], [418.07, 988.43]]

/** Tourist Boat Jetty, OSM way/798506493. Centreline from a PCA of its outline. */
export const TOURIST_JETTY = {
  line: [[-1.6, 162.2], [17.1, 204.5]] as readonly (readonly [number, number])[],
  length: 46.2,
  halfWidth: 29.8,
  outline: [[27.87, 158.47], [39.86, 182.38], [22.69, 190.72], [26.51, 199.82], [24.51, 200.44], [20.1, 191.89], [13.46, 195.41], [17.37, 202.99], [15.7, 204.16], [11.62, 196.6], [3.66, 199.75], [7.74, 208.63], [6.13, 209.26], [-1.94, 193.43], [-0.31, 192.96], [2.24, 197.33], [7.25, 194.78], [4.96, 190.32], [6.24, 189.52], [8.39, 193.94], [13.16, 191.59], [10.81, 187.19], [12.44, 186.41], [14.63, 190.64], [21.72, 187.38], [12.25, 168.8], [5.77, 171.64], [7.87, 176.56], [6.33, 177.53], [3.68, 172.82], [-1.01, 174.6], [1.44, 180.05], [-0.15, 180.49], [-2.87, 175.27], [-7.7, 178.01], [-6.07, 181.98], [-7.32, 182.89], [-14.58, 168.65], [-12.76, 167.77], [-8.09, 175.5], [-0.84, 171.32], [-4.99, 164.24], [-2.81, 162.95], [1.63, 170.44], [8.16, 167.7], [3.65, 160], [5.92, 158.93], [10.37, 166.24], [27.87, 158.47]] as readonly (readonly [number, number])[],
} as const

/**
 * Lanes the passenger boats run, drawn to pass under the bridge and out into
 * the open basin. These are NOT surveyed -- OSM has no boat routes here -- so
 * they are declared rather than blended in with the real geometry above.
 */
export const BOAT_ROUTES: readonly (readonly (readonly [number, number])[])[] = [
  [[64, 250], [70, 205], [95, 150], [130, 80], [160, 0], [180, -90], [200, -180], [215, -270]],
  [[40, 240], [80, 190], [140, 120], [195, 30], [235, -70], [262, -175], [280, -280]],
]
