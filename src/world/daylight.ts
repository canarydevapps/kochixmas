import { Color } from 'three'

/**
 * Drives the whole scene from the clock: sky, fog, sun/moon position, light
 * levels and how "night" it is. Everything else reads `nightFactor` to decide
 * whether lamps, stars and fireworks belong.
 *
 * Time is Kochi time (IST, UTC+5:30) — the world is Kochi, so it keeps Kochi's
 * hours no matter where the visitor is.
 */
export type Daylight = {
  /** Hour of day in IST, fractional (13.5 = 13:30). */
  hour: number
  /** 0 = full daylight, 1 = full night. */
  nightFactor: number
  skyColor: Color
  fogColor: Color
  sunColor: Color
  hemiSkyColor: Color
  hemiGroundColor: Color
  waterColor: Color
  sunIntensity: number
  ambientIntensity: number
  hemiIntensity: number
  /** Where the key light sits — tracks the sun by day, the moon by night. */
  lightPosition: [number, number, number]
  /** Sun disc position, valid whenever the sun is up. */
  sunDiscPosition: [number, number, number]
  showStars: boolean
  showMoon: boolean
  showSun: boolean
}

type Keyframe = {
  hour: number
  sky: string
  fog: string
  sun: string
  hemiSky: string
  hemiGround: string
  water: string
  sunIntensity: number
  ambient: number
  hemi: number
  night: number
}

const NIGHT: Omit<Keyframe, 'hour'> = {
  sky: '#0b1a35',
  // Lifted well above the sky. Measured through the real tone-mapping chain,
  // the old #13243f resolved to 6% luminance -- darker than every surface in
  // the city, so everything past the mid-distance faded into a black band no
  // matter how bright the ground was. Distance should read as haze, not void.
  fog: '#2c4466',
  sun: '#b9cdf2',
  hemiSky: '#6a8cbd',
  hemiGround: '#7a6646',
  water: '#17334f',
  // Night levels are deliberately generous. The city's surfaces are genuinely
  // dark pigments after dark (#2e2b27 ground, #1d1f25 tar), and light multiplies
  // colour -- so at intensity 1.0 a dark material stays essentially black and
  // the world reads as empty. These numbers lift those surfaces into visible
  // range. This is a lit festival at night, not a dark one.
  sunIntensity: 1.7,
  ambient: 2.4,
  hemi: 2.1,
  night: 1,
}

/**
 * Ambient stays generous even at night — a pitch-black world is unreadable,
 * and this is a festival, not a horror game.
 */
const KEYFRAMES: Keyframe[] = [
  { hour: 0, ...NIGHT },
  { hour: 5, ...NIGHT },
  {
    hour: 6.3,
    sky: '#3b4a74',
    fog: '#6b6a8c',
    sun: '#ffb47a',
    hemiSky: '#7b86b5',
    hemiGround: '#6b5940',
    water: '#2b4a6b',
    sunIntensity: 1.5,
    ambient: 1.05,
    hemi: 1.0,
    night: 0.55,
  },
  {
    hour: 7.5,
    sky: '#86b2de',
    fog: '#aec9e4',
    sun: '#ffe6c6',
    hemiSky: '#a8c8ea',
    hemiGround: '#7a6a4a',
    water: '#3f7aa8',
    sunIntensity: 2.4,
    ambient: 1.1,
    hemi: 1.0,
    night: 0.08,
  },
  {
    hour: 12,
    sky: '#6aa9e4',
    fog: '#c2dcf4',
    sun: '#fff7e6',
    hemiSky: '#bcd9f2',
    hemiGround: '#8a7a56',
    water: '#3f86bd',
    sunIntensity: 3.2,
    ambient: 1.25,
    hemi: 1.1,
    night: 0,
  },
  {
    hour: 16.5,
    sky: '#7fb0dd',
    fog: '#c9dbea',
    sun: '#ffeccc',
    hemiSky: '#b4d0e8',
    hemiGround: '#8a7450',
    water: '#3f7fae',
    sunIntensity: 2.7,
    ambient: 1.2,
    hemi: 1.05,
    night: 0,
  },
  {
    hour: 18.2,
    sky: '#c3764f',
    fog: '#dba06d',
    sun: '#ff9a4a',
    hemiSky: '#d79a72',
    hemiGround: '#7a5a38',
    water: '#8a5a46',
    sunIntensity: 2.0,
    ambient: 1.1,
    hemi: 1.0,
    night: 0.18,
  },
  {
    hour: 19.2,
    sky: '#33406b',
    fog: '#4a5680',
    sun: '#9f8fd0',
    hemiSky: '#6b7aa8',
    hemiGround: '#5b4c33',
    water: '#2a3e5c',
    sunIntensity: 1.3,
    ambient: 1.0,
    hemi: 1.0,
    night: 0.72,
  },
  { hour: 20.2, ...NIGHT },
  { hour: 24, ...NIGHT },
]

