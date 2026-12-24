import { describe, expect, it } from 'vitest'
import {
  CELL, GRID_COLS, GRID_NORTH, GRID_ROWS, GRID_WEST, cellAt, cellCentre, columnIndex, columnName,
} from '../../src/world/map/grid'
import { MAP_LABELS, mapExtent } from '../../src/world/map/labels'
import { BRIDGE, ISLAND_CENTRE, RAIN_TREE } from '../../src/world/marine/composition'
import { STAGE_WORLD } from '../../src/world/stage/site'
import { WATER_METRO_ROOT } from '../../src/world/marine/watermetro/waterMetroSite'
import { fencedLandAt } from '../../src/world/fence/plan'

describe('map grid', () => {
  it('names columns A..Z then AA', () => {
    expect(columnName(0)).toBe('A')
    expect(columnName(3)).toBe('D')
    expect(columnName(25)).toBe('Z')
    expect(columnName(26)).toBe('AA')
    expect(columnName(27)).toBe('AB')
    for (let i = 0; i < 80; i++) expect(columnIndex(columnName(i))).toBe(i)
    expect(columnIndex('d7')).toBe(-1)
  })

  it('maps world x/z to a cell and back', () => {
    // North-west corner is A1; one cell east and two south is B3.
    expect(cellAt(GRID_WEST + 0.1, GRID_NORTH + 0.1)?.label).toBe('A1')
    expect(cellAt(GRID_WEST + CELL + 1, GRID_NORTH + 2 * CELL + 1)?.label).toBe('B3')
    expect(cellAt(GRID_WEST - 1, GRID_NORTH)).toBeNull()
    expect(cellAt(GRID_WEST + GRID_COLS * CELL, GRID_NORTH)).toBeNull()
    expect(cellAt(GRID_WEST, GRID_NORTH + GRID_ROWS * CELL)).toBeNull()
    for (let col = 0; col < GRID_COLS; col++) {
      for (let row = 0; row < GRID_ROWS; row++) {
        const label = `${columnName(col)}${row + 1}`
        const centre = cellCentre(label)
        expect(centre).not.toBeNull()
        expect(cellAt(centre![0], centre![1])?.label).toBe(label)
      }
    }
    expect(cellCentre('d7')).toEqual(cellCentre('D7'))
    expect(cellCentre('nonsense')).toBeNull()
  })

  it('covers everything the map labels', () => {
    for (const label of MAP_LABELS) expect(cellAt(label.x, label.z), label.text).not.toBeNull()
    const e = mapExtent()
    expect(cellAt(e.minX, e.minZ)).not.toBeNull()
    expect(cellAt(e.maxX, e.maxZ)).not.toBeNull()
  })
})

describe('map labels', () => {
  const byId = (id: string) => {
    const label = MAP_LABELS.find((l) => l.id === id)
    if (!label) throw new Error(`no label ${id}`)
    return label
  }

  it('has every main place, once', () => {
    const ids = MAP_LABELS.map((l) => l.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of [
      'land-tree', 'land-party', 'raintree', 'stalls', 'park', 'maidan', 'play', 'promenade', 'jetty',
      'watermetro', 'bridge', 'pappanji', 'stage', 'dj', 'food', 'fence-tree', 'fence-party', 'canal',
    ]) {
      expect(ids).toContain(id)
    }
    expect(ids.some((id) => id.startsWith('club-'))).toBe(true)
    expect(ids.some((id) => id.startsWith('photo-'))).toBe(true)
    for (const l of MAP_LABELS) {
      expect(Number.isFinite(l.x), l.id).toBe(true)
      expect(Number.isFinite(l.z), l.id).toBe(true)
    }
  })

  it('reads positions from the real modules', () => {
    expect([byId('raintree').x, byId('raintree').z]).toEqual([RAIN_TREE[0], RAIN_TREE[1]])
    expect([byId('bridge').x, byId('bridge').z]).toEqual([BRIDGE[0], BRIDGE[1]])
    expect([byId('stage').x, byId('stage').z]).toEqual([STAGE_WORLD[0], STAGE_WORLD[1]])
    expect([byId('island').x, byId('island').z]).toEqual([ISLAND_CENTRE[0], ISLAND_CENTRE[1]])
    // "move pappanji to E7": the island and the figure both label in E7.
    expect(cellAt(byId('island').x, byId('island').z)?.label).toBe('E7')
    expect(cellAt(byId('pappanji').x, byId('pappanji').z)?.label).toBe('E7')
    expect([byId('watermetro').x, byId('watermetro').z]).toEqual([WATER_METRO_ROOT[0], WATER_METRO_ROOT[1]])
  })

  it('puts each land name on its own land', () => {
    const tree = byId('land-tree')
    const party = byId('land-party')
    expect(fencedLandAt(tree.x, tree.z)).toBe('treeSide')
    expect(fencedLandAt(party.x, party.z)).toBe('partySide')
    // Party Side is north of the canal (smaller z), Tree Side south.
    expect(party.z).toBeLessThan(tree.z)
  })
})
