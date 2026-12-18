# canarymas — Fort Kochi New Year

A realistic, multiplayer 3D browser world of **real Fort Kochi, Kerala**, on New Year's
Eve, counting down to midnight on **31 December 2026 IST** and into 2027.

You arrive beside the great rain tree at Veli Ground, walk around in third person as
your own avatar, hear the city around you, and talk to whoever is standing near you.
At midnight the Pappanji burns at the Parade Ground and the sky goes up.

Nothing in the world is invented geography. The streets, the coastline, the building
footprints and the grounds are a real OpenStreetMap survey of Fort Kochi.

---

## Table of contents

1. [How to run it](#1-how-to-run-it)
2. [The screens, one by one](#2-the-screens-one-by-one)
3. [The world, and what is placed where](#3-the-world-and-what-is-placed-where)
4. [Features](#4-features)
5. [How the code is laid out](#5-how-the-code-is-laid-out)
6. [The coordinate system](#6-the-coordinate-system-read-this-before-placing-anything)
7. [Multiplayer and voice](#7-multiplayer-and-voice)
8. [Performance budget](#8-performance-budget)
9. [What is not finished](#9-what-is-not-finished)
10. [Licence and attribution](#10-licence-and-attribution)

---

## 1. How to run it

```bash
npm install
npm run dev          # http://localhost:5173
```

The world runs fine on its own. For multiplayer and voice you also need the room
server, which is a separate always-on process (a static host cannot hold a WebSocket
open):

```bash
cd server
npm install
PORT=8787 node index.mjs          # http://127.0.0.1:8787/healthz
```

Then point the client at it with `VITE_ROOM_SERVER=ws://127.0.0.1:8787`.

**With no server running, nothing breaks.** The room reports `offline`, no other
players appear, voice stays dormant, and the single-player world is unaffected.

### Useful URLs while developing

| URL | What it does |
|---|---|
| `/` | The world at the real Kochi time right now |
| `/?hour=21` | Freeze the clock at 21:00 IST — any hour 0–24 works |
| `/?room=<id>` | Join a specific room. This is the friend link |

`?hour=` is the fastest way to check dusk, full night or midday without waiting.

On the room server (port 8787 by default):

| URL | What it does |
|---|---|
| `/healthz` | `{ok, protocol, rooms, players, uptime}` |
| `/metrics` | CPU, memory, bandwidth, session counts, and **tick lateness** — watch that one on the night; it is what breaks first under load |
| `/time?c=<ms>` | Clock sync without a socket. Echoes `c`, adds the server's clock as `n` |

Run `cd server && npm test` for the protocol, clock, reconnection and interpolation
suites, and `npm run test:load -- 100 20` to put 100 real clients through it.

---

## 2. The screens, one by one

There are no page routes. It is one canvas with overlay panels that change state.

### 2.1 First visit — the entry panel (top right)

The only thing asking for your attention on arrival.

- **Two avatars to choose between**, each a live 3D figure on its own small canvas.
  The selected one is ringed in amber and is the only one spinning, so the motion
  itself tells you which is picked.
- **A name field**, 1–16 characters. Enter is disabled until the name is non-empty.
- Keyboard accessible as a radiogroup: arrow keys, Home/End, roving tabindex,
  `aria-checked`, screen-reader descriptions.
- On a device with no WebGL the two 3D previews fall back to flat colour swatches.

### 2.2 Return visit — "Welcome back"

Your name and avatar are remembered, so the panel collapses to:

- A thumbnail of your avatar, your name, and a full-width **"Enter as &lt;name&gt;"**.
  One click, no typing.
- **A pencil icon** to rename: swaps in an inline field that selects itself. Enter
  saves, Escape reverts, clicking away saves, emptying it is treated as a cancel
  rather than an error.
- A quieter **"Change your look"** which reopens the avatar picker with a Cancel.

Stored under one localStorage key, `canarymas.player.profile`, so a read can never
pair your name with somebody else's avatar. If storage is blocked or corrupt, you
get a clean first visit rather than an error.

### 2.3 In the world

Four anchored clusters and one passing hint, so the scene stays the hero:

- **Top left:** one pill: the wordmark, the countdown (`13d 12:32:15 to 2027`) and
  **?**, which opens the controls card beneath it. On a first visit the card opens by
  itself and closes on your first step.
- **Top right:** one chip: avatar, your name, a **sound** icon (turns sound on; then
  opens the mixer), a **camera** icon (photo mode, also P) and **Leave**.
- **Top centre, on arrival:** one hint line, "Walk the rain tree and the market ·
  fireworks build to midnight". It goes away on your first step.
- **Bottom centre:** the emote bar: Wave, Cheer, Clap, Dance, Point (keys 1–5).
- **Bottom right:** a **Talk** pill ("Talk · hold V · 0 near"). It opens into the
  full voice panel (mic, push-to-talk, **Near you** with per-person mute, block and
  report) when tapped, or by itself when someone is within earshot.
- **Bottom left, touch devices only:** a thumbstick, lifted clear of the credit.
- **Bottom left corner, always:** "Map data © OpenStreetMap contributors". This is a
  licence condition, not decoration. Do not remove it. It stays visible in photo mode.

**On a narrow screen (under 640 px)** the hint is not shown, the **?** sits under the
clock pill, the chip shows your avatar without your name, and the emote bar rises
above the taller of the voice control and the thumbstick (the voice control
publishes its height as `--voice-clear`).

**Photo mode** (P) hides everything above except the photo controls and the
OpenStreetMap credit.

### 2.4 The microphone consent sheet

Appears once, on your **first tap of Talk**, and never on load or on arrival.

- **Allow** requests the microphone inside the click, so the browser counts it as
  user-initiated.
- **Not now** closes it without a microphone.

Hearing other people does not depend on it: the **Enter** click starts voice
playback, so you hear everyone near you whether or not you ever tap Talk.

The microphone is **never** requested automatically.

### 2.5 No WebGL

A still backdrop and the countdown, so the page is never blank and the one thing
everybody came for still works.

---

## 3. The world, and what is placed where

Two real places, 1.6 km apart, exactly as they are in Fort Kochi.

### 3.1 Veli Ground — where you arrive

Real bounds **x 220.5…368.2, z 1490.6…1752.0**, about 148 m across and 261 m deep.

| What | Where | Detail |
|---|---|---|
| **The rain tree** | centre, **(294.9, 1576.8)** | The hero. ~25 m to the apex, **69 m across** — a 34.6 m half-spread traced from photographs of the real tree. Rim varies 6.97–10.56 m. 13,000 canopy bulbs, 170 stars, 150 clay bells, 110 balls, curtain strands down the whole dome, and a green tree-of-lights at the bole. The colour theme cycles through past years: red 2023, blue 2024, gold 2025, green 2019, white 2022. |
| **The DJ rig** | **west**, 52.9 m from the trunk | Scaffold platform, console, speaker stacks, truss, barricade, banner, 12 moving fixtures. Tallest point 5.11 m at 54 m out. Beams are cut at 32 m so they rake in *under* the canopy rather than shooting past the tree. |
| **The dance floor** | between rig and tree | A trapezoid, because that is the shape two speaker stacks throw: 13 m wide at the barricade, fanning to 30 m, 22 m deep, 473 m². Its back 7.7 m sits under the canopy rim — deliberately, with 7 m of headroom. |
| **The play park** | **east** | Walled compound with three gates, the main one facing the tree. Swings, two slides, seesaws, a roundabout, a jungle gym, spring rockers, a sand pit, 16 benches, 14 lamp posts, festoon lights. The entrance walk sits under the canopy, which is what a rain tree is for. |
| **The stall band** | ringing the tree at 19 m | 11 stalls, inside the crown and in its pool of warm light, with 3.5 m of headroom. Arc-limited to clear the park wall east and the dance floor west. |

### 3.2 Parade Ground — the main stage and the burning

Real bounds **x −104.1…84.1, z −100.0…83.4**, a 4.42-acre rotated trapezoid.

| What | Where | Detail |
|---|---|---|
| **The Pappanji** | **(−2.9, −5.8)**, the real area centroid | A 16.5 m effigy of a generic old man. At midnight he burns from the boots up: a continuous char line, cloth burning through into holes, then collapsing onto a frame that stays standing and smoulders. |
| **The main stage** | the quiet 78 m north-east edge | Deck, four lattice towers, roof, two lighting trusses, a 7×4 m LED wall, flown line arrays, crowd barrier, FOH desk 40 m out. Faces down the ground's long axis with the Pappanji 85 m straight ahead. |
| **The audience** | nine zones | Pit, dancefloor, standing mid and rear, two wings, far field, two promenades. 7,704 m² of the ground, **4,058 people at full fill**. |
| **Club effigies** | 83, at real junctions | Smaller Pappanjis put up by local clubs along the roads, as they actually are. |
| **Shopfronts** | 63 real businesses | At their real surveyed positions, each turned to face the nearest real road. Hand-painted enamel boards, half Malayalam and half English. |

### 3.3 Everywhere

- **6,650 real building footprints**, each with its own lime wash and lit windows.
- **842 real roads**, drawn as proper surfaces with centre lines.
- **Traffic** in correct **left-hand lanes**, derived from the centrelines rather than
  guessed. Police close both grounds on the night, so the simulation barricades them
  and bans parking within 70–80 m, as the real orders do.
- **A live sky**: the sun and moon follow the real Kochi clock, with stars, lanterns
  and fireworks that build toward midnight.

---

## 4. Features

### Time
The world runs on the real Kochi clock (IST, UTC+5:30). Sky, fog, water, sun and moon
position, light levels and every lamp interpolate between keyframes across the day.
Night is deliberately well lit — a festival, not a horror game.

### Movement
Third person, framed against a GTA reference: 3.9 m back, lens at 1.98 m, tilted down
11.4°, trucked to put you right of frame centre. WASD or arrows, Shift to run, a
gamepad, or a thumbstick on touch. The camera eases out of obstacles rather than
clipping through them.

The walk cycle is measured, not eyeballed: cadence comes from distance covered rather
than from a clock, planted feet are pinned by an odometer with two-bone IK, and
**measured foot slip is 0.0000 m/s** at every speed. Sand slows you to 0.65 pace.

### Sound
Four buses, inverse-square distance, panning relative to where you are facing, air
absorption that collapses distant sound to bass, and Doppler on moving sources.

**Occlusion is traced against the real buildings** — 29,712 wall segments indexed in a
grid, so a building between you and a source genuinely muffles it, smoothed over
0.48 s so walking past a doorway does not click.

**Fireworks are scheduled by the speed of sound.** A burst 1.2 km away is seen at once
and heard 3.5 seconds later as a low boom with echo.

### The midnight sequence
A countdown from T−60, a final ten with the music dropping out, ignition, cheer
spreading outward through the crowd at 35 m/s, church bells, a ten-minute firework
curve, and a greeting in Malayalam and English. It replays hourly so you can see it
without waiting for the 31st.

---

## 5. How the code is laid out

```
src/
  world/
    Scene.tsx          the composition root — what is in the world and where
    daylight.ts        time of day: colours, light levels, sun and moon
    RainTree.tsx       the hero tree, one draw call for 14,814 lights
    city/              terrain, roads and 6,650 buildings from the survey
    avatar/            your figure, the walk cycle, the third-person camera
    crowd/             the ambient crowd: bodies, clothing, the gait solver
    navigation/        where people are and where they are going
    veli/dj/           the DJ rig and its dance-floor contract
    veli/park/         the play park and its 37 crowd zones
    stage/             the main stage, the running order, the LED wall
    shops/             stalls and real shopfronts
    pappanji/          the effigy, the burn, the midnight timeline
    traffic/           vehicles, the lane graph, parking, barricades
  audio/               the spatial audio engine and its zones
  voice/               proximity voice over WebRTC
  net/                 the room protocol, interpolation, the useRoom hook
  player/              profile, avatar presets, shared local pose
  components/          every overlay panel
server/                the room server (plain Node + ws)
data/                  the OpenStreetMap extract and the built layout
scripts/build-layout.mjs   turns the raw extract into the layout
```

### Who decides what about the crowd

Two modules touch the crowd and the split between them is deliberate:

- **`navigation/` owns movement.** Where a person is, where they are heading, how
  fast, and with what intent. It routes with A* over the real street network against
  a 1 m walkability raster, with RVO-lite steering, queues that form and are served,
  and groups whose leader waits for stragglers. Verified at **zero people inside a
  building over 1.1 M agent-steps**, running at 0.029 ms/frame for 420 people.
- **`crowd/` owns bodies.** Proportions, archetypes, clothing, the gait solver and
  the instanced renderer that draws 200 articulated people in 14 draw calls.

So `navigation` answers *where*, `crowd` answers *what it looks like*. If you are
adding behaviour, it almost certainly belongs in `navigation`; if you are adding
appearance, it belongs in `crowd`.

Where the survey was too sparse to walk on, `navigation` fills the gap and **says so
at runtime in `sim.stats.notes`** rather than blending it in: 418 synthetic lattice
nodes across open ground the survey has no paths over, five carved desire-lines onto
the beach, and 18 road centrelines dropped because they run through buildings.
Islands needing more than a 30 m bridge are discarded rather than invented.

---

## 6. The coordinate system (read this before placing anything)

**One unit is one metre. x is east, z is south. The origin is the centre of the
Parade Ground.** Everything in the world is in these coordinates.

```
Parade Ground / Pappanji     (0, 0)
Veli Ground / the rain tree  (294.9, 1576.8)
Fort Kochi Beach             (-54.5, -244.2)
Chinese fishing nets         (184.8, -348.4)
Santa Cruz Basilica          (250.1, 25)
```

If you find `(0, 52)`, `PROMENADE_DEPTH`, `PROMENADE_LENGTH` or `PROMENADE_HEIGHT` in
new code, it is a leftover from an earlier invented waterfront that no longer exists.
That mistake has already cost real debugging time: a module written in the old frame
compiles, runs, throws no error and simply renders nothing, 1.6 km from the camera.

---

## 7. Multiplayer and voice

**Rooms** hold 50. Players fill the fullest room with space before a new one opens — a
sparse world on New Year's Eve is the failure case. Share `room.inviteUrl` as the
friend link.

### 7.1 The wire format

**This was documented from memory once and the memory was wrong**, which cost somebody
a smoke test that reported four failures that were all the test's own fault. The
format below is asserted against a real socket by `server/test/protocol-contract.mjs`,
whose header carries the same table. **If you are about to guess at this, run that test
instead** — `cd server && node test/protocol-contract.mjs`.

Three things catch everyone:

- Positions are **decimetres** (0.1 m) as integers, in *every* message, both
  directions. `1500` on the wire is 150 metres. Yaw is **whole degrees**, not radians.
- A player's name is **`n` on the record** — `m.p.n` on a join, `m.p[i].n` in a welcome
  roster.
- The client's decoded union is discriminated on **`kind`**, not `type` and not
  `payload.type`. `decodeServerMessage()` also converts units, so above the wire
  everything is metres and radians.

| Direction | Tag | Frame |
|---|---|---|
| → | `h` | `{t:'h', n:name, a:[cloth,skin,heightCm], v:2, x:dm, z:dm, k?:resumeKey}` |
| → | `m` | `{t:'m', x:dm, z:dm, y:deg, s:state}` |
| → | `p` | `{t:'p', c:clientTimeMs}` — clock probe |
| ← | `w` | `{t:'w', i:yourId, r:roomId, c:capacity, p:[record,…], k:resumeKey, d:0\|1}` |
| ← | `q` | `{t:'q', c:echoedClientTime, n:serverTimeMs}` |
| ← | `j` | `{t:'j', p:record}` |
| ← | `l` | `{t:'l', i:id}` |
| ← | `s` | `{t:'s', n:serverTimeMs, p:[[id, xDm, zDm, yawDeg, state], …]}` |
| ← | `k` | `{t:'k', n:serverTimeMs, c:livePlayerCount}` |
| ← | `e` | `{t:'e', c:code, m:text}` |
| ↔ | `v` | `{t:'v', p:signal}` — opaque voice signalling |

`record` = `{i:id, n:name, a:[cloth,skin,heightCm], x:dm, z:dm, y:deg, s:state}`.
Snapshot rows are **arrays, in that fixed order**, never objects. A snapshot never
contains the receiver's own row. HTTP: `/healthz`, `/metrics`, and `/time?c=` for
clock sync without a socket.

### 7.2 Server time — why midnight is one moment

Pappanji used to burn on **each visitor's device clock**, so everyone saw the one
moment this whole thing exists for at a different second, and a phone with a wrong
clock saw it alone and at the wrong time.

`serverNow()` (`src/net/serverClock.ts`) replaces `Date.now()` everywhere the world has
to agree: `useCountdown` reads it, and the midnight sequence inherits it through
`secondsToMidnight`. It is a miniature NTP — probe, echo, halve the round trip, keep a
window of samples and trust the **least-delayed** one, then slew.

- **Measured accuracy: 0.25–0.5 ms on a LAN, under 5 ms over a simulated 120 ms mobile
  link with 40 ms of jitter.** A phone 37 minutes out ends up within 0.5 ms.
- **Before the first sync it returns `Date.now()`.** That window is closed by an HTTP
  probe (`/time`) fired from `useCountdown` on mount, so the clock is right before the
  first digit is drawn rather than only once somebody enters the world. It also means
  the clock still syncs where a proxy blocks WebSocket upgrades entirely.

### 7.3 Bandwidth, and the distance tiers

A single 80 m interest radius does almost nothing here, because everybody comes to
stand in front of the same stage. Measured with 50 clients packed into one
neighbourhood: **9.6 KB/s down per client, 33 MB an hour, each**, on festival mobile
data.

So movement is relayed at a rate that falls with distance — every tick within 18 m,
every third within 45 m, every eighth to 80 m — and **unchanged rows are not resent at
all** (safe only because the transport is TCP). Identity stays room-wide, so counts and
name tags are unaffected.

**Measured result: 3.7 KB/s per client with the whole crowd walking, 1.1 KB/s with it
standing still** — and standing still is what everyone does at midnight. A motionless
player is still refreshed every 1.2 s so they cannot be pruned as stale.

### 7.4 Reconnection

Every welcome hands out a single-use **resume key**, which the client replays on
reconnect to get the *same* player record back — id, name, avatar, position, and its
room slot, held for 45 s.

The case that matters is a phone whose radio dies **silently**: no FIN, no RST, so the
server still believes the socket is live and will for up to two heartbeats. Reconnect in
that window and the record simply **changes hands** — the old socket is hung up on and
nobody else sees anything at all, no leave, no join, no second body. Tested by putting a
TCP proxy in the middle and having it stop forwarding
(`server/test/reconnect.mjs`).

### 7.5 Interpolation

Remote players arrive at 1.25–10 Hz and are drawn at frame rate, so they are rendered
**in the past, between two positions they really occupied** — never extrapolated, because
a crowd changes direction constantly and every guess overshoots and rubber-bands.

The buffer is **per track**, sized to that track's own worst recent gap, so a player on
the 1.25 Hz tier gets a second of buffer while the person beside you gets 140 ms. Packet
spacing is de-jittered using the **differences** between the server's tick stamps (never
their absolute value, so no clock agreement is needed), and the buffer length itself is
**slewed** rather than snapped — changing it moves `renderTime`, which lands as a frame
of sprinting if you do it all at once.

Measured on a link with 80 ms of jitter: single-frame motion within 3.5 cm of the true
2.33 cm, and **at most one hitch as a track appears, against eight before this work**.

**Voice is proximity-based and peer-to-peer** — a WebRTC mesh, not an SFU, because you
only ever connect to people within 10 m and play at most 8 at once. Peer count is
bounded by physical crowding, not by room size, so it costs nothing to run.

Security properties, verified against the real server:

- The server **overwrites the `from` field** on every voice frame with the
  authenticated sender, so a forged identity is impossible.
- Voice is routed only within a room, never broadcast.
- A `voice/report` is logged server-side and **never relayed** to the person reported.
- Rate limited to 120 voice frames per 10 s per socket.

Blocked players are neither heard nor seen — body and name tag both go.

---

## 8. Performance budget

| System | Draw calls |
|---|---|
| The whole city — terrain, roads, 6,650 buildings | 10–11 |
| The rain tree, all 14,814 lights | 1 (plus stars and bells) |
| The crowd, 200 articulated people | 14 |
| Traffic, any number of vehicles | 24 |
| The stage, lights, performers, stalls, shopfronts | 33 |
| The play park | 17 |
| The DJ rig | 15 |
| The whole midnight sequence | 7 |
| 50 remote players | 2 |

Almost every light in the world — bulbs, LED fixtures, blinders, headlights,
shopfront tubes — is emissive geometry rather than a real light. The scene uses a
handful of actual lights in total.

**Honest ceiling:** 520 m of city is comfortable and 700 m is free. 900 m should sit
behind a "high detail" toggle because of a one-time 283 ms build hitch on the main
thread, not the frame rate. 1200 m should not ship to a phone.

---

## 9. What is not finished

Stated plainly, because these are the things that decide whether the night works.

- **18 of 26 sounds are silent.** Sea, crowd, bells and fireworks are synthesised
  stand-ins. The chenda, the DJ, the vendors, the vehicles and the footsteps need real
  recordings. They were deliberately left silent rather than faked, because a bad fake
  hides the fact that the recording is missing until it is too late to fix.
- **The Pappanji runs on the visitor's device clock.** It needs a server time offset,
  or someone whose phone is four minutes fast will watch the effigy catch fire while
  everyone around them is still counting.
- **You cannot travel between the two grounds.** They are 1.6 km apart, which is real,
  but that is a nineteen-minute walk. The Parade Ground, the stage and the Pappanji
  exist and run on time; there is no way yet to get there and watch.
- **The crowd is not yet mounted.** It is being rebased onto surveyed coordinates and
  bridged onto the navigation layer, which replaces its own placement. Until that
  lands there are no ambient people in the world.
- **`navigation` does not yet reach Veli Ground.** Its default region is 880 x 690 m
  around the Parade Ground; Veli is 1.4 km south and outside it. Being extended.
- **The server has not been load-tested with 50 real phones**, only with scripted
  clients.

---

## 10. Licence and attribution

The street layout, coastline, building footprints, grounds and business names come
from **OpenStreetMap**, which is **ODbL licensed**. That licence *requires* visible
credit wherever the data is used.

**"Map data © OpenStreetMap contributors" must stay visible in the UI.** It is rendered
bottom-left by `src/components/Attribution.tsx`. Do not remove it.

Shop names appear only as plain painted text. No logo, wordmark or brand styling of
any real business is reproduced, and the Pappanji is a generic figure resembling no
real person.
