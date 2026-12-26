import type { PlaceholderId } from './placeholders'

/**
 * THE SOUND MANIFEST — the single table that says what the world can be heard
 * to do, how far each thing carries, and which bus it lands on.
 *
 * Three states, and the notes below say which each entry is in:
 *
 *   SYNTHESISED   finished: footsteps, breeze, canopy, water. These are
 *                 filtered noise with structure, which is what those sounds
 *                 physically are. Nothing is waiting on them.
 *   PLACEHOLDER   audible, but a stand-in: the crowd, the bells, the firework
 *                 reports, the backwater wash. Replace before launch.
 *   SILENT        `url: null` and `placeholder: null`. No recording, and
 *                 nothing synthesis can honestly fake — a chenda, a vendor's
 *                 call, a scooter. These make NO SOUND AT ALL, on purpose: a
 *                 bad fake would hide the fact that the recording is missing.
 *
 * Every `url` is still `null`. We have no licensed recordings and will not
 * ship unlicensed ones, so the engine treats a missing file as a normal,
 * silent, error-free state. When a recording clears, drop it into
 * `public/audio/` and fill in its url — nothing else changes.
 *
 * Distances are metres and match the world scale exactly (1 unit = 1 m).
 * `near` = full volume at or inside this radius. `far` = silent at or beyond.
 * They are tuned for the COMPOSED site, which is about 300 m across: the tree,
 * the dance floor, the park, the promenade, the bridge and the water. An
 * earlier revision carried Fort Kochi's distances, where the stage was 1.6 km
 * from the tree, and everything was correspondingly too far away to hear.
 */

/**
 * Four buses, three sliders. `sfx` deliberately has no slider of its own: it
 * follows the ambience slider (see AudioControls), because a visitor who pulls
 * "ambience" down means "quieten the world", and footsteps and fireworks are
 * the world. Keeping it a separate bus still lets us duck or limit it alone.
 */
export type BusId = 'music' | 'ambience' | 'voice' | 'sfx'

export type SourceId =
  // The one position-less bed: the air of the place.
  | 'bed_open'
  // Positioned sources.
  | 'dj_stage'
  | 'band_stage'
  | 'sea_waves'
  | 'water_lap'
  | 'flag_flutter'
  | 'rain_tree_bells'
  | 'rain_tree_chime'
  | 'chenda_drums'
  | 'pappanji_fire'
  | 'vendor_chai'
  | 'vendor_snacks'
  | 'vendor_fish'
  | 'vendor_balloons'
  | 'vendor_trinkets'
  | 'boat_music'
  | 'vehicle_scooter'
  | 'vehicle_auto'
  | 'vehicle_car'
  | 'church_bells'
  | 'fishing_nets_creak'
  | 'crowd_murmur'
  | 'crowd_cheer'
  | 'park_children'
  | 'park_swing_creak'
  | 'footstep_tar'
  | 'footstep_sand'
  | 'footstep_grass'
  | 'footstep_stone'
  | 'footstep_wood'
  | 'footstep_pontoon'
  | 'footstep_matting'
  | 'footstep_bridge'
  | 'footstep_water'
  | 'footstep_deck'
  | 'firework_crack'
  | 'firework_boom'

/**
 * Surfaces the ground can be made of, for footsteps.
 *
 * A surface earns its own entry when it sounds NOTHING like its neighbours, so
 * that walking from one onto the other is audible. Four of the eight are here
 * for that reason and each is a structure you can see:
 *
 *   wood     the jetty's fixed timber — planks on piles, 2.4 m of air below
 *   pontoon  the jetty's FLOATING dock — the same timber on sealed floats,
 *            which is a drum with water against its skin, not a plank on a
 *            joist. Stepping off the gangway onto it is a real change and it
 *            used to be silent, because the whole pier reported `wood`.
 *   bridge   the arch bridge's hollow box deck, which answers every step
 *   matting  the park's rubber safety surfacing under the play equipment: the
 *            deadest ground in the world, and reported as grass until now
 *
 * `tar` has no ground anywhere in the composed scene (the street network is not
 * mounted) and is kept for when the streets come back.
 */
