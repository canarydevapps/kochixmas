/**
 * Real Fort Kochi shopfronts, at their real positions.
 *
 * Every entry below is an actual business taken from
 * `data/fort-kochi-layout.json`'s `pois` (OpenStreetMap, ODbL — the UI must
 * show "© OpenStreetMap contributors"), filtered to the 63 that sit within
 * 95 m of the real Parade Ground outline and are the kind of place that has a
 * visible front: shops, restaurants, cafés, bars, guest houses and hotels.
 * Schools, clinics and places of worship are left to the city agent.
 *
 * `yaw` is not invented either: for each POI the nearest point on the real
 * road network was found and the frontage turned to face it, so the boards
 * look at Parade Road, Ridsdale Road, Napier Street or Church Road the way
 * they actually do.
 *
 * WHAT THIS BUILDS is a *frontage*, not a building: a painted plinth, a wall
 * panel, a shutter or doorway, a corrugated awning, a painted board and a tube
 * light, about 400 mm deep. It is meant to be laid against the city agent's
 * building walls, which is why it takes an `inset`.
 *
 * NAMES ARE PLAIN TEXT ONLY. No logo, wordmark, colourway or brand styling is
 * reproduced for any of these businesses — a painted board with the name on it
 * is all that ever appears, and the second line is the generic trade word, in
 * Malayalam for some and English for others, which is what the street looks
 * like.
 */

import {
  BoxGeometry,
  Color,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Vector3,
} from 'three'
import { createRng } from '../layout'
import {
  buildSignAtlas,
  createSignMesh,
  SIGN_CAPACITY,
  type SignBoard,
  type SignRequest,
} from './signAtlas'

export type ShopfrontPoi = {
  name: string
  /** OSM `shop:*`, `amenity:*` or `tourism:*` key. */
  kind: string
  x: number
  z: number
  /** Y rotation so the frontage's +Z faces the nearest real road. */
  yaw: number
}

