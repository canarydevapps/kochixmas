/**
 * THE AERIAL MAP: `/?view=map`. A straight-down orthographic view of both
 * lands, the canal, the island and the bridge, with every main place named, a
 * lettered/numbered grid ("move the stage to D7"), a compass and a scale bar.
 *
 * Its own root, mounted by `main.tsx` instead of `App`: no entry panel, no
 * room, no audio, no crowd. The 3D renders on demand (only when the view
 * moves, plus a slow heartbeat for anything that loads late), so it opens and
 * idles lightly on a weak laptop.
 *
 * Pan/zoom is ours, not a controls library's: the same three numbers (centre
 * x/z, metres per pixel) drive the orthographic camera AND the SVG overlay, so
 * the labels and grid can never drift off the picture.
 */

import { Canvas, useThree } from '@react-three/fiber'
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { lookDaylight, type LookName } from '../look'
import MapWorld from './MapWorld'
import { CELL, GRID_COLS, GRID_NORTH, GRID_ROWS, GRID_WEST, cellAt, columnName } from './grid'
import { MAP_LABELS, mapExtent, type MapLabel } from './labels'
import { FENCE_LANDS } from '../fence/plan'

type View = { cx: number; cz: number; mpp: number }

const MIN_MPP = 0.05
const MAX_MPP = 3
const CAMERA_HEIGHT = 400

function fitView(width: number, height: number): View {
  // The whole grid, so every cell name is on screen, widened to the content if it ever spills.
  const c = mapExtent()
  const e = {
    minX: Math.min(c.minX, GRID_WEST),
    maxX: Math.max(c.maxX, GRID_WEST + GRID_COLS * CELL),
    minZ: Math.min(c.minZ, GRID_NORTH),
    maxZ: Math.max(c.maxZ, GRID_NORTH + GRID_ROWS * CELL),
  }
  const pad = 12
  const w = e.maxX - e.minX + pad * 2
  const h = e.maxZ - e.minZ + pad * 2
  const mpp = Math.max(w / Math.max(1, width), h / Math.max(1, height))
  return { cx: (e.minX + e.maxX) / 2, cz: (e.minZ + e.maxZ) / 2, mpp }
}

/** Points the orthographic camera at the view, and redraws once. */
function CameraRig({ view }: { view: View }) {
  const camera = useThree((s) => s.camera)
  const invalidate = useThree((s) => s.invalidate)
  useEffect(() => {
    camera.position.set(view.cx, CAMERA_HEIGHT, view.cz)
    camera.up.set(0, 0, -1) // north at the top of the screen, east to the right
    camera.lookAt(view.cx, 0, view.cz)
    camera.zoom = 1 / view.mpp
    camera.updateProjectionMatrix()
    invalidate()
  }, [camera, invalidate, view])
  // Heartbeat: textures and geometry that arrive late get drawn.
  useEffect(() => {
    const id = window.setInterval(() => invalidate(), 1000)
    return () => window.clearInterval(id)
  }, [invalidate])
  return null
}

function initialLook(): LookName {
  const raw = new URLSearchParams(window.location.search).get('look')
  return raw === 'night' || raw === 'evening' ? raw : 'day'
}

type Placed = { label: MapLabel; px: number; py: number; tx: number; ty: number; w: number; h: number }

const FONT: Record<MapLabel['kind'], number> = { land: 22, place: 13, water: 13, minor: 11, fence: 11 }

