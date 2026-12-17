/**
 * Compatibility shim. The fireworks now live in `./sky`, which is where the
 * show script, the particle engine and the water reflection are.
 *
 * Kept as a re-export rather than deleted so Scene.tsx's existing
 * `import Fireworks from './Fireworks'` keeps working unchanged — moving a
 * module and editing the one file that mounts it are two changes, and only one
 * of them is mine to make.
 *
 * New code should import from `./sky` directly.
 */
export { default, defaultParticleBudget } from './sky'
export type { FireworksProps } from './sky'
