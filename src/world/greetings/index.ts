/**
 * Send a greeting: preset cards between nearby players.
 *
 *   presets.ts         the fixed list (index = wire code), append-only
 *   logic.ts           targeting, client rate-limit mirror, accept rule, storage format
 *   store.ts           shared state for the DOM overlay and the 3D layer
 *   GreetingsWorld.tsx click/tap targets on players + sparkles (inside the Canvas)
 *
 * The DOM half is src/components/greetings. Server half: server/greetings.mjs.
 */

export { default as GreetingsWorld, type GreetingsWorldProps } from './GreetingsWorld'
export { greetingsStore, useGreetings } from './store'
export { GREETING_PRESETS, MENU_PRESETS, WAVE_BACK_CODE, greetingFromCode } from './presets'
