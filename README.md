# Canary World — Kochi New Year

A 3D Kochi waterfront that counts down to the New Year, built with **React 19 +
Vite + TypeScript + Tailwind CSS v4 + Three.js** (`@react-three/fiber`, `drei`).

Fort Kochi at the water's edge: cantilevered Chinese fishing nets, a lamp-lit
promenade with festoon lights, decorated trees, a crowd at the railing, palms,
lantern-lit boats and the Ernakulam skyline across the harbour — with fireworks
over the water and a live countdown to midnight.

Type a name into the panel at top right and press **Enter** to drop into the
world at eye level: drag to look, `W A S D` (or the on-screen button) to walk
the promenade. **Leave** returns to the orbiting overview.

## The world follows the real clock

Time of day is driven by **Kochi time (IST)**, not the visitor's timezone — the
world is Kochi, so it keeps Kochi's hours. `src/world/daylight.ts` interpolates
between keyframes to produce sky and fog colour, sun/moon position, light
levels and a `nightFactor` (0 = day, 1 = night) that everything else reads:

| Kochi time | What you see |
| --- | --- |
| 00:00–05:00 | Night — stars, moon, every lamp and bulb lit, fireworks |
| 06:00 | Dawn, lamps fading out |
| 07:00–17:00 | Daylight, sun tracking across the sky, lights off |
| 18:00 | Golden hour over the water |
| 19:00 | Dusk, lamps and string lights coming up |
| 20:00–23:59 | Night again |

Fireworks and sky lanterns only appear once it is dark (`nightFactor > 0.3`),
and the show's density ramps through the final hour before midnight, peaking in
a finale afterwards.

To change the target date, year or place names, edit **`src/event.ts`** — nothing
in the 3D code hard-codes them.

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # typecheck + production build
npm run preview  # serve the production build
npm run lint
```

> **Disk note:** this machine's `C:` drive is full, so `.npmrc` pins the npm cache
> to `D:\npm-cache`. Keep it that way, or installs fail with `ENOSPC`.

## Layout

```
src/
  App.tsx                  <Canvas> + overlay, picks 3D or static fallback
  event.ts                 Target date, year, venue — the only place to edit those
  hooks/
    useCountdown.ts        Second-accurate countdown, re-aligned to the wall clock
    useDaylight.ts         Re-reads the clock once a minute
  lib/webgl.ts             WebGL capability check
  components/
    Countdown.tsx          Tailwind overlay
    StaticBackdrop.tsx     CSS night sky for devices without WebGL
  world/
    daylight.ts            Time-of-day model (keyframes → colours, lights, nightFactor)
    layout.ts              Shore geometry constants, seeded PRNG, festive palette
    Scene.tsx              Lights, sky, camera controls, composition
    Water.tsx              Reflective backwater
    Promenade.tsx          Walkway, sea wall, railing, lamp posts
    StringLights.tsx       Festoon bulbs (instanced)
    FestiveTrees.tsx       Decorated trees + centrepiece (instanced bulbs)
    Crowd.tsx              150 people, 2 draw calls
    FishingNets.tsx        Cheena vala — stilts, cantilever arm, net, counterweights
    Palms.tsx              Coconut palms, kept to the flanks
    Boats.tsx              Bobbing country boats
    Skyline.tsx            Ernakulam across the water
    SkyLanterns.tsx        Drifting lanterns (night only)
    Fireworks.tsx          Pooled particle system — rockets, trails, bursts, sky flash
```

## Conventions

- Anything inside `<Canvas>` lives in `src/world` and uses Three.js/R3F elements
  only; regular React + Tailwind UI lives in `src/components`.
- Randomness goes through `createRng(seed)` so the world is identical on every
  reload.
- Components that change with the hour take a `night: number` prop (0–1) rather
  than reading the clock themselves — one source of truth, easy to test.
- Crowds and bulbs use drei `<Instances>`; adding more costs geometry, not draw
  calls.
- Keep real `pointLight`s scarce. Brightness comes from ambient/hemisphere light
  plus `meshBasicMaterial` with `toneMapped={false}` for anything that glows.
- The overlay wrapper is `pointer-events-none` so dragging the canvas still works.
