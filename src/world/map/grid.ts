/**
 * THE MAP GRID. Lettered columns west to east (A, B, ... Z, AA, AB ...) and
 * numbered rows north to south (1, 2, 3 ...), CELL metres square, so a place
 * can be named as "D7".
 *
 * The origin is FIXED, not fitted to the current layout, so that a cell keeps
 * its name when something on the map moves: "move the stage to D7" means the
 * same patch of ground tomorrow as it does today.
 *
 * World metres, x east, z south (north is -z, at the top of the map).
 */

export const CELL = 20

/** North-west corner of cell A1, world metres. */
export const GRID_WEST = -160
export const GRID_NORTH = -300

export const GRID_COLS = 16 // A..P: x -160 .. 160
export const GRID_ROWS = 20 // 1..20: z -300 .. 100

/** 0 -> A, 25 -> Z, 26 -> AA. */
export function columnName(index: number): string {
  let n = Math.floor(index)
  let name = ''
  do {
    name = String.fromCharCode(65 + (n % 26)) + name
    n = Math.floor(n / 26) - 1
  } while (n >= 0)
  return name
}

/** 'A' -> 0, 'Z' -> 25, 'AA' -> 26. -1 when not letters. */
export function columnIndex(name: string): number {
  if (!/^[A-Z]+$/.test(name)) return -1
  let n = 0
  for (const ch of name) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

export type GridCell = {
  readonly col: number
  readonly row: number
  /** e.g. "D7". */
  readonly label: string
}

/** The cell a world point falls in, or null when it is off the grid. */
export function cellAt(x: number, z: number): GridCell | null {
  const col = Math.floor((x - GRID_WEST) / CELL)
  const row = Math.floor((z - GRID_NORTH) / CELL)
  if (col < 0 || row < 0 || col >= GRID_COLS || row >= GRID_ROWS) return null
  return { col, row, label: `${columnName(col)}${row + 1}` }
}

/** Centre of a cell named like "D7", world metres; null when not on the grid. */
export function cellCentre(label: string): readonly [number, number] | null {
  const match = /^([A-Z]+)(\d+)$/.exec(label.trim().toUpperCase())
  if (!match) return null
  const col = columnIndex(match[1])
  const row = Number(match[2]) - 1
  if (col < 0 || row < 0 || col >= GRID_COLS || row >= GRID_ROWS) return null
  return [GRID_WEST + (col + 0.5) * CELL, GRID_NORTH + (row + 0.5) * CELL]
}
