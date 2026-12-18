# MEGA COOK: canarymas polish pass

Living plan and log for the "Christmas experience" polish pass. Future sessions:
read this, then `README.md` (the project's own, very thorough, reference).

## 0. Final report (2026-12-18)

Branch `polish/mega-cook`, 26 commits on top of upstream `9f67ebc` (this report included). Not pushed.
Everything below was checked in Chrome unless marked otherwise. Test machine: Intel
UHD integrated GPU laptop, Chrome 159, mains power.

### What changed

**Performance (no visual change)**
- Water rebuilt every second because of an inline array prop (`6cc3b1f`): 1.7 → 16.7 FPS.
- Countdown tick no longer re-renders the 3D world (`4b87d0b`): 16.7 → 21.3 FPS,
  frames > 100 ms per 30 s 52 → 4.
- Camera-collision raycast skips instanced meshes (`a8470b9`): controller 13.8 → < 0.3 ms.
- Light count constant across dusk, so no scene-wide shader recompile at sunset (`7b983a8`).
- Pappanji fire/smoke not drawn before ignition (`7b283c8`); empty player slots hidden and
  static park bulbs uploaded once (`2b69707`): in world ~22.7 → 24.7 FPS.
- Touch devices: DPR capped at 1.5, no shadow pass (`4955905`). Not measured on a phone.

**Visual bugs**
- Sea z-fighting through the land as horizontal streaks (`7bb6602`).
- White blob at the DJ rig from sub-pixel additive LEDs (`8293a82`).
- Hard sky band along the top edge: SkyDome matched to fog, by measured pixels (`5fbd813`).
- A stall board said HAPPY NEW YEAR 2026 (`1cad83c`).

**Kerala Christmas**
- A nakshatram paper star at every market stall, 2 draw calls, no lights (`ad0834b`).

**Interface (owner-approved mock, screenshots 32 → 33 → 34)**
- In world: 8 controls → 4 clusters + a hint that goes on the first step (`d88325a`).
- Mic consent on the first Talk tap; hearing others starts from the Enter click.
  Verified with the room server running (36).
- Overlaps fixed on phones and desktop (`1ac3b9c`, `5dfaa09`); thumbstick clear of the
  OSM credit (`8385b5d`); photo mode hides all chrome but the OSM credit (`ab27bc5`).
- Loading shell paints at once (`4955905`, screenshot 37).

**Accessibility and touch**
- Strobes capped at 3 flashes a second (WCAG 2.3.1), off with reduced motion (`ab081be`).
  Simulated: max flashes in any second 9 → 3 at 132 BPM.
- Canvas `touch-action: none` actually applied (an inline `auto` overrode it), double-tap
  zoom off on buttons, reduced-motion photo flash (`14181ae`). Touch not tested on a device.

### Measured performance (night, `?hour=22`)

| | Start (`9f67ebc`) | Best measured |
|---|---|---|
| Overview | 1.7 FPS | 21–26 FPS |
| In world | n/a (page unusable) | 20–25 FPS |

**In-world regression: found and fixed (2026-12-18, after the merge).**
Earlier "20.0 vs 17.4 FPS" readings were partly an artefact: measurements left running in
the page between tool calls get throttled. Only readings awaited inside one call are valid.
Re-measured properly (awaited, same window, side worktree with its own Vite `cacheDir`):

| Build | In world, night |
|---|---|
| `2b69707` (before late polish work) | 27.3 FPS |
| `3b9e54a` (all polish work, pre-merge) | 26.8 FPS (polish costs ~0.5: sky dome + stars) |
| `dcbe34d` / `e54d75a` (after upstream `166b899`) | 24.0 FPS |
| `main` + terrain draw-order fix | **30.9 FPS**, 1 frame > 100 ms in 20 s |

Cause, by toggling each part: the terrain's ground fill (pushed back by polygon offset) was
drawn **before** the grass on top of it, so the heavy ground shader ran twice per pixel.
All land layers share one object origin, so three.js sorted them by material id, i.e.
creation order, which upstream's re-composed site flipped. Fix: the ground fill and the
sea draw last (`renderOrder` 2 and 3), so hidden pixels are depth-rejected. Same image.
Overview night: 24.5 FPS, 0 slow frames.

### Testing

- Desktop 1444–1536 px: every changed control exercised in Chrome; no console errors;
  `npm run build` passes.
- Phones: a same-origin iframe harness at 390×844, 360×780 and 844×390 (the browser tool
  pins the page viewport, so window resizing could not test mobile). No overflow, no
  overlapping controls. Touch-only (coarse pointer) behaviour was never seen applied.
- Lint: one error, pre-existing (`tests/unit/geometry.test.ts` duplicate
  `CANOPY_ANCHOR_Y`); `npm run test:types` fails on the same. Unit and browser test suites
  were not run.

### Assets and licences

No third-party assets added. All new geometry (star lanterns, sky dome) and shaders are
procedural code in this repository. Existing data remains © OpenStreetMap contributors
(ODbL), credit unchanged and kept visible everywhere, including photo mode.

### Not done, and recommended next (updated end of 2026-12-18)

**Needs testing on real devices**
1. **A real mid-range Android phone.** Nothing has run on one: frame rate, heat and battery
   are unknown.
2. **Touch behaviour.** 44 px touch targets, the thumbstick's new position and the
   double-tap zoom fix were only checked in code/CSS, never on a touchscreen.
3. **Reduced motion.** The strobe switching off and the soft photo flash were not seen live
   (the flash needs a capture, which downloads a file).
4. **Test suites.** `npm test` (unit and browser) was not run.

**Visual**
5. **Tree canopy contrast.** From the overview the rain tree reads as a flat yellow dome;
   suggestion: darker canopy base so the bulbs carry the light. Needs owner sign-off (the
   tree was traced from photographs). The opening camera half of this item was reframed by
   upstream (`09d9233`) and is closed.
6. **The "08" ground mark.** Drawn by the ground's own shader at grazing angles only; read
   `src/world/detail/groundShader.ts`.

**Phone layout and loading**
7. **Landscape phones.** With "Near you" open, the voice panel's touch lift
   (`pointer-coarse:mb-44`) can exceed a 390 px-tall screen.
8. **Small text**: 8.8–10.9 px on phones.
9. **Battery saver**, e.g. a 30 FPS cap for long sessions.
10. **Faster first load.** Mount the prepared `LazyScene` and stop bundling the survey JSON
    twice (see `vite.config.ts` notes).

**Performance**
11. **Draw calls in the stalls/stage group (P2b).** Merge the stage's separate meshes; add
    update ranges to per-frame instance uploads (per the code review).
12. **Cheaper ground sheen (untried).** Lambert land plus a hand-made sheen from the rain
    tree's light only, to win back ~3.8 ms of GPU time while keeping the wet look. Plain
    Lambert is decided against (owner kept the PBR look; screenshots 40–42).

## Decisions (from the owner, 2026-12-18)

- **Art direction: Kerala Christmas in Fort Kochi.** No snow, no European village.
- **Occasion: New Year only.** One countdown, to 00:00 IST on 1 Jan 2027.
- Audit restarted on upstream `9f67ebc`. An earlier audit against `ad72c80` is
  obsolete; that work is in `git stash` as "mega-cook WIP against ad72c80 (pre-pull)".

## 1. Audit (commit `9f67ebc`, 2026-12-18)

Test machine: Intel UHD (integrated), Chrome 159, 1536×720 viewport @ DPR 1.25
(canvas 1920×900). Night measured with `?hour=22`.

### Performance: measured

| Scene | Before | After fix #1 (water) | After fix #2 (tick isolation) |
|---|---|---|---|
| Overview, night | **1.7 FPS** (≈850 ms frames) | 16.7 FPS (30 s avg) | **21.3 FPS** (30 s avg) |
| In world, night | not measured | 16.8 FPS | **21.1 FPS** (20 s avg) |
| Frames > 100 ms, overview, per 30 s | most frames | 52 | **4** |

How the cause was found:
- Rendering was only ~16 ms of each ~850 ms frame (9 `gl.render` calls). Lowering
  DPR to 0.35 or turning shadows off changed nothing, so it was not GPU-bound.
- Long Animation Frame attribution: ~913 ms/frame inside React's scheduler.
- Freezing page timers raised FPS from 1.2 to 18.3. `App` holds the countdown, so
  it re-renders `Scene` (2,571 fibers) every second.
- Temporary `<Profiler>` wrappers on every `Scene` child:
  `Backwaters` **971 ms per re-render**, `Walkway` 62, `VeliPark` 61, `Stalls` 56,
  `RemotePlayers` 23, `SkyLanterns` 7, the rest under 3 ms.
- **Root cause:** `Scene` passed `shape={[OPEN_WATER, CHANNEL]}` inline. That new
  array invalidated the `useMemo` around `buildWaterGeometry`, which rebuilt and
  re-uploaded the whole water surface every second.

`perf.measure()` (the repo's harness) does not complete on this machine. At 1.7 FPS:
"phase of 120 frames did not complete in time". At 21 FPS: "calibration phase did
not complete in time", despite a `frames × 500 ms + 5 s` deadline. Likely the GPU
timer queries never resolve on Intel/ANGLE-D3D11. Until fixed, figures here are
direct rAF FPS and frame-time measurements.

### Visual (screenshots in `docs/screenshots/`)

Strong: the rain tree (lights, curtains, colour themes), stalls with Malayalam
boards, the play park, the Ferris wheel, the people.

Weak:
- **Night grade is orange-mustard and overexposed** in-world: the ground reads as
  lit sand at noon, not night. Kills the warm-against-cool contrast.
- Overview: hard horizontal banding where the water/terrain meet the sky; a bright
  white bloom blob at the DJ rig; the skybox is a flat band above the horizon.
- Grass blades in visible rows; the player's shirt reads as a flat box.
- UI crowds every corner at once in-world: HUD + controls card (top left), name +
  sound (top right), emote bar (bottom centre), voice + photo (bottom right).
- Kerala Christmas cues are thin outside the tree: no paper star lanterns on
  buildings, no church presence near the player.

### Not yet audited

- **Mobile**: window resize had no effect (maximized window?). Needs a real phone or
  an un-maximized window.
- Daytime and dusk, the midnight sequence, audio, keyboard/screen-reader pass.
- The browser test suite (`npm run test:browser`): not run yet, to be confirmed with
  the owner first.

## 2. Prioritised plan

| # | Item | Status |
|---|------|--------|
| P0 | Stop the per-second scene rebuild | **done** |
| P1 | Remove the per-second hitch | **done** |
| P2a | Camera-collision raycast | **done** |
| P2b | GPU-side budget (stalls/stage group lead) | open, see §0 |
| P3 | Night grade | **closed**: owner kept the gold ground |
| P4 | Kerala Christmas dressing (nakshatram stars) | **done** |
| P5 | UI de-clutter (four clusters) | **done** |
| P6 | Mobile, reduced motion, touch | **done** in harness; device test open |
| P7 | Critique passes | **done** (§7); camera and canopy left for owner |

## 3. Acceptance criteria

- ≥ 30 FPS at night on this Intel UHD laptop, overview and in-world; measured.
- No frame > 100 ms in steady state (no per-second hitch).
- No console errors. `npm run build` and `npm run lint` clean.
- Night screenshot reads as night: warm emitters against a cool world.

## 4. Asset manifest

Unchanged from upstream; see README §10. This pass has added no assets.

## 5. Progress log

- 2026-12-18: Fresh audit on `9f67ebc`. Found and fixed the per-second water
  rebuild (1.7 → 16.7 FPS). Verified in Chrome over 30 s, no console errors.
  Committed `6cc3b1f` on branch `polish/mega-cook`.
- 2026-12-18: Isolated the countdown tick from the world (16.7 → 21.3 FPS,
  hitches 52 → 4 per 30 s). HUD still ticks; no console errors.
- 2026-12-18: Per-frame breakdown in world, night. useFrame JS ~36 ms → ~17 ms
  after the raycast fix (commit on `polish/mega-cook`). FPS unchanged at ~20: the
  rest is GPU/driver-side and resolution-independent. **Measurement caveat:** on
  this laptop the baseline drifts 20.4 → 12.7 FPS over a 90 s run with nothing
  changed (thermal/power throttling), so only short, early A/B comparisons are
  trustworthy. Never run two in-page experiments at once (one timed-out script kept
  running and corrupted a second run).
- 2026-12-18 (plugged in): baseline steadier: in world 20–25 FPS (avg 22.7 over
  30 s), overview 26.3 FPS. Per-child A/B toggling inside the stalls/stage group
  proved unreliable: re-showing some subtrees stalls for seconds (child 3 of the
  group, an unnamed InstancedMesh, probably club effigies, took 85 s for a 7 s
  test). The LED wall is not the cost (it only redraws on text change). Next
  measurement should be a real Chrome Performance trace, not visibility toggling.
- 2026-12-18: Night look. The gold ground is DELIBERATE upstream: `daylight.ts`
  NIGHT `hemiSky '#bd8a53'` × ambient 2.4 / hemi 2.1 "turns the ground gold" to
  match a client reference, and `grade/bloom.ts` notes the client's standing
  complaint is unreadable nights. Tried a luminance-preserving cool split-tone in
  the grade (shadows/midtones cool, highlights warm): at 0.6 barely visible, at
  1.0 the ground went olive, not moonlit. A gel cannot neutralise a source this
  yellow. Reverted (screenshots 05/06). A real fix means changing the ambient
  itself (e.g. gold near the tree, cooler with distance) and needs owner sign-off.
- Pre-existing: `npm run test:types` fails on a duplicate `CANOPY_ANCHOR_Y`
  identifier in `tests/unit/geometry.test.ts` (lines 87, 91). Not touched.
- 2026-12-18: Code-review agent findings (GPU-side), verified items fixed:
  constant light count across dusk (no scene-wide recompile; 6 point + 1 spot at
  12/19/22h), fire/smoke hidden before ignition (burn verified with `?seq=55`),
  empty remote-player slots hidden, static park bulbs `frames={1}`. In world
  ~22.7 → 24.7 FPS; overview ~20–21 unchanged. Load-time hitch burst for ~30 s
  after load (worst ~1 s frame) is shader compilation; candidate for
  `renderer.compileAsync` pre-warm behind the loader.
  Agent claim corrected: the Pappanji light is ~113 m away, not 1.6 km.
  Measurement: rAF pauses entirely when the Chrome window is covered (samples
  300 s apart with 0 FPS). Check `document.hasFocus()` before trusting a reading.
- 2026-12-18: **DECISION (owner): keep the gold night ground.** Previewed three
  ambient colours at equal luminance (screenshots 08 gold / 09 neutral / 10
  moonlit). Owner chose the current gold. Do not re-propose cooling the ambient;
  warm-vs-cool contrast must come from elsewhere (sky, water, emitters).
- 2026-12-18: Load-time "compile burst" hypothesis REJECTED. Boot log: programs
  reach 78 within 2 s of load and never change, so shader compilation is not
  the cause. The slow frames were exactly 1 per second (~1000 ms each), the
  signature of Chrome throttling a background window (focus went false). No
  pre-warm needed. Dropped.
- 2026-12-18: Kerala Christmas dressing: nakshatram star lanterns on all 25 Veli
  stalls (`src/world/festive/StarLanterns.tsx`, 2 draw calls, no lights). v1
  covered the shop boards (screenshot 11); moved to the corner posts (12, 14).
  Fixed a stall board that said HAPPY NEW YEAR 2026 (now from `EVENT.year`, 13).
- 2026-12-18: Mobile pass via a same-origin iframe harness at 390×844 (the
  browser tool pins the page viewport, so window resizing cannot test mobile).
  No horizontal overflow. Lobby fine apart from the top stack using ~30% of
  the screen. **In world: emote bar overlaps the voice panel and the OSM
  credit; the Photo pill overlaps the voice panel** (screenshot 16). Touch
  sizes: entry/sound/voice already use `pointer-coarse:min-h-11`; EmoteBar,
  the Photo pill and the HUD "?" have no touch sizing (36/28/28 px). The harness
  reports a fine pointer, so the thumbstick could not be seen. Live mock of the
  fix (emote bar above voice panel, Photo top-left, 44 px targets, headphones
  tip hidden in world): 0 overlaps (screenshot 17). Awaiting owner OK.
- 2026-12-18: Overlay collisions fixed (owner: "whatever you prefer"): 0
  overlaps at 390×844 (roster open and closed) and at 1087 px desktop, where
  the Photo pill had also covered the voice panel (19 → 20). Shared mechanism:
  `--voice-clear`, published by VoiceControls. Touch sizes now ≥ 44 px on
  coarse pointers. Not verified on a real touch device: the thumbstick and
  coarse-pointer sizes were never seen applied, only their CSS rules.

## 7. Independent critique (2026-12-18)

Three read-only reviewers, run in parallel on screenshots 07, 12, 14, 15, 18, 20–23
and the code: creative director, first-time visitor, phone user. Their claims were
checked before acting; corrections noted.

**Verified issues, by theme**
- Visual bugs (seen): hard sky band at the top edge above the fog; thin
  horizontal streak lines across the overview; a blown-out white bloom blob by the
  DJ rig; a stray "08" ring decal on the ground; dusk and day are low-contrast haze.
- Hero: the rain tree reads as a flat yellow dome from the lobby; stars spread
  evenly over it (creative director, from screenshots; tree is client-traced, so
  any change needs owner sign-off).
- Lobby: camera high and far (tree ~15% of frame); no line saying what the
  experience is; Enter is a small corner action while the countdown is the hero.
- In world (desktop): 8 separate chrome elements; the voice panel shows its empty
  state permanently; "PTT" jargon; photo mode does not hide the HUD, entry, sound
  or voice panels (confirmed in code: only social UI reads `photoActive`).
- Arrival: with a room server, the mic consent dialog opens immediately on entry
  (confirmed in code: `consentNeeded` once `selfId` is set), and the controls card's
  8 s auto-close can expire behind it (code inference, not seen).
- Phone: OSM credit link overlaps the thumbstick's bottom edge by 4 px with the
  link on top (confirmed geometrically from Attribution/TouchJoystick classes);
  landscape 844×390 overflows (voice panel lift `pointer-coarse:mb-44` at all
  widths, confirmed; headphones tip still shown in world, seen in screenshot 24);
  no quality tier or PerformanceMonitor; no first-paint shell while 558 KB gzip
  loads; small, faint text (8.8–10.9 px); photo flash and fireworks ignore
  reduced motion; no `touch-action: manipulation`.

**Rejected or corrected claims**
- "Cursor over a sign": the screenshot tool's mouse pointer, not the site.
- "HAPPY NEW YEAR sign cropped": my framing; screenshot 13 shows the full board.
- "Stars are flat billboard sprites": they are extruded meshes.
- "Sound still off after Enter" (screenshot 18): my harness clicked Enter from a
  script, which browsers do not count as a user gesture. Not a site bug as seen.
- "Add a point light to the Pappanji": it already has one (intensity 0 until the
  burn). Adding lights would bring back the scene-wide recompile.

**Fixed immediately:** Photo pill could be pushed off-screen on landscape phones by
my own `--voice-clear` placement (5dfaa09).
- 2026-12-18: Step 1 visual bugs. FIXED: horizontal streaks (sea plane z-fighting
  the land, 7bb6602); DJ white blob (sub-pixel additive LED points, 8293a82).
  UNRESOLVED, time-boxed: the "08" ring mark on the ground left of the
  wordmark. Ruled out: any small mesh, sprite, particle field or transparent
  overlay (projection search + per-mesh hide A/B); not present from directly
  above at 70 m. It is drawn by the ground surface's own material (hiding the
  terrain group removes it, no single terrain mesh does) and only at grazing
  angles, so suspect texture filtering/mipmaps or a specular term in
  `src/world/detail/groundShader.ts`. Next step: read that shader.
- 2026-12-18: Step 1 done. Also fixed: sky band (SkyDome), OSM credit under the
  thumbstick, photo mode clean frame, canvas `touch-action` overridden inline
  to `auto` (now `none !important`), double-tap zoom on buttons, reduced-motion
  photo flash, README §2.3. Found while verifying: the DJ rig STROBE flashes a
  white blob on the beat from the overview (frames alternate blob/no blob);
  intentional effect, so deferred to step 3 for owner sign-off (dampen at
  distance, and off under prefers-reduced-motion).
- 2026-12-18: Step 2 done (d88325a). Desktop in-world: 8 controls → 4 clusters +
  a passing hint (32 before, 33 mock, 34 after). Mic consent moved to the first
  Talk tap (owner decision); hearing others now starts from the Enter click via
  `startListening()`. Phones re-checked at 390 and 360 (35). Not verified: the
  consent dialog on Talk (needs the room server running) and touch sizing.