/** name, kind, x, z, yaw — kept as a tuple table so 63 rows stay readable. */
const POI_TABLE: readonly (readonly [string, string, number, number, number])[] = [
  ['The Spencer Home', 'tourism:guest_house', -32, 76.8, 2.802],
  ['YWCA', 'tourism:guest_house', 47.4, 43.5, -1.987],
  ['Lila', 'amenity:cafe', 86.5, -44.7, -1.969],
  ['Bernard Bungalow', 'tourism:hotel', -72.7, 65.5, 2.811],
  ['Delight Home Stay', 'tourism:guest_house', 37.3, 71, -1.987],
  ["Farmer's Café", 'amenity:cafe', 98.2, -65.6, -1.965],
  ['Anokhi', 'shop:clothes', -59.5, 80.4, 1.217],
  ['Cinnamon', 'amenity:restaurant', 69.1, 28.8, -1.987],
  ['The Malabar Junction', 'amenity:restaurant', -116.5, 61.3, -1.977],
  ['Divine', 'amenity:bar', -103.1, 68.7, 2.811],
  ['Chiramel Residency', 'tourism:hotel', -66, 86.2, 1.217],
  ["The Lilly's Stories", 'amenity:cafe', -65.1, 92.2, 1.217],
  ['David Hall', 'tourism:gallery', -104.7, -23.7, 0.821],
  ['Tribes India', 'shop:yes', 112.3, -98.2, -0.246],
  ['Lillys Inn', 'tourism:guest_house', -70.8, 99, 1.217],
  ['Vasco Homestay', 'tourism:guest_house', 110, -106.4, -1.955],
  ['Idiom Booksellers', 'shop:books', 120.7, -95.9, -0.246],
  ['Pandhal Cafe & Deli', 'amenity:cafe', -113.8, -34.3, 2.696],
  ['Tradition', 'shop:clothes', -144.3, 67.8, 1.165],
  ['Fort Paragon', 'amenity:restaurant', -88.9, -67.8, -0.446],
  ['Rasoi', 'amenity:restaurant', 114, -118, -1.955],
  ['Berlin Waffle', 'shop:pastry', 140.9, -59.3, -1.86],
  ['Leelu Cooking & Home Stay', 'tourism:guest_house', 112.6, 10.8, -1.902],
  ['Be Beautiful', 'shop:beauty', 133.3, -32.9, -1.86],
  ['Francis', 'amenity:bar', 141.2, -50.9, -1.86],
  ['Flavour Cooking Class', 'amenity:restaurant', 131.5, -28.1, -1.86],
  ['Tharavadu Guest House', 'tourism:guest_house', 144, -55.4, -1.86],
  ['Shalom Fashion', 'shop:clothes', 143.8, -88.8, 0.014],
  ['East Indies', 'amenity:restaurant', -167.2, 30.7, 2.705],
  ['Hotel Arches', 'tourism:hotel', 117.1, -124.9, -1.955],
  ['via Kochi design shop', 'shop:clothes', -73.7, 120, 1.217],
  ['Niyati', 'tourism:hotel', 142.3, -39.7, -1.86],
  ['Sithara Homestay', 'tourism:guest_house', -39.9, 133.8, -0.336],
  ['Ayurveda Massage', 'shop:massage', 89.7, 80.2, -1.875],
  ['Coriander Veg Restaurant', 'amenity:restaurant', -152.5, 80.1, 1.165],
  ['Taj Antiques & Handicrafts', 'shop:gift', 149.4, -79.9, -3.127],
  ['Eighth Bastion', 'tourism:hotel', -170.5, 44.5, -1.912],
  ['Bhat Arts And Craft', 'shop:clothes', 148.7, -89, 0.014],
  ['Via Kochi', 'shop:clothes', 152.6, -79.5, -3.127],
  ['Fabindia', 'shop:clothes', 135.6, -11.4, 1.182],
  ['Fort Kochi Beach Inn', 'tourism:hotel', -157.5, 83.7, 1.165],
  ['Eden', 'shop:clothes', 156.1, -79, -3.127],
  ['House Of Yesudas', 'tourism:guest_house', 156.1, -89.2, 0.014],
  ["L'Atelier des Souvenirs", 'shop:gift', 158.5, -79.1, -3.127],
  ['Indian Musical Instrument', 'shop:musical_instrument', 160.7, -79, -3.127],
  ['Ray Ethnic', 'shop:clothes', 162.4, -78.8, -3.127],
  ['Bunk House Rooms & Dorm', 'tourism:hostel', 138.4, 4.6, 1.182],
  ['Chez Teapot', 'amenity:cafe', 157.6, -38.8, 1.182],
  ['Idha', 'tourism:gallery', 155.7, -31.2, 1.182],
  ['Port Rosa', 'amenity:restaurant', 147.4, -11, 1.182],
  ['Beechboro', 'tourism:guest_house', -142.1, 110.1, -1.859],
  ["Rina's Hair & Beauty Saloon", 'shop:hairdresser', 135.5, 17.4, 1.182],
  ['Park Avenue', 'tourism:hotel', 166.8, -74.1, 1.285],
  ['Ayur Sana', 'shop:massage', 167, -77.9, -3.127],
  ['Le Té', 'amenity:cafe', 169.7, -64.6, 1.285],
  ['Kerala Cafe', 'amenity:cafe', 126.2, -144.9, -1.955],
  ['The Zen Garden', 'amenity:restaurant', -183.6, -1.3, 1.354],
  ['Kochi Kapital Kafe', 'amenity:cafe', 171.2, -72.1, 1.285],
  ['Raintree Lodge', 'tourism:hotel', 119.7, 66.1, 1.282],
  ['Tourist Information Center', 'shop:travel_agency', 169.1, -93.2, 0.014],
  ['Destination Tours', 'shop:travel_agency', 172.4, -77.8, 1.285],
  ['Loafers Corner Cafe', 'amenity:cafe', 174.2, -95.1, 1.126],
  ['The Shop', 'shop:clothes', -145.9, 122.8, -1.859],
]

/** The 63 real frontages around the Parade Ground, nearest the ground first. */
export const FORT_KOCHI_SHOPFRONTS: readonly ShopfrontPoi[] = POI_TABLE.map(
  ([name, kind, x, z, yaw]) => ({ name, kind, x, z, yaw }),
)

/**
 * The trade word painted under the name. Malayalam where a Fort Kochi board
 * would carry Malayalam — groceries, tea, textiles, medicals, jewellery — and
 * English where it would carry English, which is most of the tourist trade.
 */