export type Surface =
  | 'tar'
  | 'sand'
  | 'grass'
  | 'stone'
  | 'wood'
  | 'pontoon'
  | 'matting'
  | 'bridge'

export const FOOTSTEP_BY_SURFACE: Readonly<Record<Surface, SourceId>> = {
  tar: 'footstep_tar',
  sand: 'footstep_sand',
  grass: 'footstep_grass',
  stone: 'footstep_stone',
  wood: 'footstep_wood',
  pontoon: 'footstep_pontoon',
  matting: 'footstep_matting',
  bridge: 'footstep_bridge',
}

/**
 * What a FOOT can sound like, which is a little more than what the ground is
 * made of. `Surface` is the movement vocabulary — walking speed, slope cost and
 * the terrain coefficients are keyed off it — and two things only matter to the
 * ear, so they live here and not there:
 *
 *   water    wading in the beach's shallows: water round the shin, not a step on sand
 *   deck     walking about a boat you are riding: timber on a hull, not the
 *            grass or sand the map says is under the water there
 *
 * `site.footstepSurfaceAt` is the probe that can name them.
 */
export type StepSurface = Surface | 'water' | 'deck'

export const FOOTSTEP_BY_STEP_SURFACE: Readonly<Record<StepSurface, SourceId>> = {
  ...FOOTSTEP_BY_SURFACE,
  water: 'footstep_water',
  deck: 'footstep_deck',
}

