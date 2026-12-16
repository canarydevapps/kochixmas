# Canary World

A 3D world starter: **React 19 + Vite + TypeScript + Tailwind CSS v4 + Three.js** (via
`@react-three/fiber` and `@react-three/drei`).

Renders a procedurally generated city — ground, roads, blocks of buildings, surrounding
forest and an animated central landmark — with an orbitable camera, a day/night switch
and a Tailwind HUD layered over the canvas.

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # typecheck + production build
npm run preview  # serve the production build
npm run lint
```

> **Disk note:** this machine's `C:` drive is full, so `.npmrc` pins the npm cache to
> `D:\npm-cache`. Keep it that way, or installs will fail with `ENOSPC`.

## Layout

```
src/
  App.tsx              <Canvas> + HUD composition
  components/
    Hud.tsx            Tailwind overlay (title, day/night toggle, controls)
  world/
    Scene.tsx          Lights, sky/stars, fog, camera controls
    Ground.tsx         Terrain, city slab, roads, markings
    City.tsx           Procedural buildings per block
    Trees.tsx          Forest ring outside the city
    Landmark.tsx       Animated central spire (useFrame example)
    layout.ts          Grid constants + seeded PRNG
```

## Conventions

- The world is laid out on a block grid defined in `src/world/layout.ts`
  (`BLOCK_PITCH`, `GRID_RADIUS`, `ROAD_WIDTH`). Change those and the ground, roads and
  buildings all follow.
- Randomness goes through `createRng(seed)` so the city is identical on every reload.
- UI lives in `src/components` as regular React + Tailwind; anything inside `<Canvas>`
  lives in `src/world` and may only use Three.js/R3F elements.
- The HUD wrapper is `pointer-events-none`; interactive panels opt back in with
  `pointer-events-auto` so dragging the canvas still works.