const TRADE_WORDS: Record<string, readonly [string, string]> = {
  'shop:clothes': ['തുണിക്കട', 'TEXTILES'],
  'shop:gift': ['കരകൗശലം', 'HANDICRAFTS'],
  'shop:books': ['പുസ്തകശാല', 'BOOKS'],
  'shop:pastry': ['ബേക്കറി', 'BAKERY'],
  'shop:beauty': ['ബ്യൂട്ടി പാർലർ', 'BEAUTY PARLOUR'],
  'shop:hairdresser': ['ബാർബർ', 'HAIR SALON'],
  'shop:massage': ['ആയുർവേദം', 'AYURVEDA'],
  'shop:travel_agency': ['ടൂർസ്', 'TOURS & TRAVELS'],
  'shop:musical_instrument': ['സംഗീത ഉപകരണങ്ങൾ', 'MUSIC'],
  'shop:jewelry': ['ജ്വല്ലറി', 'JEWELLERY'],
  'shop:convenience': ['പലചരക്ക്', 'STORES'],
  'shop:yes': ['കട', 'SHOP'],
  'amenity:restaurant': ['ഹോട്ടൽ', 'RESTAURANT'],
  'amenity:cafe': ['ചായക്കട', 'CAFE'],
  'amenity:bar': ['ബാർ', 'BAR'],
  'amenity:fast_food': ['ഫാസ്റ്റ് ഫുഡ്', 'FAST FOOD'],
  'amenity:pharmacy': ['മെഡിക്കൽസ്', 'MEDICALS'],
  'amenity:ice_cream': ['ഐസ്ക്രീം', 'ICE CREAM'],
  'tourism:hotel': ['ഹോട്ടൽ', 'HOTEL'],
  'tourism:guest_house': ['ഹോം സ്റ്റേ', 'HOME STAY'],
  'tourism:hostel': ['ഹോസ്റ്റൽ', 'HOSTEL'],
  'tourism:gallery': ['ആർട്ട് ഗാലറി', 'ART GALLERY'],
}

/** Enamel colours real boards are painted in. */
const BOARD_COLORS = [
  '#1f4ea8',
  '#0f6b3c',
  '#b3281f',
  '#f0c419',
  '#f4f1e6',
  '#1b2a44',
  '#d4621c',
] as const
const INK_FOR_BOARD: Record<string, string> = {
  '#1f4ea8': '#f7f3e4',
  '#0f6b3c': '#f7f3e4',
  '#b3281f': '#f7e9c6',
  '#f0c419': '#1c1a14',
  '#f4f1e6': '#1d3d7a',
  '#1b2a44': '#e8c55a',
  '#d4621c': '#1c1510',
}

/** Lime-wash and distemper, which is what these walls are actually finished in. */
const WALL_COLORS = [
  '#d9cdb4',
  '#c9b79a',
  '#e3dcc9',
  '#b8a98f',
  '#cdbfa6',
  '#dcc9a8',
  '#9fb0a6',
] as const

/** Corrugated-sheet and tarpaulin awnings. */
const AWNING_COLORS = ['#3d6a8f', '#8a5a3a', '#4a6b4a', '#7a3a3a', '#5a5f66'] as const

export type ShopfrontsOptions = {
  /** How many of the 63 to build, nearest the ground first. */
  maxCount?: number
  /** Pushed back along its own facing, to sit against a building wall. */
  inset?: number
  seed?: number
  /** Override the POI list — pass the full `pois` array if another agent has it. */
  pois?: readonly ShopfrontPoi[]
}

export type Shopfronts = {
  group: Group
  /** @param night 0 = day, 1 = night. */
  update: (night: number, time: number) => void
  dispose: () => void
}

/**
 * Build the frontages. Six draw calls for the whole street whatever the count:
 * walls, shutters and windows, awnings, goods, tube lights, painted boards.
 * The board count is capped by the sign atlas, so a caller handing in a much
 * longer POI list gets the first `SIGN_CAPACITY` frontages, not a texture per
 * shop.
 */
