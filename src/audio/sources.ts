import type { PlaceholderId } from './placeholders'

/**
 * THE SOUND MANIFEST — the single table that says what the world can be heard
 * to do, how far each thing carries, and which bus it lands on.
 *
 * Every `url` is `null` today. We have no licensed recordings yet and will not
 * ship unlicensed ones, so the engine is built to treat a missing file as a
 * normal, silent, error-free state. When a recording is cleared, drop the file
 * into `public/audio/` and fill in its url here — nothing else changes.
 *
 * Distances are metres and match the world scale exactly (1 unit = 1 m).
 * `near` = full volume at or inside this radius. `far` = silent at or beyond it.
 */

/**
 * Four buses, three sliders. `sfx` deliberately has no slider of its own: it
 * follows the ambience slider (see AudioControls), because a visitor who pulls
 * "ambience" down means "quieten the world", and footsteps and fireworks are
 * the world. Keeping it a separate bus still lets us duck or limit it alone.
 */
export type BusId = 'music' | 'ambience' | 'voice' | 'sfx'

export type SourceId =
  // Zone beds — no position, crossfaded by where the avatar is standing.
  | 'bed_veli'
  | 'bed_streets'
  | 'bed_parade'
  | 'bed_beach'
  // Positioned sources.
  | 'dj_stage'
  | 'sea_waves'
  | 'rain_tree_bells'
  | 'rain_tree_chime'
  | 'chenda_drums'
  | 'pappanji_fire'
  | 'vendor_chai'
  | 'vendor_snacks'
  | 'vendor_fish'
  | 'vendor_balloons'
  | 'vendor_trinkets'
  | 'vehicle_scooter'
  | 'vehicle_auto'
  | 'vehicle_car'
  | 'church_bells'
  | 'fishing_nets_creak'
  | 'crowd_murmur'
  | 'crowd_cheer'
  | 'footstep_tar'
  | 'footstep_sand'
  | 'footstep_grass'
  | 'footstep_stone'
  | 'firework_crack'
  | 'firework_boom'

/** Surfaces the ground can be made of, for footsteps. */
export type Surface = 'tar' | 'sand' | 'grass' | 'stone'

export const FOOTSTEP_BY_SURFACE: Readonly<Record<Surface, SourceId>> = {
  tar: 'footstep_tar',
  sand: 'footstep_sand',
  grass: 'footstep_grass',
  stone: 'footstep_stone',
}

export interface SourceDef {
  readonly id: SourceId
  /** `null` until a licensed recording exists. A null url is never an error. */
  readonly url: string | null
  /** Synthesised stand-in used while `url` is null or the file fails to load. */
  readonly placeholder: PlaceholderId | null
  /** Full volume at or inside this radius, in metres. */
  readonly near: number
  /** Inaudible at or beyond this radius, in metres. */
  readonly far: number
  readonly loop: boolean
  readonly bus: BusId
  /** Trim, 0..1, so the table itself balances the mix. */
  readonly gain: number
  /**
   * Beyond this distance only the bass survives: the low-pass cutoff collapses
   * towards `bassHz`. This is how a PA sounds across a town — you hear the kick
   * from the next street, not the vocal.
   */
  readonly bassOnlyBeyond?: number
  readonly bassHz?: number
  /** Pitch-shift with relative velocity (vehicles passing). */
  readonly doppler?: boolean
  /** Position-less bed: distance attenuation is skipped, gain comes from zones. */
  readonly global?: boolean
  /** Heard everywhere regardless of `far` (fireworks reach the whole town). */
  readonly omnipresent?: boolean
  /** How many copies may sound at once; protects the pool from one-shot storms. */
  readonly maxVoices?: number
  /** Why this entry exists, and what recording it is waiting for. */
  readonly note: string
}

/**
 * The table. Order is the spec's order so the two can be diffed by eye.
 *
 * TODO(audio): every `url: null` below is awaiting a licensed recording.
 */
