/**
 * The night grade: bloom, warmth, saturation and a hard black floor.
 *
 * Mount it with one line inside the `<Canvas>`, next to the lights:
 *
 *     import NightGrade from './grade'
 *     ...
 *     <NightGrade night={daylight.nightFactor} />
 *
 * `daylight.ts` carries the matching colour work -- a warm night keyframe and
 * the dusk ambient fix -- and takes effect with or without this component.
 * This is the half that makes a bulb glow rather than merely be bright.
 */

export { default, default as NightGrade, type NightGradeProps } from './NightGrade'
export {
  NightBloom,
  settingsForNight,
  BLOOM_WIDTH,
  SKIP_BELOW,
  type BloomSettings,
  type BloomCost,
} from './bloom'