export interface SourceDef {
  readonly id: SourceId
  /** `null` until a licensed recording exists. A null url is never an error. */
  readonly url: string | null
  /** Synthesis or stand-in used while `url` is null or the file fails to load. */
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
 * The table.
 *
 * TODO(audio): every `url: null` below is awaiting a licensed recording. The
 * ones marked SYNTHESISED are the exception — they are finished.
 */
export const SOURCES: Readonly<Record<SourceId, SourceDef>> = {
  // ---- The bed ------------------------------------------------------------
  bed_open: {
    id: 'bed_open',
    url: null,
    placeholder: 'breeze',
    near: 0,
    far: 0,
    loop: true,
    bus: 'ambience',
    gain: 0.34,
    global: true,
    note: 'SYNTHESISED. The air of the place, under everything. Its level is trimmed by zone (see zones.ts): quiet under the canopy where the leaves take over, up on the bridge where you are out over open water. Since 2026-12-25 the whole bed sits 10 dB lower and lifts by up to 4 dB only near the sea (shore.windTrim), so in the middle of the ground it is a faint background.',
  },

  // ---- Positioned sources --------------------------------------------------
  dj_stage: {
    id: 'dj_stage',
    url: null,
    // Not a buffer at all: the PA is a live synth graph on the DJ's beat clock.
    // See djMusic.ts for why this one source is synthesised rather than silent.
    placeholder: null,
    near: 18,
    far: 260,
    loop: true,
    bus: 'music',
    gain: 0.95,
    // The site is ~300 m across: past 45 m you are across the ground from the
    // rig and the kick is most of what is left, which is the real behaviour.
    bassOnlyBeyond: 45,
    bassHz: 150,
    note: 'SYNTHESISED (djMusic.ts), standing in for a licensed music bed — this one needs a sync licence, not a field recording. The near/far/bass numbers here are read by djMusic, so retuning the PA happens in this row.',
  },
  band_stage: {
    id: 'band_stage',
    url: null,
    // Not a buffer: a live synth band on the world clock (stageBand.ts).
    placeholder: null,
    /*
     * THE BAND STAGE (the smaller stage with the singer, drummer, keys and
     * guitar -- not the big DJ stage). 2026-12-25, the owner: "only hearable
     * here". Measured from the deck front: full inside 15 m (the barrier and
     * the first rows), -6 dB per doubling after that, silent by 75 m -- so it
     * never reaches the DJ's ground (~100 m east) or the rain tree (~150 m).
     */
    near: 15,
    far: 75,
    loop: true,
    bus: 'music',
    gain: 0.8,
    bassOnlyBeyond: 40,
    bassHz: 220,
    note: 'SYNTHESISED (stageBand.ts): an original Kerala-fusion live-band loop, 150 s, on the world clock. The near/far numbers here are read by stageBand, so retuning its reach happens in this row.',
  },
  sea_waves: {
    id: 'sea_waves',
    url: null,
    placeholder: 'sea_wash',
    /*
     * PROXIMITY, NOT A BED (2026-12-25, "ocean sound some reduce, in the
     * centre and all; when go nearer, increase"). ONE voice, stood on the
     * nearest point of the sea's waterline and moved as you walk (shore.ts),
     * so this row IS the curve of level against metres from the edge: full
     * inside 8 m, -6 dB per doubling after that, silent by 60 m -- which is
     * short of the rain tree (59 m) and the middle of the ground (77 m). It
     * used to be a dozen voices reaching 110 m that summed to a wash under
     * everything; at the sea wall this is ~6 dB under what they summed to.
     */
    near: 8,
    far: 60,
    loop: true,
    bus: 'ambience',
    gain: 0.44,
    note: 'PLACEHOLDER (sea_wash). The sea and the open backwater. One voice on the nearest point of the waterline (shore.ts), so it is loud on the sea wall and the beach, pans from the water side, and fades out inland. Out on the water it stands on the listener.',
  },
  water_lap: {
    id: 'water_lap',
    url: null,
    placeholder: 'water_lap',
    // Near the water's edge only: one voice on the nearest canal bank
    // (shore.ts), full inside 4 m, faint by 25 m, gone by 40 m.
    near: 4,
    far: 40,
    loop: true,
    bus: 'ambience',
    gain: 0.45,
    note: 'SYNTHESISED. The 26 m channel under the bridge: enclosed water that slaps a bank rather than breaking. One voice on the nearest point of the canal bank (shore.ts), so it is heard at the edge and not across the ground.',
  },
  flag_flutter: {
    id: 'flag_flutter',
    url: null,
    // STAND-IN, and named as one. `breeze` is wind in the open, not wind over
    // cloth: it has the right spectrum and none of the snap. It is here so the
    // flags on the island frame are positioned, attenuated and AUDIBLE rather
    // than being a fourteenth silent emitter nobody notices is silent. The
    // moment a flutter recording exists, this line is the only one that changes.
    placeholder: 'breeze',
    near: 4,
    far: 30,
    loop: true,
    bus: 'ambience',
    // Well under the lapping: a flag you can hear over the water is a sail.
    gain: 0.22,
    note: 'STAND-IN (breeze, trimmed). Bunting and the flags on the Pappanji frame. Wind over cloth is NOT what breeze sounds like -- replace with a recording. Emitted on the island, not along the banks.',
  },
  rain_tree_bells: {
    id: 'rain_tree_bells',
    url: null,
    placeholder: 'canopy',
    near: 12,
    far: 85,
    loop: true,
    bus: 'ambience',
    gain: 0.6,
    note: 'SYNTHESISED (canopy). The crown of the rain tree in the breeze — 69 m of leaves, gusting. The ~150 clay bells are NOT in this loop; they are fired as one-shots from scattered points in the crown.',
  },
  rain_tree_chime: {
    id: 'rain_tree_chime',
    url: null,
    placeholder: 'bell',
    near: 8,
    far: 55,
    loop: false,
    bus: 'ambience',
    gain: 0.4,
    maxVoices: 8,
    note: 'PLACEHOLDER (bell). One clay bell struck. Fired sparsely while you are near the tree, and in a flurry by pulse() when the light theme changes.',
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
    note: 'SILENT. Chenda melam. AWAITING RECORDING — a chenda cannot be synthesised convincingly and a bad fake would be worse than the silence.',
  },
  pappanji_fire: {
    id: 'pappanji_fire',
    url: null,
    placeholder: null,
    near: 20,
    far: 90,
    loop: true,
    bus: 'ambience',
    gain: 0.8,
    note: 'SILENT. Pappanji burning, only after midnight. AWAITING RECORDING. (A large fire is one of the few beds synthesis could take on later; it is not attempted here.)',
  },
  vendor_chai: {
    id: 'vendor_chai',
    url: null,
    placeholder: null,
    near: 3,
    far: 16,
    loop: true,
    bus: 'voice',
    gain: 0.6,
    note: 'SILENT. Chai stall: kettle, glasses, the call. AWAITING RECORDING.',
  },
  vendor_snacks: {
    id: 'vendor_snacks',
    url: null,
    placeholder: null,
    near: 3,
    far: 16,
    loop: true,
    bus: 'voice',
    gain: 0.6,
    note: 'SILENT. Fried snacks: oil, tongs, paper. AWAITING RECORDING.',
  },
  vendor_fish: {
    id: 'vendor_fish',
    url: null,
    placeholder: null,
    near: 3,
    far: 16,
    loop: true,
    bus: 'voice',
    gain: 0.6,
    note: 'SILENT. Fish grill: ice, haggling, the grill. AWAITING RECORDING.',
  },
  vendor_balloons: {
    id: 'vendor_balloons',
    url: null,
    placeholder: null,
    near: 3,
    far: 16,
    loop: true,
    bus: 'voice',
    gain: 0.5,
    note: 'SILENT. Balloon and whistle seller. AWAITING RECORDING.',
  },
  vendor_trinkets: {
    id: 'vendor_trinkets',
    url: null,
    placeholder: null,
    near: 3,
    far: 16,
    loop: true,
    bus: 'voice',
    gain: 0.5,
    note: 'SILENT. Trinket stall: light-up toys, bangles. AWAITING RECORDING.',
  },
  /*
   * THE TOUR BOATS' SOUND SYSTEMS.
   *
   * Every launch and the cruise vessel registers one of these as a MOVING
   * emitter (see audio/movers.ts), so each boat's music pans across the stereo
   * field, dopplers as it passes and goes quiet behind the bank. That is the
   * whole reason this is a positioned loop and not a share of the PA: the thing
   * the client asked for -- "boats with music" -- is a sound that is over
   * THERE, moving, and the engine already does that properly.
   *
   * near/far are tuned for a boat deck rather than a stack: full volume within
   * 9 m (you are alongside it), gone by 120 m, and past 40 m only the bass
   * survives, which is what a party boat across open water actually sounds
   * like. Water carries bass a long way, so `far` is generous for a source
   * this size.
   */
  boat_music: {
    id: 'boat_music',
    url: null,
    placeholder: 'boat_party',
    near: 9,
    far: 120,
    loop: true,
    bus: 'music',
    gain: 0.6,
    bassOnlyBeyond: 40,
    bassHz: 170,
    doppler: true,
    // Several boats are in earshot at once and the pool has a budget; six is
    // enough that a lane sounds busy and few enough that the nearest-and-
    // loudest cull is never fighting the crowd for voices.
    maxVoices: 6,
    note: 'PLACEHOLDER (boat_party), standing in for a licensed track -- a boat sound system needs a sync licence, not a field recording, so this is the last source that will be cleared. Deliberately a dull, distant-sounding loop: it is a tone generator standing where a boat stands, and nobody should mistake it for a record.',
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
    note: 'SILENT, and PARKED: the street network is not mounted, so nothing drives near the festival. AWAITING RECORDING. The Doppler path is kept wired for when traffic returns.',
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
    note: 'SILENT, and PARKED with the traffic. AWAITING RECORDING.',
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
    note: 'SILENT, and PARKED with the traffic. AWAITING RECORDING.',
  },
  church_bells: {
    id: 'church_bells',
    url: null,
    placeholder: 'bell',
    near: 40,
    far: 400,
    loop: false,
    bus: 'sfx',
    gain: 1,
    maxVoices: 4,
    note: 'PLACEHOLDER (bell, pitched down). Midnight. No church is mounted on the composed site, so this only sounds if something calls churchBells().',
  },
  fishing_nets_creak: {
    id: 'fishing_nets_creak',
    url: null,
    placeholder: null,
    near: 5,
    far: 22,
    loop: true,
    bus: 'ambience',
    gain: 0.55,
    note: 'SILENT. Timber creak, rope, pulley. AWAITING RECORDING. Not emitted on the composed site: there are no fishing nets in it.',
  },
  crowd_murmur: {
    id: 'crowd_murmur',
    url: null,
    placeholder: 'crowd_murmur',
    near: 4,
    far: 70,
    loop: true,
    bus: 'voice',
    gain: 0.5,
    // One per knot of people, so an empty lane is silent and the floor roars.
    maxVoices: 6,
    note: 'PLACEHOLDER (crowd_murmur). Several quiet instances at the dance floor, the stall ring and the park rather than one loud loop, so the crowd has a shape you can walk into.',
  },
  crowd_cheer: {
    id: 'crowd_cheer',
    url: null,
    placeholder: null,
    near: 5,
    far: 90,
    loop: false,
    bus: 'voice',
    gain: 0.8,
    maxVoices: 6,
    note: 'SILENT. A cheer, spreading outward through the crowd. AWAITING RECORDING — a crowd cheer is the one crowd sound synthesis cannot carry.',
  },
  park_children: {
    id: 'park_children',
    url: null,
    /*
     * STAND-IN, and named as one. `crowd_murmur` is adults talking in the open:
     * the right FAMILY of sound (human voices, many of them, outdoors) and the
     * wrong register entirely — no shrieks, no laughing, no single voice rising
     * over the rest, and an adult formant. It is here, trimmed well down,
     * because the alternative is a fourteenth `placeholder: null` emitter that
     * is wired, positioned, attenuated and silent, and nobody notices a silent
     * park until they stand in it with their speakers on.
     *
     * The day a children's-play recording clears, this line is the only one
     * that changes, and `parkSounds.ts`'s `standIn` flag flips with it — a test
     * reads this table and asserts the two agree.
     */
    placeholder: 'crowd_murmur',
    // Closer in than the crowd: children are loud but they are small, and a
    // playground you can hear from the bridge is a school sports day.
    near: 6,
    far: 48,
    loop: true,
    bus: 'voice',
    // Half the crowd's trim. It is standing in for the wrong thing; it should
    // not be the loudest thing in the park while it does.
    gain: 0.26,
    maxVoices: 4,
    note: 'STAND-IN (crowd_murmur, trimmed). Children at play in the L-shaped park. Adult voices standing in for children -- replace with a recording. Emitted at the play kit inside the park outline, never as one loop over the whole park.',
  },
  park_swing_creak: {
    id: 'park_swing_creak',
    url: null,
    /*
     * SILENT, and there is nothing honest to put here. A galvanised swing
     * frame squeaks at its pivot: a narrow, pitched, rhythmic metal-on-metal
     * cry locked to the arc of the swing. `fishing_nets_creak` is the nearest
     * thing in the manifest and it is itself silent; filtered noise cannot
     * carry a pitched squeak, and a bad one would hide the fact that the
     * recording is missing, which is how three of these got to be like this.
     */
    placeholder: null,
    near: 3,
    // Shorter than a footstep on the bridge deck. A swing you can hear across
    // the canal is a gate in a gale.
    far: 16,
    loop: true,
    bus: 'ambience',
    gain: 0.4,
    note: 'SILENT. The pivot squeak of the swing frames. AWAITING RECORDING -- a pitched metal squeak locked to the swing arc cannot be synthesised from noise. Positioned on the swings that stand inside the park outline, so it follows them when they move.',
  },
  footstep_tar: {
    id: 'footstep_tar',
    url: null,
    placeholder: 'step_tar',
    near: 1.5,
    far: 14,
    loop: false,
    bus: 'sfx',
    gain: 0.55,
    maxVoices: 6,
    note: 'SYNTHESISED. Metalled road. Unreachable on the composed site (no streets are mounted); kept for when they return.',
  },
  footstep_sand: {
    id: 'footstep_sand',
    url: null,
    placeholder: 'step_sand',
    near: 1.5,
    far: 14,
    loop: false,
    bus: 'sfx',
    gain: 0.5,
    maxVoices: 6,
    note: 'SYNTHESISED. The wetted strip at the water line, which is also where the avatar slows down.',
  },
  footstep_grass: {
    id: 'footstep_grass',
    url: null,
    placeholder: 'step_grass',
    near: 1.5,
    far: 14,
    loop: false,
    bus: 'sfx',
    gain: 0.5,
    maxVoices: 6,
    note: 'SYNTHESISED. The festival ground itself: dry December grass over packed earth. The default surface.',
  },
  footstep_stone: {
    id: 'footstep_stone',
    url: null,
    placeholder: 'step_stone',
    near: 1.5,
    far: 16,
    loop: false,
    bus: 'sfx',
    gain: 0.58,
    maxVoices: 6,
    note: 'SYNTHESISED. The promenade paving.',
  },
  footstep_wood: {
    id: 'footstep_wood',
    url: null,
    placeholder: 'step_wood',
    near: 1.5,
    far: 20,
    loop: false,
    bus: 'sfx',
    gain: 0.62,
    maxVoices: 6,
    note: 'SYNTHESISED. The jetty planks, suspended over water: a hollow, damped knock (filtered noise, no pitched ring).',
  },
  footstep_pontoon: {
    id: 'footstep_pontoon',
    url: null,
    placeholder: 'step_pontoon',
    near: 1.5,
    far: 22,
    loop: false,
    bus: 'sfx',
    gain: 0.64,
    maxVoices: 6,
    note: 'SYNTHESISED. The floating dock at the jetty head: timber over sealed floats with water against them, so it booms lower and longer than the fixed deck and the ring is damped rather than bright.',
  },
  footstep_matting: {
    id: 'footstep_matting',
    url: null,
    placeholder: 'step_matting',
    near: 1.2,
    // The quietest footstep in the world, and the shortest-carrying: rubber
    // crumb absorbs rather than radiates. That is the whole point of it.
    far: 9,
    loop: false,
    bus: 'sfx',
    gain: 0.34,
    maxVoices: 6,
    note: 'SYNTHESISED. Wet-pour rubber safety surfacing under the park play equipment: a dull, dead slap with no grain and no ring.',
  },
  footstep_bridge: {
    id: 'footstep_bridge',
    url: null,
    placeholder: 'step_bridge',
    near: 1.5,
    far: 26,
    loop: false,
    bus: 'sfx',
    gain: 0.7,
    maxVoices: 6,
    note: 'SYNTHESISED. The arch bridge deck and its stairs — a firm tap with a deep, dull hollow under it. Carries further than any other footstep because the deck radiates it.',
  },
  footstep_water: {
    id: 'footstep_water',
    url: null,
    placeholder: 'step_water',
    near: 1.5,
    far: 16,
    loop: false,
    bus: 'sfx',
    gain: 0.5,
    maxVoices: 6,
    note: "SYNTHESISED. Wading in the beach's shallows: a plunge, a spray and a slosh, all shaped noise.",
  },
  footstep_deck: {
    id: 'footstep_deck',
    url: null,
    placeholder: 'step_deck',
    near: 1.5,
    far: 18,
    loop: false,
    bus: 'sfx',
    gain: 0.58,
    maxVoices: 6,
    note: 'SYNTHESISED. Walking about a boat being ridden: timber laid on a hull, a damped knock.',
  },
  firework_crack: {
    id: 'firework_crack',
    url: null,
    placeholder: 'firework_boom',
    near: 40,
    far: 400,
    loop: false,
    bus: 'sfx',
    gain: 0.9,
    omnipresent: true,
    maxVoices: 8,
    note: 'PLACEHOLDER (firework_boom, played dry and bright). Close burst. Scheduled at distance / 343 s.',
  },
  firework_boom: {
    id: 'firework_boom',
    url: null,
    placeholder: 'firework_boom',
    near: 200,
    far: 4000,
    loop: false,
    bus: 'sfx',
    gain: 0.8,
    omnipresent: true,
    maxVoices: 8,
    note: 'PLACEHOLDER (firework_boom, low-passed with an echo tail). Distant burst, off the water.',
  },
}

export const ALL_SOURCE_IDS = Object.keys(SOURCES) as SourceId[]

/** True when nothing will ever be heard from this id — useful in dev overlays. */
export function isSilentSource(id: SourceId): boolean {
  const def = SOURCES[id]
  // The PA is the one source with no buffer that still makes a sound: it is a
  // live synth graph rather than a sample (djMusic.ts).
  if (id === 'dj_stage') return false
  if (id === 'band_stage') return false
  return def.url === null && def.placeholder === null
}
