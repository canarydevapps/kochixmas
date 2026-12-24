/**
 * Ring toss, drawn in a small canvas: the stepped table seen from the counter.
 *
 * Mouse / touch: move to aim, press and hold to build power, let go to throw.
 * Keyboard: Left / Right to aim, hold Space (or Up) for power, let go to throw.
 *
 * The rules and the throw maths live in `world/stallgames/ringToss`; this
 * file only draws them and turns input into calls. The loop runs only while
 * the game is open and allocates nothing per frame.
 */
import { useEffect, useRef, type RefObject } from 'react'
import {
  FAR_V,
  NEAR_V,
  PEGS,
  RINGS_PER_ROUND,
  arcHeight,
  clampAim,
  flightSeconds,
  judgeToss,
  landingFor,
  powerAt,
  type TossResult,
} from '../../world/stallgames/ringToss'
import { ROUND_SECONDS } from '../../world/stallgames/config'
import { playClink, playThud } from '../../world/stallgames/sounds'
import { VIEW_H, VIEW_W, fitCanvas, pointerToView, type GameHandle, type GameProps } from './gameTypes'

/** Table surface: where each step starts (v) and how high it stands. */
const STEP_FROM = [0, 0.43, 0.68] as const
const STEP_TO = [0.43, 0.68, 1] as const
const STEP_RISE = [0, 0.12, 0.24] as const
const WOBBLE_SECONDS = 0.7
const END_DELAY = 1.1
const RING_COLOURS = ['#ffca28', '#ff7043', '#4fc3f7', '#ba68c8', '#aed581'] as const

function stepOf(v: number): number {
  return v >= STEP_FROM[2] ? 2 : v >= STEP_FROM[1] ? 1 : 0
}

/** Perspective: table (u, v, height) to canvas. */
const P = { x: 0, y: 0, s: 1 }
function project(u: number, v: number, h: number): typeof P {
  const s = 1 - 0.42 * v
  P.s = s
  P.x = VIEW_W / 2 + u * 250 * s
  P.y = 352 - v * 185 - h * 140 * s
  return P
}

type Ring = {
  active: boolean
  /** Landing spot. */
  u: number
  v: number
  /** Where it was thrown from. */
  fromU: number
  power: number
  thrownAt: number
  landedAt: number
  result: TossResult
  /** Has the landing been scored / sounded yet. */
  resolved: boolean
}

function makeRing(): Ring {
  return {
    active: false,
    u: 0,
    v: 0,
    fromU: 0,
    power: 0,
    thrownAt: 0,
    landedAt: 0,
    result: { kind: 'miss', peg: -1, points: 0 },
    resolved: false,
  }
}

