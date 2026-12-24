/**
 * One passport stamp, drawn in SVG: a double ring with the landmark's name set
 * round the top, a little icon in the middle and the year underneath. Inked
 * (collected) or as a faint dashed outline (still to find).
 *
 * The ink is roughened with a tiny turbulence filter so it reads as rubber on
 * paper rather than as a vector badge. Each stamp sits at its own slight angle,
 * fixed per landmark so it does not wobble between renders.
 */

import { useId } from 'react'
import type { StampIcon } from '../../world/passport'
import { stampTilt } from './stampTilt'

/** 24x24 stroke icons. */
const ICON_PATHS: Record<StampIcon | 'star', string> = {
  bridge: 'M2 17h20 M4 17Q12 3 20 17 M8 17v-5.5 M12 17V9.5 M16 17v-5.5 M3 20.5q2-1.2 4 0t4 0 4 0 4 0',
  effigy:
    'M12 2.5l3.6 5H8.4z M7.5 7.5h9 M12 8.6a2.3 2.3 0 1 1 0 4.6a2.3 2.3 0 1 1 0-4.6 M9 21l1-7.5h4l1 7.5 M10 15l-4-2 M14 15l4-2',
  stage: 'M3 20h18 M4.5 20V10h15v10 M3 10l9-6 9 6 M9 20v-4h6v4 M12 7.2v.1',
  tree: 'M3 11.5c0-3.2 4-5.5 9-5.5s9 2.3 9 5.5c0 1.4-1.6 2-3.5 2h-11c-1.9 0-3.5-.6-3.5-2z M12 13.5V21 M8.5 21h7 M12 16.5l-2.5-3 M12 16l2.5-2.5',
  music: 'M9 18V5.5l10-2.5v12.5 M7 15.5a2.2 2.2 0 1 1 0 4.4a2.2 2.2 0 1 1 0-4.4 M17 13a2.2 2.2 0 1 1 0 4.4a2.2 2.2 0 1 1 0-4.4',
  food: 'M4.5 10h11v4.5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z M15.5 11.5h1.8a2.2 2.2 0 0 1 0 4.4h-1.8 M8 3.5c0 1.7 1.6 1.7 1.6 3.5 M12 3.5c0 1.7 1.6 1.7 1.6 3.5 M3 21.5h15',
  swing: 'M3 21L7 4h10l4 17 M7 4h10 M10 4v10.5 M14 4v10.5 M9 14.5h6',
  fort: 'M4 21V9.5h2.5v2h2v-2h2v2h3v-2h2v2h2v-2H20V21z M10 21v-4a2 2 0 0 1 4 0v4 M7 4v5.5 M7 4l3 1.2L7 6.4',
  boat: 'M3 15.5h18l-3 4.5H6z M12 15.5V3.5 M12 3.5l6.5 10H12 M12 5.5l-5 8h5',
  palm: 'M12.5 21c0-4.5.2-8.5 1-11.5 M13.5 9.5c-2.5-2.8-6.8-3-9-1 M13.5 9.5c2.6-2.6 6.6-2.6 8.5-.5 M13.5 9.5c-.6-3-3.6-5.3-7-5.5 M13.5 9.5c1-3 3.8-5 7-5 M9 21h7',
  star: 'M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4L2.8 9.5l6.4-.8z',
}

export function StampGlyph({
  icon,
  size = 24,
  className,
}: {
  icon: StampIcon | 'star'
  size?: number
  className?: string
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d={ICON_PATHS[icon]} />
    </svg>
  )
}


type StampSealProps = {
  id: string
  name: string
  icon: StampIcon | 'star'
  ink: string
  /** Inked, or the faint outline of a stamp still to find. */
  inked: boolean
  /** Line under the icon. */
  footer?: string
  className?: string
  tilt?: boolean
}

export default function StampSeal({
  id,
  name,
  icon,
  ink,
  inked,
  footer = 'KOCHI 2027',
  className,
  tilt = true,
}: StampSealProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const arcId = `arc-${uid}`
  const roughId = `rough-${uid}`
  const colour = inked ? ink : 'rgba(92, 64, 36, 0.28)'
  const angle = tilt && inked ? stampTilt(id) : 0

  return (
    <svg
      viewBox="0 0 120 120"
      className={className}
      role="img"
      aria-label={inked ? `${name} stamp` : `${name}, not stamped yet`}
      style={{ transform: `rotate(${angle}deg)` }}
    >
      <defs>
        <path id={arcId} d="M 22 60 A 38 38 0 0 1 98 60" />
        {inked && (
          <filter id={roughId} x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed={id.length} />
            <feDisplacementMap in="SourceGraphic" scale="1.6" />
          </filter>
        )}
      </defs>
      <g
        filter={inked ? `url(#${roughId})` : undefined}
        fill="none"
        stroke={colour}
        opacity={inked ? 0.92 : 1}
      >
        <circle cx="60" cy="60" r="55" strokeWidth={inked ? 4 : 2} strokeDasharray={inked ? undefined : '5 5'} />
        <circle cx="60" cy="60" r="47" strokeWidth={inked ? 1.6 : 1} strokeDasharray={inked ? undefined : '3 4'} />
        {inked && (
          <>
            <path d="M 20 70 L 30 70 M 90 70 L 100 70" strokeWidth="1.4" />
            <text
              fill={colour}
              stroke="none"
              fontSize="10.5"
              fontWeight="800"
              letterSpacing="1.2"
              fontFamily="ui-sans-serif, system-ui, 'Segoe UI', sans-serif"
            >
              <textPath href={`#${arcId}`} startOffset="50%" textAnchor="middle">
                {name.toUpperCase()}
              </textPath>
            </text>
            <text
              x="60"
              y="96"
              fill={colour}
              stroke="none"
              fontSize="8"
              fontWeight="700"
              letterSpacing="1.6"
              textAnchor="middle"
              fontFamily="ui-sans-serif, system-ui, 'Segoe UI', sans-serif"
            >
              {footer}
            </text>
          </>
        )}
        <g transform="translate(42 44) scale(1.5)" strokeWidth={inked ? 1.7 : 1.4} strokeLinecap="round" strokeLinejoin="round">
          <path d={ICON_PATHS[icon]} />
        </g>
      </g>
    </svg>
  )
}