/** Labels in screen space, nudged so the boxes do not sit on each other. */
function placeLabels(view: View, width: number, height: number): Placed[] {
  const placed: Placed[] = []
  const boxes: { x: number; y: number; w: number; h: number }[] = []
  const overlaps = (b: { x: number; y: number; w: number; h: number }) =>
    boxes.some((o) => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y)
  const order: MapLabel['kind'][] = ['land', 'place', 'water', 'fence', 'minor']
  const sorted = [...MAP_LABELS].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
  for (const label of sorted) {
    const px = width / 2 + (label.x - view.cx) / view.mpp
    const py = height / 2 + (label.z - view.cz) / view.mpp
    const size = FONT[label.kind]
    const w = label.text.length * size * 0.58 + 10
    const h = size + 8
    if (label.kind === 'land') {
      // Centred on its point, and claimed first so the place names keep off it.
      boxes.push({ x: px - w / 2, y: py - h + 4, w, h })
      placed.push({ label, px, py, tx: px, ty: py, w, h })
      continue
    }
    let best = { x: px + 8, y: py - h / 2, w, h }
    search: for (const r of [0, 12, 24, 38, 54, 72, 96]) {
      const candidates: [number, number][] = [
        [8 + r, -h / 2], [-w - 8 - r, -h / 2], [-w / 2, -h - 6 - r], [-w / 2, 6 + r],
        [8 + r, -h - 6 - r], [8 + r, 6 + r], [-w - 8 - r, -h - 6 - r], [-w - 8 - r, 6 + r],
      ]
      for (const [dx, dy] of candidates) {
        const b = { x: px + dx, y: py + dy, w, h }
        if (!overlaps(b)) {
          best = b
          break search
        }
      }
    }
    boxes.push({ ...best, w, h })
    placed.push({ label, px, py, tx: best.x, ty: best.y, w, h })
  }
  return placed
}

const INK: Record<MapLabel['kind'], string> = {
  land: '#ffffff',
  place: '#111827',
  water: '#0c4a6e',
  minor: '#374151',
  fence: '#7c2d12',
}

const DOT: Record<MapLabel['kind'], string> = {
  land: 'transparent',
  place: '#dc2626',
  water: '#0284c7',
  minor: '#7c3aed',
  fence: '#b45309',
}

function niceScale(mpp: number): number {
  const target = mpp * 120
  for (const m of [5, 10, 20, 25, 50, 100, 200, 250, 500]) if (m >= target) return m
  return 1000
}