export function createShopfronts(options: ShopfrontsOptions = {}): Shopfronts {
  const pois = (options.pois ?? FORT_KOCHI_SHOPFRONTS).slice(
    0,
    Math.min(options.maxCount ?? FORT_KOCHI_SHOPFRONTS.length, SIGN_CAPACITY),
  )
  const inset = options.inset ?? 0
  const rng = createRng(options.seed ?? 76240)

  const signRequests: SignRequest[] = []
  const boards: SignBoard[] = []

  const group = new Group()
  group.name = 'shopfronts'

  const count = pois.length
  const wallGeometry = new BoxGeometry(1, 1, 1)
  const walls = new InstancedMesh(
    wallGeometry,
    new MeshStandardMaterial({ roughness: 0.95 }),
    count,
  )
  const shutters = new InstancedMesh(
    wallGeometry,
    new MeshStandardMaterial({ roughness: 0.7, metalness: 0.3 }),
    count * 2,
  )
  const awnings = new InstancedMesh(
    wallGeometry,
    new MeshStandardMaterial({ roughness: 0.85 }),
    count,
  )
  const goods = new InstancedMesh(
    wallGeometry,
    new MeshStandardMaterial({ roughness: 0.9 }),
    count * 3,
  )
  const tubeMaterial = new MeshBasicMaterial({ toneMapped: false })
  const tubes = new InstancedMesh(new PlaneGeometry(1, 0.07), tubeMaterial, count)

  for (const mesh of [walls, shutters, awnings, goods]) {
    mesh.instanceColor = new InstancedBufferAttribute(
      new Float32Array(mesh.count * 3).fill(1),
      3,
    )
    mesh.castShadow = true
    mesh.receiveShadow = true
  }
  tubes.instanceColor = new InstancedBufferAttribute(
    new Float32Array(tubes.count * 3).fill(1),
    3,
  )

  const dummy = new Object3D()
  const colour = new Color()
  const forward = new Vector3()

  let shutterCursor = 0
  let goodsCursor = 0

  pois.forEach((poi, i) => {
    const width = 4.6 + rng() * 3.2
    const height = 3.4 + rng() * 1.1
    const depth = 0.42
    forward.set(Math.sin(poi.yaw), 0, Math.cos(poi.yaw))

    // Everything is measured from the frontage plane, pushed back by `inset`
    // so the panel can be laid flat against a wall the city agent put there.
    const baseX = poi.x - forward.x * inset
    const baseZ = poi.z - forward.z * inset

    // --- wall panel ---
    dummy.position.set(baseX, height / 2, baseZ)
    dummy.rotation.set(0, poi.yaw, 0)
    dummy.scale.set(width, height, depth)
    dummy.updateMatrix()
    walls.setMatrixAt(i, dummy.matrix)
    colour.set(WALL_COLORS[Math.floor(rng() * WALL_COLORS.length)])
    walls.setColorAt(i, colour)

    // --- shutter or doorway, plus a glazed band beside it ---
    const shutterWidth = width * (0.42 + rng() * 0.2)
    const shutterHeight = 2.5
    dummy.position.set(
      baseX + forward.x * (depth / 2 + 0.03),
      shutterHeight / 2,
      baseZ + forward.z * (depth / 2 + 0.03),
    )
    dummy.rotation.set(0, poi.yaw, 0)
    dummy.scale.set(shutterWidth, shutterHeight, 0.07)
    dummy.updateMatrix()
    shutters.setMatrixAt(shutterCursor, dummy.matrix)
    colour.set(rng() > 0.5 ? '#5a5f66' : '#2f3a44')
    shutters.setColorAt(shutterCursor, colour)
    shutterCursor++

    // Window to one side of the door.
    const side = rng() > 0.5 ? 1 : -1
    const offsetAlong = side * (shutterWidth / 2 + (width - shutterWidth) / 4)
    dummy.position.set(
      baseX + forward.x * (depth / 2 + 0.02) + Math.cos(poi.yaw) * offsetAlong,
      1.75,
      baseZ + forward.z * (depth / 2 + 0.02) - Math.sin(poi.yaw) * offsetAlong,
    )
    dummy.rotation.set(0, poi.yaw, 0)
    dummy.scale.set((width - shutterWidth) * 0.42, 1.5, 0.06)
    dummy.updateMatrix()
    shutters.setMatrixAt(shutterCursor, dummy.matrix)
    colour.set('#16222c')
    shutters.setColorAt(shutterCursor, colour)
    shutterCursor++

    // --- awning: a corrugated sheet sloping out over the pavement ---
    const awningDepth = 1.1 + rng() * 0.6
    dummy.position.set(
      baseX + forward.x * (depth / 2 + awningDepth / 2),
      2.85,
      baseZ + forward.z * (depth / 2 + awningDepth / 2),
    )
    dummy.rotation.set(0, poi.yaw, 0)
    dummy.rotateX(0.22)
    dummy.scale.set(width * 0.96, 0.05, awningDepth)
    dummy.updateMatrix()
    awnings.setMatrixAt(i, dummy.matrix)
    colour.set(AWNING_COLORS[Math.floor(rng() * AWNING_COLORS.length)])
    awnings.setColorAt(i, colour)

    // --- painted board above the awning ---
    const board = BOARD_COLORS[Math.floor(rng() * BOARD_COLORS.length)]
    const trade = TRADE_WORDS[poi.kind]
    // Half the boards lead in Malayalam and half in English, which is the mix
    // you actually see walking from Princess Street to the Parade Ground.
    const malayalamFirst = rng() > 0.5 && trade !== undefined
    signRequests.push({
      line1: malayalamFirst && trade ? trade[0] : poi.name,
      line2: trade ? (malayalamFirst ? poi.name : trade[1]) : undefined,
      board,
      ink: INK_FOR_BOARD[board] ?? '#f7f3e4',
    })
    const boardWidth = width * 0.82
    boards.push({
      sign: i,
      position: [
        baseX + forward.x * (depth / 2 + 0.06),
        3.05 + (height - 3.4) * 0.5,
        baseZ + forward.z * (depth / 2 + 0.06),
      ],
      yaw: poi.yaw,
      width: boardWidth,
      glow: 0.45 + rng() * 0.55,
    })

    // --- tube light washing the board ---
    dummy.position.set(
      baseX + forward.x * (depth / 2 + 0.3),
      2.95 + (height - 3.4) * 0.5 - boardWidth / 8,
      baseZ + forward.z * (depth / 2 + 0.3),
    )
    dummy.rotation.set(0, poi.yaw, 0)
    dummy.scale.set(boardWidth * 0.85, 1, 1)
    dummy.updateMatrix()
    tubes.setMatrixAt(i, dummy.matrix)

    // --- goods stacked out front ---
    const crates = 1 + Math.floor(rng() * 3)
    for (let c = 0; c < crates && goodsCursor < goods.count; c++) {
      const along = (rng() - 0.5) * width * 0.8
      const out = depth / 2 + 0.6 + rng() * 0.5
      const size = 0.32 + rng() * 0.3
      dummy.position.set(
        baseX + forward.x * out + Math.cos(poi.yaw) * along,
        size / 2,
        baseZ + forward.z * out - Math.sin(poi.yaw) * along,
      )
      dummy.rotation.set(0, poi.yaw + (rng() - 0.5) * 0.8, 0)
      dummy.scale.set(size * 1.4, size, size)
      dummy.updateMatrix()
      goods.setMatrixAt(goodsCursor, dummy.matrix)
      colour.setHSL(rng(), 0.45, 0.42)
      goods.setColorAt(goodsCursor, colour)
      goodsCursor++
    }
  })

  shutters.count = shutterCursor
  goods.count = goodsCursor
  for (const mesh of [walls, shutters, awnings, goods, tubes]) {
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }

  const atlas = buildSignAtlas(signRequests)
  const signs = createSignMesh(atlas, boards)

  group.add(walls, shutters, awnings, goods, tubes, signs.mesh)

  const tubeColor = new Color()

  return {
    group,
    update(night, time) {
      signs.update(night, time)
      // Tube lights are emissive geometry, never a real light: 63 point lights
      // would be 63 forward passes over the street.
      const level = 0.12 + 1.5 * night
      tubeColor.setRGB(level * 0.95, level, level * 1.05)
      if (tubes.instanceColor) {
        for (let i = 0; i < tubes.count; i++) tubes.setColorAt(i, tubeColor)
        tubes.instanceColor.needsUpdate = true
      }
    },
    dispose() {
      wallGeometry.dispose()
      tubes.geometry.dispose()
      walls.material.dispose()
      shutters.material.dispose()
      awnings.material.dispose()
      goods.material.dispose()
      tubeMaterial.dispose()
      signs.dispose()
      atlas.dispose()
    },
  }
}
