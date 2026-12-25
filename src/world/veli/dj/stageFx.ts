import { BufferGeometry, Float32BufferAttribute, NormalBlending, Points, ShaderMaterial } from 'three'
import { createRng } from '../../layout'
import { STAGE } from './danceZone'

/**
 * CO2 JETS AND CONFETTI on the drop.
 *
 * Six CO2 cannons along the deck front fire a white plume for ~1.5 s the
 * moment a drop lands, and confetti cannons throw gold, pink, green and white
 * paper over the front of the crowd, which flutters down for ten seconds.
 *
 * ONE Points object, ONE shader, compiled at load (it is always mounted, so
 * the first drop is not a shader-compile hitch) and driven by ONE number:
 * `uAge`, the seconds since the last drop landed. The motion is computed in
 * the vertex shader from each particle's seed; there is no CPU particle loop
 * and no real light. Between drops every particle sits collapsed and fully
 * transparent.
 *
 * Space: rig-local, UNSCALED (life size), +x towards the crowd, y up.
 */

const CO2_JETS = [-14, -9, -4, 4, 9, 14]
const CO2_PER_JET = 48
const CONFETTI = 900

const vertexShader = /* glsl */ `
  uniform float uAge;
  uniform float uTime;
  uniform float uScale;

  attribute vec3 aOrigin;
  attribute vec3 aVel;
  attribute float aKind;
  attribute float aSeed;
  attribute vec3 aColor;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vKind;

  void main() {
    vec3 p = aOrigin;
    float alpha = 0.0;
    float size = 0.0;
    vKind = aKind;
    if (aKind < 0.5) {
      // CO2: emitted over the first 1.4 s, each puff lives 1.1 s.
      float t = uAge - aSeed * 1.4;
      if (t > 0.0 && t < 1.1) {
        float rise = 13.0 * (1.0 - exp(-t * 2.6));
        p += vec3(aVel.x * t * 2.2, rise, aVel.z * t * 2.2);
        alpha = 0.55 * (1.0 - t / 1.1) * smoothstep(0.0, 0.08, t);
        size = 0.9 + 3.2 * t;
      }
    } else {
      // Confetti: shot up and out, then fluttering down.
      float t = uAge - aSeed * 0.25;
      if (t > 0.0 && t < 11.0) {
        float up = min(t, 0.7);
        p += aVel * up;
        p.y -= 0.5 * 9.0 * up * up * 0.35;
        float fall = max(t - 0.7, 0.0);
        p.y -= fall * (0.9 + 0.5 * fract(aSeed * 17.0));
        p.x += sin(uTime * 2.3 + aSeed * 40.0) * 0.35 * min(fall, 1.0);
        p.z += cos(uTime * 1.9 + aSeed * 23.0) * 0.35 * min(fall, 1.0);
        p.y = max(p.y, 0.05);
        alpha = (1.0 - smoothstep(8.5, 11.0, t));
        // Spinning paper: its apparent size flickers.
        size = 0.16 * (0.45 + 0.55 * abs(sin(uTime * 7.0 + aSeed * 60.0)));
      }
    }
    vColor = aColor;
    vAlpha = alpha;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = alpha > 0.0 ? clamp(size * uScale / max(-mv.z, 0.1), 1.0, 256.0) : 0.0;
  }
`

const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vKind;

  void main() {
    if (vAlpha <= 0.0) discard;
    vec2 c = gl_PointCoord - 0.5;
    float a;
    if (vKind < 0.5) {
      a = (1.0 - smoothstep(0.1, 0.5, length(c))) * vAlpha;
    } else {
      a = step(abs(c.y), 0.3) * vAlpha;
    }
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor, a);
  }
`

export type StageFx = {
  points: Points
  /** Seconds since the last drop landed; large when none has. */
  update(age: number, time: number, viewportHeight: number): void
  dispose(): void
}

export function createStageFx(seed: number): StageFx {
  const rng = createRng(seed)
  const origin: number[] = []
  const vel: number[] = []
  const kind: number[] = []
  const seeds: number[] = []
  const colour: number[] = []
  const front = STAGE.deckFront
  const deck = STAGE.deckTop

  for (const z of CO2_JETS) {
    for (let i = 0; i < CO2_PER_JET; i++) {
      origin.push(front - 0.6, deck + 0.4, z)
      vel.push((rng() - 0.5) * 0.8, 0, (rng() - 0.5) * 0.8)
      kind.push(0)
      seeds.push(i / CO2_PER_JET)
      const w = 0.85 + 0.15 * rng()
      colour.push(w, w, w * 1.02)
    }
  }
  const palette = [
    [1.0, 0.78, 0.25],
    [1.0, 0.3, 0.62],
    [0.25, 0.9, 0.45],
    [1.0, 0.96, 0.88],
    [0.3, 0.75, 1.0],
  ]
  for (let i = 0; i < CONFETTI; i++) {
    const z = (rng() - 0.5) * 30
    origin.push(front, deck + 1.0, z)
    // Out over the crowd and up: lands 2-22 m in front of the deck.
    vel.push(4 + rng() * 22, 12 + rng() * 10, (rng() - 0.5) * 10)
    kind.push(1)
    seeds.push(rng())
    const c = palette[Math.floor(rng() * palette.length)] ?? palette[0]
    colour.push(c[0], c[1], c[2])
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(origin, 3))
  geometry.setAttribute('aOrigin', new Float32BufferAttribute(origin, 3))
  geometry.setAttribute('aVel', new Float32BufferAttribute(vel, 3))
  geometry.setAttribute('aKind', new Float32BufferAttribute(kind, 1))
  geometry.setAttribute('aSeed', new Float32BufferAttribute(seeds, 1))
  geometry.setAttribute('aColor', new Float32BufferAttribute(colour, 3))

  const uniforms = {
    uAge: { value: 1e4 },
    uTime: { value: 0 },
    uScale: { value: 500 },
  }
  const material = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: NormalBlending,
  })
  const points = new Points(geometry, material)
  points.name = 'veli-dj-co2-confetti'
  points.frustumCulled = false

  return {
    points,
    update(age, time, viewportHeight) {
      uniforms.uAge.value = age
      uniforms.uTime.value = time
      uniforms.uScale.value = viewportHeight * 0.9
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}

/**
 * Seconds since the current drop landed, from the beat alone (so it is on
 * the world clock like everything else), or null outside a drop's first two
 * bars. `dropImpact` is (1 - beatsIn / 8)^2 (djSet.ts).
 */
export function dropAgeSeconds(dropImpact: number, bpm: number): number | null {
  if (!(dropImpact > 0) || !(bpm > 0)) return null
  const beatsIn = 8 * (1 - Math.sqrt(Math.min(1, dropImpact)))
  return (beatsIn * 60) / bpm
}