const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** Fractional hour of day in IST, regardless of the visitor's own timezone. */
export function kochiHour(date: Date): number {
  const utcMs = date.getTime() + date.getTimezoneOffset() * 60_000
  const ist = new Date(utcMs + 5.5 * 3_600_000)
  return ist.getHours() + ist.getMinutes() / 60 + ist.getSeconds() / 3600
}

export function computeDaylight(date: Date): Daylight {
  return computeDaylightForHour(kochiHour(date))
}

/** Same model, driven by an explicit hour — used by the `?hour=` preview override. */
export function computeDaylightForHour(rawHour: number): Daylight {
  const hour = Math.min(Math.max(rawHour, 0), 24)

  let lower = KEYFRAMES[0]
  let upper = KEYFRAMES[KEYFRAMES.length - 1]
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    if (hour >= KEYFRAMES[i].hour && hour <= KEYFRAMES[i + 1].hour) {
      lower = KEYFRAMES[i]
      upper = KEYFRAMES[i + 1]
      break
    }
  }

  const span = upper.hour - lower.hour
  const t = span > 0 ? (hour - lower.hour) / span : 0

  const mix = (a: string, b: string) => new Color(a).lerp(new Color(b), t)
  const nightFactor = lerp(lower.night, upper.night, t)

  // Sun arc: up at ~06:15, down at ~18:15 — close enough to Kochi's year-round day.
  const angle = ((hour - 6.25) / 12) * Math.PI
  const sunDiscPosition: [number, number, number] = [
    Math.cos(angle) * 190,
    Math.sin(angle) * 140,
    -70,
  ]
  const moonPosition: [number, number, number] = [-130, 100, -160]

  const lightPosition: [number, number, number] = [
    lerp(sunDiscPosition[0], moonPosition[0], nightFactor),
    lerp(Math.max(sunDiscPosition[1], -40), moonPosition[1], nightFactor),
    lerp(sunDiscPosition[2], moonPosition[2], nightFactor),
  ]

  return {
    hour,
    nightFactor,
    skyColor: mix(lower.sky, upper.sky),
    fogColor: mix(lower.fog, upper.fog),
    sunColor: mix(lower.sun, upper.sun),
    hemiSkyColor: mix(lower.hemiSky, upper.hemiSky),
    hemiGroundColor: mix(lower.hemiGround, upper.hemiGround),
    waterColor: mix(lower.water, upper.water),
    sunIntensity: lerp(lower.sunIntensity, upper.sunIntensity, t),
    ambientIntensity: lerp(lower.ambient, upper.ambient, t),
    hemiIntensity: lerp(lower.hemi, upper.hemi, t),
    lightPosition,
    sunDiscPosition,
    showStars: nightFactor > 0.3,
    showMoon: nightFactor > 0.25,
    showSun: sunDiscPosition[1] > 2,
  }
}
