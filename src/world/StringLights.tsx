import { Instance, Instances } from '@react-three/drei'
import { useMemo } from 'react'
import { Color } from 'three'
import {
  FESTIVE_COLORS,
  PROMENADE_DEPTH,
  PROMENADE_HEIGHT,
  PROMENADE_LENGTH,
} from './layout'

const SPAN = 14
const BULBS_PER_SPAN = 11
const SAG = 2.2
const HANG_HEIGHT = PROMENADE_HEIGHT + 6.4

type Bulb = {
  position: [number, number, number]
  color: Color
}

type StringLightsProps = {
  night: number
}

/** Festoon lights strung pole to pole along the promenade. */
export default function StringLights({ night }: StringLightsProps) {
  // Instance colours multiply the material colour, so this dims every bulb at once.
  const dim = useMemo(() => new Color().setScalar(0.22 + 0.78 * night), [night])

  const bulbs = useMemo(() => {
    const palette = FESTIVE_COLORS.map((hex) => new Color(hex))
    const spans = Math.floor(PROMENADE_LENGTH / SPAN)
    const result: Bulb[] = []

    for (let span = 0; span < spans; span++) {
      const x0 = -PROMENADE_LENGTH / 2 + span * SPAN
      for (let i = 0; i <= BULBS_PER_SPAN; i++) {
        const t = i / BULBS_PER_SPAN
        result.push({
          position: [
            x0 + t * SPAN,
            // Catenary-ish dip between the two poles.
            HANG_HEIGHT - SAG * 4 * t * (1 - t),
            PROMENADE_DEPTH - 1.5,
          ],
          color: palette[(span * (BULBS_PER_SPAN + 1) + i) % palette.length],
        })
      }
    }

    return result
  }, [])

  // A second run along the sea wall, facing the water.
  const waterSide = useMemo(
    () =>
      bulbs.map((bulb) => ({
        ...bulb,
        position: [bulb.position[0], bulb.position[1] - 1.4, 0.4] as [
          number,
          number,
          number,
        ],
      })),
    [bulbs],
  )

  const all = useMemo(() => [...bulbs, ...waterSide], [bulbs, waterSide])

  return (
    <Instances limit={all.length} frustumCulled={false}>
      <sphereGeometry args={[0.16, 8, 6]} />
      {/* Basic + untonemapped so every bulb reads as a hot point of colour. */}
      <meshBasicMaterial toneMapped={false} color={dim} />
      {all.map((bulb, i) => (
        <Instance key={`bulb-${i}`} position={bulb.position} color={bulb.color} />
      ))}
    </Instances>
  )
}