export default function RingTossGame({
  handleRef,
  onHud,
  onClock,
  onAnnounce,
  onEnd,
}: GameProps & { handleRef: RefObject<GameHandle | null> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  // Latest callbacks, so the loop (set up once) never calls a stale one.
  const props = useRef({ onHud, onClock, onAnnounce, onEnd })
  useEffect(() => {
    props.current = { onHud, onClock, onAnnounce, onEnd }
  })

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    const rings: Ring[] = Array.from({ length: RINGS_PER_ROUND }, makeRing)
    const pointer = { x: VIEW_W / 2, y: 0 }
    let aim = 0
    let thrown = 0
    let score = 0
    let charging = false
    let chargeStart = 0
    let clock = 0
    let lastSecond = -1
    let finishedAt = -1
    let ended = false
    let last = performance.now()
    let frame = 0

    const now = () => clock

    const startCharge = () => {
      if (charging || thrown >= RINGS_PER_ROUND || finishedAt >= 0) return
      charging = true
      chargeStart = now()
    }

    const release = () => {
      if (!charging) return
      charging = false
      if (thrown >= RINGS_PER_ROUND || finishedAt >= 0) return
      const power = powerAt(now() - chargeStart)
      const landing = landingFor(aim, power)
      const ring = rings[thrown]
      ring.active = true
      ring.fromU = aim
      ring.u = landing.u
      ring.v = landing.v
      ring.power = power
      ring.thrownAt = now()
      ring.landedAt = ring.thrownAt + flightSeconds(power)
      ring.result = judgeToss(landing.u, landing.v)
      ring.resolved = false
      thrown++
      props.current.onHud(score, RINGS_PER_ROUND - thrown)
    }

    const busy = () => {
      for (const ring of rings) {
        if (!ring.active) continue
        const settleAt = ring.landedAt + (ring.result.kind === 'rim-on' || ring.result.kind === 'rim-off' ? WOBBLE_SECONDS : 0)
        if (now() < settleAt + 0.05) return true
      }
      return false
    }

    const resolve = (ring: Ring) => {
      ring.resolved = true
      const r = ring.result
      if (r.kind === 'ringer' || r.kind === 'rim-on') {
        score += r.points
        playClink()
        props.current.onAnnounce(`${r.kind === 'ringer' ? 'Ringer' : 'It dropped on'}, ${r.points} point${r.points === 1 ? '' : 's'}.`)
      } else {
        playThud()
        props.current.onAnnounce(r.kind === 'rim-off' ? 'It hit the rim and slid off.' : 'Missed.')
      }
      props.current.onHud(score, RINGS_PER_ROUND - thrown)
    }

    handleRef.current = {
      keyDown(event) {
        switch (event.code) {
          case 'ArrowLeft':
          case 'KeyA':
            aim = clampAim(aim - 0.06)
            return true
          case 'ArrowRight':
          case 'KeyD':
            aim = clampAim(aim + 0.06)
            return true
          case 'Space':
          case 'ArrowUp':
          case 'KeyW':
          case 'Enter':
            if (!event.repeat) startCharge()
            return true
          default:
            return false
        }
      },
      keyUp(event) {
        if (event.code === 'Space' || event.code === 'ArrowUp' || event.code === 'KeyW' || event.code === 'Enter') release()
      },
      score: () => score,
    }

    const aimFromPointer = () => {
      // The pointer's x on the front edge of the table is the aim.
      aim = clampAim((pointer.x - VIEW_W / 2) / 250)
    }
    const onPointerDown = (event: PointerEvent) => {
      canvas.setPointerCapture?.(event.pointerId)
      pointerToView(canvas, event.clientX, event.clientY, pointer)
      aimFromPointer()
      startCharge()
      event.preventDefault()
    }
    const onPointerMove = (event: PointerEvent) => {
      pointerToView(canvas, event.clientX, event.clientY, pointer)
      aimFromPointer()
    }
    const onPointerUp = () => release()
    const onBlur = () => {
      charging = false
    }
    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerup', onPointerUp)
    canvas.addEventListener('pointercancel', onPointerUp)
    window.addEventListener('blur', onBlur)

    /* ------------------------------------------------------------ drawing */

    const drawStep = (s: number) => {
      const a = project(-1.05, STEP_TO[s], STEP_RISE[s])
      const ax = a.x
      const ay = a.y
      const b = project(1.05, STEP_TO[s], STEP_RISE[s])
      const bx = b.x
      const c = project(1.05, STEP_FROM[s], STEP_RISE[s])
      const cx = c.x
      const cy = c.y
      const d = project(-1.05, STEP_FROM[s], STEP_RISE[s])
      const dx = d.x
      // Top face.
      ctx.fillStyle = s % 2 ? '#2e7d32' : '#256d2a'
      ctx.beginPath()
      ctx.moveTo(ax, ay)
      ctx.lineTo(bx, ay)
      ctx.lineTo(cx, cy)
      ctx.lineTo(dx, cy)
      ctx.closePath()
      ctx.fill()
      // Riser down to the step below (or the floor).
      const below = s === 0 ? -0.35 : STEP_RISE[s - 1]
      const e = project(1.05, STEP_FROM[s], below)
      ctx.fillStyle = '#1b4d1f'
      ctx.fillRect(dx, cy, cx - dx, e.y - cy)
    }

    const drawBottle = (u: number, v: number, h: number) => {
      const p = project(u, v, h)
      const s = p.s
      const x = p.x
      const y = p.y
      ctx.fillStyle = '#2f8f4e'
      ctx.fillRect(x - 8 * s, y - 34 * s, 16 * s, 34 * s)
      ctx.fillRect(x - 3.5 * s, y - 50 * s, 7 * s, 17 * s)
      ctx.fillStyle = 'rgba(255,255,255,0.35)'
      ctx.fillRect(x - 5 * s, y - 31 * s, 3 * s, 26 * s)
      ctx.fillStyle = '#c62828'
      ctx.fillRect(x - 4 * s, y - 53 * s, 8 * s, 4 * s)
    }

    const drawRingAt = (x: number, y: number, s: number, colour: string, tilt: number) => {
      ctx.strokeStyle = colour
      ctx.lineWidth = 4.5 * s
      ctx.beginPath()
      ctx.ellipse(x, y, 19 * s, 6.5 * s, tilt, 0, Math.PI * 2)
      ctx.stroke()
    }

    const drawLandedRing = (ring: Ring, index: number, t: number) => {
      const r = ring.result
      const colour = RING_COLOURS[index % RING_COLOURS.length]
      if (r.peg >= 0 && (r.kind === 'ringer' || r.kind === 'rim-on' || r.kind === 'rim-off')) {
        const peg = PEGS[r.peg]
        const base = STEP_RISE[peg.step]
        const since = t - ring.landedAt
        if (r.kind === 'ringer') {
          const p = project(peg.u, peg.v, base + 0.03)
          drawRingAt(p.x, p.y - 4 * p.s, p.s, colour, 0)
          return
        }
        if (since < WOBBLE_SECONDS) {
          // Caught on the rim: rocking about the neck, dying away.
          const p = project(peg.u, peg.v, base)
          const decay = 1 - since / WOBBLE_SECONDS
          drawRingAt(p.x, p.y - 48 * p.s, p.s, colour, Math.sin(since * 28) * 0.5 * decay)
          return
        }
        if (r.kind === 'rim-on') {
          const p = project(peg.u, peg.v, base + 0.03)
          drawRingAt(p.x, p.y - 4 * p.s, p.s, colour, 0)
          return
        }
        // Slid off: lying on the step just in front of the bottle.
        const offU = ring.u >= peg.u ? 0.09 : -0.09
        const p = project(peg.u + offU, Math.max(0, peg.v - 0.05), base)
        drawRingAt(p.x, p.y, p.s, colour, 0)
        return
      }
      const p = project(ring.u, ring.v, ring.v > 1 ? STEP_RISE[2] : STEP_RISE[stepOf(ring.v)])
      drawRingAt(p.x, p.y, p.s, colour, 0)
    }

    const draw = (t: number) => {
      const scale = fitCanvas(canvas)
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      // Back cloth and the prize shelf.
      ctx.fillStyle = '#5c1520'
      ctx.fillRect(0, 0, VIEW_W, VIEW_H)
      ctx.fillStyle = '#7b1f2b'
      for (let i = 0; i < 8; i++) ctx.fillRect(i * 80, 0, 40, 150)
      ctx.fillStyle = '#8a5a32'
      ctx.fillRect(90, 118, 460, 8)
      for (let i = 0; i < 5; i++) {
        const x = 140 + i * 90
        ctx.fillStyle = i % 2 ? '#f48fb1' : '#a0703f'
        ctx.beginPath()
        ctx.arc(x, 98, 17, 0, Math.PI * 2)
        ctx.arc(x, 72, 12, 0, Math.PI * 2)
        ctx.fill()
        ctx.beginPath()
        ctx.arc(x - 9, 62, 5, 0, Math.PI * 2)
        ctx.arc(x + 9, 62, 5, 0, Math.PI * 2)
        ctx.fill()
      }
      // Steps and bottles, back to front, with any rings on that step.
      for (let s = 2; s >= 0; s--) {
        drawStep(s)
        for (const peg of PEGS) if (peg.step === s) drawBottle(peg.u, peg.v, STEP_RISE[s])
        for (let i = 0; i < rings.length; i++) {
          const ring = rings[i]
          if (!ring.active || t < ring.landedAt) continue
          const step = ring.result.peg >= 0 ? PEGS[ring.result.peg].step : stepOf(Math.min(1, ring.v))
          if (step === s) drawLandedRing(ring, i, t)
        }
      }
      // The counter's front edge.
      ctx.fillStyle = '#8a5a32'
      ctx.fillRect(0, 352, VIEW_W, 14)
      ctx.fillStyle = '#c62828'
      for (let i = 0; i < 8; i++) ctx.fillRect(i * 80, 366, 40, 34)
      ctx.fillStyle = '#f4efe6'
      for (let i = 0; i < 8; i++) ctx.fillRect(i * 80 + 40, 366, 40, 34)

      // Rings in the air.
      for (let i = 0; i < rings.length; i++) {
        const ring = rings[i]
        if (!ring.active || t >= ring.landedAt) continue
        const k = (t - ring.thrownAt) / (ring.landedAt - ring.thrownAt)
        const u = ring.fromU + (ring.u - ring.fromU) * k
        const v = -0.12 + (ring.v + 0.12) * k
        const surface = STEP_RISE[stepOf(Math.min(1, Math.max(0, ring.v)))] * k
        const p = project(u, v, surface + 0.35 * (1 - k) + arcHeight(k, ring.power) * 2.2)
        drawRingAt(p.x, p.y, p.s, RING_COLOURS[i % RING_COLOURS.length], k * 6)
      }

      // The ring in your hand, and the aim line.
      if (thrown < RINGS_PER_ROUND && finishedAt < 0) {
        const near = project(aim, 0, 0)
        ctx.strokeStyle = 'rgba(255,255,255,0.28)'
        ctx.lineWidth = 2
        ctx.setLineDash(DASH)
        ctx.beginPath()
        ctx.moveTo(near.x, near.y)
        const far = project(aim, 1, STEP_RISE[2])
        ctx.lineTo(far.x, far.y)
        ctx.stroke()
        ctx.setLineDash(NO_DASH)
        const hand = project(aim, -0.12, 0.35)
        drawRingAt(hand.x, hand.y, hand.s, RING_COLOURS[thrown % RING_COLOURS.length], 0)
      }

      // Power meter, with a tick for each row of bottles.
      const power = charging ? powerAt(t - chargeStart) : 0
      ctx.fillStyle = 'rgba(15,23,42,0.75)'
      ctx.fillRect(16, 150, 22, 190)
      ctx.fillStyle = power > 0.8 ? '#ef5350' : power > 0.45 ? '#ffca28' : '#9ccc65'
      ctx.fillRect(19, 337 - 184 * power, 16, 184 * power)
      ctx.fillStyle = 'rgba(255,255,255,0.8)'
      for (const peg of ROW_V) {
        const y = 337 - 184 * ((peg - NEAR_V) / (FAR_V - NEAR_V))
        ctx.fillRect(12, y - 1, 30, 2)
      }
    }

    /* --------------------------------------------------------------- loop */

    const tick = (stamp: number) => {
      const dt = Math.min(0.1, Math.max(0, (stamp - last) / 1000))
      last = stamp
      clock += dt
      const t = clock

      for (const ring of rings) if (ring.active && !ring.resolved && t >= ring.landedAt) {
        // Rim results are scored once the wobble has decided.
        const wobble = ring.result.kind === 'rim-on' || ring.result.kind === 'rim-off'
        if (!wobble || t >= ring.landedAt + WOBBLE_SECONDS) resolve(ring)
        else if (t - ring.landedAt < dt + 1e-6) playThud()
      }

      const left = Math.max(0, Math.ceil(ROUND_SECONDS - t))
      if (left !== lastSecond) {
        lastSecond = left
        props.current.onClock(left)
      }
      if (finishedAt < 0 && !busy() && (thrown >= RINGS_PER_ROUND || left === 0)) {
        charging = false
        finishedAt = t
      }
      if (finishedAt >= 0 && !ended && t - finishedAt >= END_DELAY) {
        ended = true
        props.current.onEnd(score)
      }

      draw(t)
      if (!ended) frame = requestAnimationFrame(tick)
    }
    props.current.onHud(0, RINGS_PER_ROUND)
    frame = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(frame)
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointercancel', onPointerUp)
      window.removeEventListener('blur', onBlur)
      handleRef.current = null
    }
  }, [handleRef])

  return (
    <canvas
      ref={canvasRef}
      tabIndex={0}
      aria-label="Ring toss table. Move or use the left and right arrows to aim. Hold the button or Space to build power, let go to throw."
      className="block aspect-[16/10] w-full touch-none rounded-xl bg-[#5c1520] outline-none select-none focus-visible:ring-2 focus-visible:ring-amber-300"
    />
  )
}

const DASH = [6, 8]
const NO_DASH: number[] = []
/** v of each row of bottles, for the power meter's ticks. */
const ROW_V = [PEGS[0].v, PEGS[4].v, PEGS[7].v] as const