export default function MapView() {
  const host = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight })
  const [view, setView] = useState<View>(() => fitView(window.innerWidth, window.innerHeight))
  const [look, setLook] = useState<LookName>(initialLook)
  const [showGrid, setShowGrid] = useState(true)
  const [showLabels, setShowLabels] = useState(true)
  const [hover, setHover] = useState<{ x: number; z: number } | null>(null)
  const [pinned, setPinned] = useState<{ x: number; z: number } | null>(null)
  const drag = useRef<{ x: number; y: number; cx: number; cz: number; moved: boolean } | null>(null)
  const daylight = useMemo(() => lookDaylight(look), [look])

  useEffect(() => {
    document.title = 'Kochi festival — aerial map'
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const toWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = host.current?.getBoundingClientRect()
      const sx = clientX - (rect?.left ?? 0)
      const sy = clientY - (rect?.top ?? 0)
      return { x: view.cx + (sx - size.w / 2) * view.mpp, z: view.cz + (sy - size.h / 2) * view.mpp }
    },
    [view, size],
  )
  const toScreen = (x: number, z: number) => [size.w / 2 + (x - view.cx) / view.mpp, size.h / 2 + (z - view.cz) / view.mpp] as const

  // Wheel zoom about the cursor. Non-passive so the page itself does not scroll.
  useEffect(() => {
    const el = host.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = el.getBoundingClientRect()
      const sx = event.clientX - rect.left - rect.width / 2
      const sy = event.clientY - rect.top - rect.height / 2
      setView((v) => {
        const mpp = Math.min(MAX_MPP, Math.max(MIN_MPP, v.mpp * Math.exp(event.deltaY * 0.0015)))
        // Keep the world point under the cursor fixed.
        const wx = v.cx + sx * v.mpp
        const wz = v.cz + sy * v.mpp
        return { cx: wx - sx * mpp, cz: wz - sy * mpp, mpp }
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, y: e.clientY, cx: view.cx, cz: view.cz, moved: false }
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (d) {
      const dx = e.clientX - d.x
      const dy = e.clientY - d.y
      if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true
      if (d.moved) setView((v) => ({ ...v, cx: d.cx - dx * v.mpp, cz: d.cz - dy * v.mpp }))
    }
    setHover(toWorld(e.clientX, e.clientY))
  }
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    drag.current = null
    if (d && !d.moved) setPinned(toWorld(e.clientX, e.clientY))
  }

  const placed = useMemo(() => (showLabels ? placeLabels(view, size.w, size.h) : []), [showLabels, view, size])
  const gridPx = CELL / view.mpp
  const scaleM = niceScale(view.mpp)
  const readout = pinned ?? hover
  const readoutCell = readout ? cellAt(readout.x, readout.z) : null
  const night = look !== 'day'
  const gridInk = night ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.28)'
  const gridText = night ? '#f8fafc' : '#0f172a'

  const [gx0, gy0] = toScreen(GRID_WEST, GRID_NORTH)
  const [gx1, gy1] = toScreen(GRID_WEST + GRID_COLS * CELL, GRID_NORTH + GRID_ROWS * CELL)
  const labelEvery = gridPx < 14 ? 4 : gridPx < 24 ? 2 : 1

  return (
    <div className="fixed inset-0 overflow-hidden bg-[#0b1220] font-sans text-[13px] select-none">
      <div
        ref={host}
        className="absolute inset-0 cursor-grab active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setHover(null)}
      >
        <Canvas orthographic frameloop="demand" dpr={[1, 1.5]} gl={{ antialias: true }} camera={{ position: [view.cx, CAMERA_HEIGHT, view.cz], near: 1, far: 1200, zoom: 1 / view.mpp }}>
          <CameraRig view={view} />
          <MapWorld daylight={daylight} />
        </Canvas>

        <svg className="pointer-events-none absolute inset-0" width={size.w} height={size.h}>
          {showGrid && (
            <g>
              {Array.from({ length: GRID_COLS + 1 }, (_, i) => {
                const x = gx0 + i * gridPx
                return <line key={`c${i}`} x1={x} y1={gy0} x2={x} y2={gy1} stroke={gridInk} strokeWidth={1} />
              })}
              {Array.from({ length: GRID_ROWS + 1 }, (_, i) => {
                const y = gy0 + i * gridPx
                return <line key={`r${i}`} x1={gx0} y1={y} x2={gx1} y2={y} stroke={gridInk} strokeWidth={1} />
              })}
              {/* Column letters along the top and bottom of the grid (or the screen edge). */}
              {Array.from({ length: GRID_COLS }, (_, i) => {
                if (i % labelEvery) return null
                const x = gx0 + (i + 0.5) * gridPx
                const top = Math.max(gy0 + 14, 14)
                return (
                  <text key={`ct${i}`} x={x} y={top} textAnchor="middle" fontSize={12} fontWeight={700} fill={gridText} stroke={night ? '#000' : '#fff'} strokeWidth={3} paintOrder="stroke">
                    {columnName(i)}
                  </text>
                )
              })}
              {Array.from({ length: GRID_ROWS }, (_, i) => {
                if (i % labelEvery) return null
                const y = gy0 + (i + 0.5) * gridPx + 4
                const left = Math.max(gx0 + 4, 4)
                return (
                  <text key={`rt${i}`} x={left} y={y} fontSize={12} fontWeight={700} fill={gridText} stroke={night ? '#000' : '#fff'} strokeWidth={3} paintOrder="stroke">
                    {i + 1}
                  </text>
                )
              })}
            </g>
          )}

          {/* The two fences, traced so each land's edge reads at any zoom. */}
          {FENCE_LANDS.map((land) => (
            <polyline
              key={land.id}
              points={land.posts.map((p) => toScreen(p.x, p.z).join(',')).join(' ')}
              fill="none"
              stroke="#f59e0b"
              strokeWidth={2}
              strokeDasharray="6 4"
              opacity={0.9}
            />
          ))}

          {placed.map(({ label, px, py, tx, ty, w, h }) =>
            label.kind === 'land' ? (
              <text
                key={label.id}
                x={px}
                y={py}
                textAnchor="middle"
                fontSize={FONT.land}
                fontWeight={800}
                fill="#ffffff"
                stroke="#0f172a"
                strokeWidth={4}
                paintOrder="stroke"
                opacity={0.85}
              >
                {label.text}
              </text>
            ) : (
              <g key={label.id}>
                <line
                  x1={px}
                  y1={py}
                  x2={Math.min(Math.max(px, tx), tx + w)}
                  y2={Math.min(Math.max(py, ty), ty + h)}
                  stroke="rgba(15,23,42,0.7)"
                  strokeWidth={1}
                />
                <circle cx={px} cy={py} r={4} fill={DOT[label.kind]} stroke="#fff" strokeWidth={1.5} />
                <rect x={tx} y={ty} width={w} height={h} rx={4} fill="rgba(255,255,255,0.88)" stroke={DOT[label.kind]} strokeWidth={1} />
                <text x={tx + 5} y={ty + h - 5} fontSize={FONT[label.kind]} fontWeight={label.kind === 'place' ? 700 : 600} fill={INK[label.kind]}>
                  {label.text}
                </text>
              </g>
            ),
          )}

          {pinned && (() => {
            const [x, y] = toScreen(pinned.x, pinned.z)
            return <circle cx={x} cy={y} r={6} fill="none" stroke="#e11d48" strokeWidth={2.5} />
          })()}
        </svg>
      </div>

      {/* Controls. */}
      <div className="absolute top-3 left-3 flex flex-col gap-2 rounded-lg bg-white/92 p-3 text-slate-900 shadow-lg">
        <div className="text-[15px] font-bold">Aerial map — both lands</div>
        <div className="flex flex-wrap gap-1.5">
          <button className="rounded bg-slate-900 px-2.5 py-1 font-semibold text-white" onClick={() => setView(fitView(size.w, size.h))}>
            Fit all
          </button>
          <button className="rounded bg-slate-200 px-2.5 py-1 font-semibold" onClick={() => setLook(look === 'day' ? 'night' : 'day')}>
            {look === 'day' ? 'Night' : 'Day'}
          </button>
          <button className="rounded bg-slate-200 px-2.5 py-1 font-semibold" onClick={() => setShowGrid(!showGrid)}>
            Grid {showGrid ? 'off' : 'on'}
          </button>
          <button className="rounded bg-slate-200 px-2.5 py-1 font-semibold" onClick={() => setShowLabels(!showLabels)}>
            Labels {showLabels ? 'off' : 'on'}
          </button>
        </div>
        <div className="text-[12px] text-slate-600">Drag to pan · scroll to zoom · click to pin a point</div>
        <div className="font-mono text-[13px]">
          {readout ? (
            <>
              <span className="font-bold">{readoutCell?.label ?? 'off grid'}</span>
              {'  '}x {readout.x.toFixed(1)} · z {readout.z.toFixed(1)}
              {pinned && <span className="text-rose-600"> (pinned)</span>}
            </>
          ) : (
            <span className="text-slate-500">hover the map for cell and x/z</span>
          )}
        </div>
        <div className="text-[11px] text-slate-500">Grid: {CELL} m squares · x east, z south</div>
      </div>

      {/* Compass. */}
      <div className="pointer-events-none absolute top-3 right-3 flex h-16 w-16 flex-col items-center justify-center rounded-full bg-white/92 text-slate-900 shadow-lg">
        <svg width="28" height="34" viewBox="0 0 28 34">
          <polygon points="14,0 24,30 14,23 4,30" fill="#dc2626" stroke="#7f1d1d" strokeWidth="1" />
        </svg>
        <div className="-mt-1 text-[12px] font-bold">N</div>
      </div>

      {/* Scale bar. */}
      <div className="pointer-events-none absolute right-3 bottom-3 rounded bg-white/92 px-3 py-2 text-slate-900 shadow-lg">
        <div className="h-2 border-x-2 border-b-2 border-slate-900" style={{ width: scaleM / view.mpp }} />
        <div className="mt-1 text-center text-[12px] font-semibold">{scaleM} m</div>
      </div>
    </div>
  )
}
