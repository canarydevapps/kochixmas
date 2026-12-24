/**
 * One greeting card, drawn in plain HTML/SVG: cream paper with a kasavu border
 * (the gold band of a Kerala set-mundu), a small drawing — an oil lamp, stars,
 * a tree, a clock — and the line itself.
 *
 * Used full size for a received card and small in the send menu and the
 * Cards list, so everything scales from the `size` prop.
 */

import type { CSSProperties, ReactNode } from 'react'

import type { CardMotif, GreetingPreset } from '../../world/greetings/presets'

const KASAVU = '#c9a227'
const KASAVU_DEEP = '#a07c12'

function Star({ x, y, r, fill }: { x: number; y: number; r: number; fill: string }) {
  const points: string[] = []
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5
    const rr = i % 2 === 0 ? r : r * 0.42
    points.push(`${(x + Math.cos(a) * rr).toFixed(2)},${(y + Math.sin(a) * rr).toFixed(2)}`)
  }
  return <polygon points={points.join(' ')} fill={fill} />
}

/** Nilavilakku: the brass standing lamp lit at every Kerala celebration. */
function Lamp({ accent }: { accent: string }) {
  return (
    <>
      <ellipse cx="24" cy="44" rx="11" ry="2.6" fill={KASAVU_DEEP} />
      <rect x="22.4" y="20" width="3.2" height="24" rx="1.2" fill={KASAVU} />
      <path d="M11 20 Q24 30 37 20 Z" fill={KASAVU} stroke={KASAVU_DEEP} strokeWidth="0.8" />
      <path d="M24 6 C27 11 27.5 14 24 18 C20.5 14 21 11 24 6 Z" fill="#ffb300" />
      <path d="M24 10 C25.4 12.5 25.4 14.5 24 16.2 C22.6 14.5 22.6 12.5 24 10 Z" fill={accent} />
    </>
  )
}

function MotifArt({ motif, accent }: { motif: CardMotif; accent: string }): ReactNode {
  switch (motif) {
    case 'lamp':
      return <Lamp accent="#fff3c4" />
    case 'stars':
      return (
        <>
          <Star x={24} y={22} r={13} fill={KASAVU} />
          <Star x={9} y={9} r={5} fill={accent} />
          <Star x={40} y={40} r={5} fill={accent} />
          <Star x={40} y={8} r={3} fill={KASAVU_DEEP} />
        </>
      )
    case 'tree':
      return (
        <>
          <path d="M24 6 L37 38 L11 38 Z" fill={accent} />
          <rect x="21.5" y="38" width="5" height="6" fill="#6d4c2f" />
          <Star x={24} y={7} r={5} fill={KASAVU} />
          <circle cx="20" cy="26" r="1.8" fill="#ffd54f" />
          <circle cx="28" cy="31" r="1.8" fill="#ff5252" />
        </>
      )
    case 'clock':
      return (
        <>
          <circle cx="24" cy="25" r="15" fill="#fffdf5" stroke={accent} strokeWidth="3" />
          <path d="M24 25 L24 14 M24 25 L24.2 13" stroke={accent} strokeWidth="2.6" strokeLinecap="round" />
          <Star x={42} y={7} r={4} fill={KASAVU} />
        </>
      )
    case 'moon':
      return (
        <>
          <path d="M30 8 A16 16 0 1 0 40 34 A12 12 0 1 1 30 8 Z" fill={KASAVU} />
          <Star x={10} y={12} r={4} fill={accent} />
          <Star x={14} y={34} r={3} fill={accent} />
        </>
      )
    case 'dance':
      return (
        <>
          <circle cx="24" cy="24" r="16" fill="none" stroke={accent} strokeWidth="2" strokeDasharray="3 4" />
          <path d="M18 34 L18 18 L30 14 L30 30" stroke={KASAVU_DEEP} strokeWidth="2.4" fill="none" />
          <circle cx="15.5" cy="34" r="3.6" fill={KASAVU_DEEP} />
          <circle cx="27.5" cy="30" r="3.6" fill={KASAVU_DEEP} />
        </>
      )
    case 'hands':
    case 'wave':
      return (
        <>
          <circle cx="24" cy="24" r="16" fill={accent} opacity="0.16" />
          <Star x={9} y={10} r={4} fill={KASAVU} />
          <Star x={40} y={38} r={4} fill={KASAVU} />
        </>
      )
  }
}

/** The gold-striped kasavu band along the top and bottom edge. */
function band(): CSSProperties {
  return {
    height: 5,
    background: `repeating-linear-gradient(90deg, ${KASAVU} 0 10px, ${KASAVU_DEEP} 10px 12px)`,
  }
}

type GreetingCardProps = {
  preset: GreetingPreset
  /** "from Asha", "to Asha", or nothing. */
  caption?: string
  size?: 'lg' | 'sm'
}

export default function GreetingCard({ preset, caption, size = 'lg' }: GreetingCardProps) {
  const large = size === 'lg'
  return (
    <div
      className="relative overflow-hidden rounded-xl text-left"
      style={{
        background: `radial-gradient(120% 90% at 100% 0%, ${preset.accent}14, transparent 60%), ${preset.paper}`,
        color: preset.ink,
        boxShadow: `inset 0 0 0 2px ${KASAVU}, inset 0 0 0 4px ${preset.paper}, inset 0 0 0 5px ${KASAVU}55`,
      }}
    >
      <div aria-hidden style={band()} />
      <div className={large ? 'flex items-center gap-3 px-3.5 py-3' : 'flex items-center gap-2 px-2.5 py-2'}>
        <svg
          aria-hidden
          viewBox="0 0 48 48"
          className={large ? 'h-12 w-12 shrink-0' : 'h-8 w-8 shrink-0'}
        >
          <MotifArt motif={preset.motif} accent={preset.accent} />
          {(preset.motif === 'hands' || preset.motif === 'wave') && (
            <text x="24" y="31" fontSize="20" textAnchor="middle">
              {preset.emoji}
            </text>
          )}
        </svg>
        <div className="min-w-0">
          <p
            className={
              large ? 'text-[0.95rem] leading-tight font-bold' : 'text-[0.78rem] leading-tight font-semibold'
            }
          >
            {preset.text} <span aria-hidden>{preset.emoji}</span>
          </p>
          {large && preset.subtitle !== undefined && (
            <p className="mt-0.5 text-[0.68rem] leading-snug opacity-75">{preset.subtitle}</p>
          )}
          {caption !== undefined && (
            <p
              className={large ? 'mt-1 truncate text-xs font-medium' : 'truncate text-[0.65rem] opacity-80'}
              style={{ color: preset.accent }}
            >
              {caption}
            </p>
          )}
        </div>
      </div>
      <div aria-hidden style={band()} />
    </div>
  )
}