export const SOURCES: Readonly<Record<SourceId, SourceDef>> = {
  // ---- Zone beds -----------------------------------------------------------
  bed_veli: {
    id: 'bed_veli',
    url: null,
    placeholder: null,
    near: 0,
    far: 0,
    loop: true,
    bus: 'ambience',
    gain: 0.5,
    global: true,
    note: 'Veli Ground bed: families, children, clay bells in the tree. AWAITING RECORDING.',
  },
  bed_streets: {
    id: 'bed_streets',
    url: null,
    placeholder: null,
    near: 0,
    far: 0,
    loop: true,
    bus: 'ambience',
    gain: 0.4,
    global: true,
    note: 'Connecting streets bed: footfall, shop chatter, distant scooters. AWAITING RECORDING.',
  },
  bed_parade: {
    id: 'bed_parade',
    url: null,
    // Stands in with the crowd murmur so the Parade Ground is audibly "the
    // crowded one" during development. PLACEHOLDER.
    placeholder: 'crowd_murmur',
    near: 0,
    far: 0,
    loop: true,
    bus: 'ambience',
    gain: 0.45,
    global: true,
    note: 'Parade Ground bed: crowd and the music spill. PLACEHOLDER (crowd_murmur) — awaiting recording.',
  },
  bed_beach: {
    id: 'bed_beach',
    url: null,
    // PLACEHOLDER: synthesised surf so the beach reads as the beach today.
    placeholder: 'sea_wash',
    near: 0,
    far: 0,
    loop: true,
    bus: 'ambience',
    gain: 0.4,
    global: true,
    note: 'Beach bed: waves and wind off the harbour mouth. PLACEHOLDER (sea_wash) — awaiting recording.',
  },

  // ---- Positioned sources --------------------------------------------------
  dj_stage: {
    id: 'dj_stage',
    url: null,
    placeholder: null,
    near: 30,
    far: 250,
    loop: true,
    bus: 'music',
    gain: 0.9,
    // Spec: beyond 100 m only the bass remains.
    bassOnlyBeyond: 100,
    bassHz: 180,
    note: 'Main stage PA at the Parade Ground. AWAITING A LICENSED MUSIC BED (this one needs a sync licence, not just a field recording).',
  },
  sea_waves: {
    id: 'sea_waves',
    url: null,
    placeholder: 'sea_wash', // PLACEHOLDER
    near: 15,
    far: 120,
    loop: true,
    bus: 'ambience',
    gain: 0.75,
    note: 'Surf. Emitted every 20 m along the real shoreline from the survey data, never as one point source. PLACEHOLDER (sea_wash).',
  },
  rain_tree_bells: {
    id: 'rain_tree_bells',
    url: null,
    placeholder: null,
    near: 8,
    far: 40,
    loop: true,
    bus: 'ambience',
    gain: 0.6,
    note: 'The ~150 clay bells and chimes in the Veli Ground rain tree, idling in the breeze. AWAITING RECORDING.',
  },
  rain_tree_chime: {
    id: 'rain_tree_chime',
    url: null,
    placeholder: 'bell', // PLACEHOLDER
    near: 8,
    far: 40,
    loop: false,
    bus: 'ambience',
    gain: 0.5,
    maxVoices: 8,
    note: 'One clay bell struck. Fired in a flurry by pulse() when the light theme changes. PLACEHOLDER (bell).',
  },
  chenda_drums: {
    id: 'chenda_drums',
    url: null,
    placeholder: null,
    near: 10,
    far: 100,
    loop: true,
    bus: 'music',
    gain: 0.85,
    note: 'Chenda melam. Movable: the troupe walks, so the emitter moves with it. AWAITING RECORDING.',
  },
  pappanji_fire: {
    id: 'pappanji_fire',
    url: null,
    placeholder: null,
    near: 20,
    far: 80,
    loop: true,
    bus: 'ambience',
    gain: 0.8,
    note: 'Pappanji burning. Only live after midnight. AWAITING RECORDING.',
  },
  vendor_chai: {
    id: 'vendor_chai',
    url: null,
    placeholder: null,
    near: 3,
    far: 15,
    loop: true,
    bus: 'voice',
    gain: 0.6,
    note: 'Chai stall: kettle, glasses, the call. AWAITING RECORDING.',
  },
  vendor_snacks: {
    id: 'vendor_snacks',
    url: null,
    placeholder: null,
    near: 3,
    far: 15,
    loop: true,
    bus: 'voice',
    gain: 0.6,
    note: 'Fried snacks: oil, tongs, paper. AWAITING RECORDING.',
  },
  vendor_fish: {
    id: 'vendor_fish',
    url: null,
    placeholder: null,
    near: 3,
    far: 15,
    loop: true,
    bus: 'voice',
    gain: 0.6,
    note: 'Fish grill by the nets: ice, haggling, the grill. AWAITING RECORDING.',
  },
  vendor_balloons: {
    id: 'vendor_balloons',
    url: null,
    placeholder: null,
    near: 3,
    far: 15,
    loop: true,
    bus: 'voice',
    gain: 0.5,
    note: 'Balloon and whistle seller. AWAITING RECORDING.',
  },
  vendor_trinkets: {
    id: 'vendor_trinkets',
    url: null,
    placeholder: null,
    near: 3,
    far: 15,
    loop: true,
    bus: 'voice',
    gain: 0.5,
    note: 'Trinket stall: light-up toys, bangles. AWAITING RECORDING.',
  },
  vehicle_scooter: {
    id: 'vehicle_scooter',
    url: null,
    placeholder: null,
    near: 5,
    far: 35,
    loop: true,
    bus: 'sfx',
    gain: 0.7,
    doppler: true,
    note: 'Scooter, attached to a mover. AWAITING RECORDING.',
  },
  vehicle_auto: {
    id: 'vehicle_auto',
    url: null,
    placeholder: null,
    near: 5,
    far: 35,
    loop: true,
    bus: 'sfx',
    gain: 0.7,
    doppler: true,
    note: 'Auto-rickshaw, attached to a mover. AWAITING RECORDING.',
  },
  vehicle_car: {
    id: 'vehicle_car',
    url: null,
    placeholder: null,
    near: 5,
    far: 35,
    loop: true,
    bus: 'sfx',
    gain: 0.6,
    doppler: true,
    note: 'Car / tourist taxi, attached to a mover. AWAITING RECORDING.',
  },
  church_bells: {
    id: 'church_bells',
    url: null,
    placeholder: 'bell', // PLACEHOLDER, pitched down by the engine
    near: 30,
    far: 300,
    loop: false,
    bus: 'sfx',
    gain: 1,
    maxVoices: 4,
    note: 'Santa Cruz Basilica and St Francis at midnight — the longest reach in the world after fireworks. PLACEHOLDER (bell, pitched down).',
  },
  fishing_nets_creak: {
    id: 'fishing_nets_creak',
    url: null,
    placeholder: null,
    near: 5,
    far: 20,
    loop: true,
    bus: 'ambience',
    gain: 0.55,
    note: 'Chinese fishing nets: timber creak, rope, pulley. AWAITING RECORDING.',
  },
  crowd_murmur: {
    id: 'crowd_murmur',
    url: null,
    placeholder: 'crowd_murmur', // PLACEHOLDER
    near: 2,
    far: 18,
    loop: true,
    bus: 'voice',
    gain: 0.55,
    // Several instances, one per cluster of people around the avatar, so an
    // empty lane is silent and a packed ground is a roar.
    maxVoices: 5,
    note: 'Crowd, driven by how many avatars/NPCs stand within 15 m. PLACEHOLDER (crowd_murmur).',
  },
  crowd_cheer: {
    id: 'crowd_cheer',
    url: null,
    placeholder: null,
    near: 5,
    far: 60,
    loop: false,
    bus: 'voice',
    gain: 0.8,
    maxVoices: 6,
    note: 'A cheer. Starts at a point and spreads outward through the crowd. AWAITING RECORDING.',
  },
  footstep_tar: {
    id: 'footstep_tar',
    url: null,
    placeholder: null,
    near: 1,
    far: 12,
    loop: false,
    bus: 'sfx',
    gain: 0.5,
    maxVoices: 6,
    note: 'Footstep on tar road. AWAITING RECORDING.',
  },
  footstep_sand: {
    id: 'footstep_sand',
    url: null,
    placeholder: null,
    near: 1,
    far: 12,
    loop: false,
    bus: 'sfx',
    gain: 0.5,
    maxVoices: 6,
    note: 'Footstep on beach sand. AWAITING RECORDING.',
  },
  footstep_grass: {
    id: 'footstep_grass',
    url: null,
    placeholder: null,
    near: 1,
    far: 12,
    loop: false,
    bus: 'sfx',
    gain: 0.5,
    maxVoices: 6,
    note: 'Footstep on the grass of the grounds. AWAITING RECORDING.',
  },
  footstep_stone: {
    id: 'footstep_stone',
    url: null,
    placeholder: null,
    near: 1,
    far: 12,
    loop: false,
    bus: 'sfx',
    gain: 0.5,
    maxVoices: 6,
    note: 'Footstep on stone paving. AWAITING RECORDING.',
  },
  firework_crack: {
    id: 'firework_crack',
    url: null,
    placeholder: 'firework_boom', // PLACEHOLDER, played dry and bright
    near: 40,
    far: 400,
    loop: false,
    bus: 'sfx',
    gain: 0.9,
    omnipresent: true,
    maxVoices: 8,
    note: 'Close firework: a sharp crack. Scheduled at distance / 343 s. PLACEHOLDER (firework_boom).',
  },
  firework_boom: {
    id: 'firework_boom',
    url: null,
    placeholder: 'firework_boom', // PLACEHOLDER, low-passed with an echo tail
    near: 200,
    far: 4000,
    loop: false,
    bus: 'sfx',
    gain: 0.8,
    omnipresent: true,
    maxVoices: 8,
    note: 'Distant firework: a soft boom with echo off the water and the buildings. PLACEHOLDER (firework_boom).',
  },
}

export const ALL_SOURCE_IDS = Object.keys(SOURCES) as SourceId[]

/** True when nothing will ever be heard from this id — useful in dev overlays. */
export function isSilentSource(id: SourceId): boolean {
  const def = SOURCES[id]
  return def.url === null && def.placeholder === null
}
