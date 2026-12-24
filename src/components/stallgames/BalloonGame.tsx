/**
 * Balloon shoot, drawn in a small canvas: the board of balloons behind the
 * counter, a toy air gun in your hands.
 *
 * Mouse: move to aim, click to fire. Touch: drag to aim (the sight sits just
 * above your finger so you can see it), lift to fire. Keyboard: arrow keys to
 * aim, Space to fire.
 *
 * The rules and the hit test live in `world/stallgames/balloonShoot`; this
 * file only draws them and turns input into calls. The loop runs only while
 * the game is open and allocates nothing per frame.
 */
import { useEffect, useRef, type RefObject } from 'react'
import {
  BALLOON_COLOURS,
  GOLD_COLOUR,
  SHOTS_PER_ROUND,
  balloonX,
  balloonY,
  fireShot,
  handDrift,
  makeBoard,
} from '../../world/stallgames/balloonShoot'
import { ROUND_SECONDS } from '../../world/stallgames/config'
import { playPop, playShot } from '../../world/stallgames/sounds'
import { VIEW_H, VIEW_W, fitCanvas, pointerToView, type GameHandle, type GameProps } from './gameTypes'

/** The board's rectangle in the canvas. */
const BX = 40
const BY = 22
const BW = 560
const BH = 300
const ASPECT = BH / BW
const END_DELAY = 1.0
/** How far above a finger the sight sits, canvas units. */
const TOUCH_LIFT = 46
const PARTICLES = 96
const MARKS = SHOTS_PER_ROUND

export default function BalloonGame({
  handleRef,
  onHud,
  onClock,
  onAnnounce,
  onEnd,
}: GameProps & { handleRef: RefObject<GameHandle | null> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const props = useRef({ onHud, onClock, onAnnounce, onEnd })
  useEffect(() => {
    props.current = { onHud, onClock, onAnnounce, onEnd }
  })

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    const board = makeBoard()
    const total = board.length
    // Board units, 0..1 across and down.
    const aim = { x: 0.5, y: 0.45 }
    const drift = { x: 0, y: 0 }
    const pointer = { x: 0, y: 0 }
    let shots = 0
    let popped = 0
    let score = 0
    let clock = 0
    let lastSecond = -1
    let finishedAt = -1
    let ended = false
    let flashUntil = -1
    let last = performance.now()
    let frame = 0

    // Burst particles and pellet marks, preallocated.
    const px = new Float32Array(PARTICLES)
    const py = new Float32Array(PARTICLES)
    const pvx = new Float32Array(PARTICLES)
    const pvy = new Float32Array(PARTICLES)
    const plife = new Float32Array(PARTICLES)
    const pcolour: string[] = new Array<string>(PARTICLES).fill(GOLD_COLOUR)
    let nextParticle = 0
    const markX = new Float32Array(MARKS)
    const markY = new Float32Array(MARKS)
    let marks = 0

    const burst = (x: number, y: number, colour: string) => {
      for (let i = 0; i < 14; i++) {
        const k = nextParticle
        nextParticle = (nextParticle + 1) % PARTICLES
        const angle = (i / 14) * Math.PI * 2 + Math.random() * 0.4
        const speed = 90 + Math.random() * 140
        px[k] = x
        py[k] = y
        pvx[k] = Math.cos(angle) * speed
        pvy[k] = Math.sin(angle) * speed - 40
        plife[k] = 0.5 + Math.random() * 0.25
        pcolour[k] = colour
      }
    }

    const sightX = () => aim.x + drift.x
    const sightY = () => aim.y + drift.y

    const fire = () => {
      if (shots >= SHOTS_PER_ROUND || finishedAt >= 0) return
      shots++
      flashUntil = clock + 0.08
      playShot()
      const x = sightX()
      const y = sightY()
      const { hit, points } = fireShot(board, x, y, clock, ASPECT)
      if (hit >= 0) {
        popped++
        score += points
        const b = board[hit]
        playPop()
        burst(BX + balloonX(b, clock) * BW, BY + balloonY(b, clock) * BH, b.colour < 0 ? GOLD_COLOUR : BALLOON_COLOURS[b.colour])
        props.current.onAnnounce(points > 1 ? `Gold balloon! ${points} points.` : 'Pop! 1 point.')
      } else {
        if (marks < MARKS) {
          markX[marks] = x
          markY[marks] = y
          marks++
        }
        props.current.onAnnounce('Missed.')
      }
      props.current.onHud(score, SHOTS_PER_ROUND - shots)
    }

    const clampAim = () => {
      aim.x = Math.max(0.02, Math.min(0.98, aim.x))
      aim.y = Math.max(0.02, Math.min(0.98, aim.y))
    }

    handleRef.current = {
      keyDown(event) {
        const step = event.shiftKey ? 0.006 : 0.02
        switch (event.code) {
          case 'ArrowLeft':
          case 'KeyA':
            aim.x -= step
            break
          case 'ArrowRight':
          case 'KeyD':
            aim.x += step
            break
          case 'ArrowUp':
          case 'KeyW':
            aim.y -= step / ASPECT
            break
          case 'ArrowDown':
          case 'KeyS':
            aim.y += step / ASPECT
            break
          case 'Space':
          case 'Enter':
            if (!event.repeat) fire()
            return true
          default:
            return false
        }
        clampAim()
        return true
      },
      keyUp() {},
      score: () => score,
    }

    const aimAt = (event: PointerEvent) => {
      pointerToView(canvas, event.clientX, event.clientY, pointer)
      const lift = event.pointerType === 'mouse' ? 0 : TOUCH_LIFT
      aim.x = (pointer.x - BX) / BW
      aim.y = (pointer.y - lift - BY) / BH
      clampAim()
    }
    const onPointerDown = (event: PointerEvent) => {
      canvas.setPointerCapture?.(event.pointerId)
      aimAt(event)
      // A mouse fires on press; a finger aims while down and fires on lift.
      if (event.pointerType === 'mouse') fire()
      event.preventDefault()
    }
    const onPointerMove = (event: PointerEvent) => aimAt(event)
    const onPointerUp = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') {
        aimAt(event)
        fire()
      }
    }
    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerup', onPointerUp)

    /* ------------------------------------------------------------ drawing */

    const draw = (t: number, dt: number) => {
      const scale = fitCanvas(canvas)
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      ctx.fillStyle = '#10204a'
      ctx.fillRect(0, 0, VIEW_W, VIEW_H)
      // Cork board in a painted frame.
      ctx.fillStyle = '#1565c0'
      ctx.fillRect(BX - 12, BY - 12, BW + 24, BH + 24)
      ctx.fillStyle = '#b7865a'
      ctx.fillRect(BX, BY, BW, BH)
      ctx.fillStyle = 'rgba(0,0,0,0.08)'
      for (let i = 0; i < 14; i++) ctx.fillRect(BX + i * 40, BY, 20, BH)

      // Pellet marks where shots missed.
      ctx.fillStyle = '#3e2723'
      for (let i = 0; i < marks; i++) {
        ctx.beginPath()
        ctx.arc(BX + markX[i] * BW, BY + markY[i] * BH, 3, 0, Math.PI * 2)
        ctx.fill()
      }

      // Balloons on their strings.
      for (let i = 0; i < board.length; i++) {
        const b = board[i]
        if (b.popped) continue
        const x = BX + balloonX(b, t) * BW
        const y = BY + balloonY(b, t) * BH
        const r = b.radius * BW
        ctx.strokeStyle = 'rgba(255,255,255,0.6)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(x, y + r * 1.15)
        ctx.lineTo(BX + b.x * BW, BY + b.y * BH + r * 1.9)
        ctx.stroke()
        ctx.fillStyle = b.colour < 0 ? GOLD_COLOUR : BALLOON_COLOURS[b.colour]
        ctx.beginPath()
        ctx.ellipse(x, y, r * 0.92, r * 1.1, 0, 0, Math.PI * 2)
        ctx.fill()
        if (b.colour < 0) {
          ctx.strokeStyle = '#fff8e1'
          ctx.lineWidth = 2
          ctx.stroke()
        }
        ctx.fillStyle = 'rgba(255,255,255,0.45)'
        ctx.beginPath()
        ctx.ellipse(x - r * 0.32, y - r * 0.4, r * 0.2, r * 0.3, -0.5, 0, Math.PI * 2)
        ctx.fill()
      }

      // Bursts.
      for (let k = 0; k < PARTICLES; k++) {
        if (plife[k] <= 0) continue
        plife[k] -= dt
        pvy[k] += 420 * dt
        px[k] += pvx[k] * dt
        py[k] += pvy[k] * dt
        ctx.fillStyle = pcolour[k]
        ctx.fillRect(px[k] - 2.5, py[k] - 2.5, 5, 5)
      }

      // The counter and the gun, pointing at the sight.
      ctx.fillStyle = '#8a5a32'
      ctx.fillRect(0, 352, VIEW_W, 14)
      ctx.fillStyle = '#1565c0'
      for (let i = 0; i < 8; i++) ctx.fillRect(i * 80, 366, 40, 34)
      ctx.fillStyle = '#f4efe6'
      for (let i = 0; i < 8; i++) ctx.fillRect(i * 80 + 40, 366, 40, 34)

      const sx = BX + sightX() * BW
      const sy = BY + sightY() * BH
      const gx = VIEW_W / 2 + (sx - VIEW_W / 2) * 0.25
      const gy = 392
      const angle = Math.atan2(sy - gy, sx - gx)
      ctx.save()
      ctx.translate(gx, gy)
      ctx.rotate(angle)
      ctx.fillStyle = '#4e342e'
      ctx.fillRect(-10, -9, 60, 18)
      ctx.fillStyle = '#212121'
      ctx.fillRect(48, -4, 46, 8)
      if (t < flashUntil) {
        ctx.fillStyle = '#ffe082'
        ctx.beginPath()
        ctx.arc(98, 0, 9, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()

      // The sight.
      if (finishedAt < 0) {
        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.arc(sx, sy, 12, 0, Math.PI * 2)
        ctx.moveTo(sx - 20, sy)
        ctx.lineTo(sx - 6, sy)
        ctx.moveTo(sx + 6, sy)
        ctx.lineTo(sx + 20, sy)
        ctx.moveTo(sx, sy - 20)
        ctx.lineTo(sx, sy - 6)
        ctx.moveTo(sx, sy + 6)
        ctx.lineTo(sx, sy + 20)
        ctx.stroke()
        ctx.fillStyle = '#ff5252'
        ctx.fillRect(sx - 1.5, sy - 1.5, 3, 3)
      }
    }

    /* --------------------------------------------------------------- loop */

    const tick = (stamp: number) => {
      const dt = Math.min(0.1, Math.max(0, (stamp - last) / 1000))
      last = stamp
      clock += dt
      handDrift(clock, drift)

      const left = Math.max(0, Math.ceil(ROUND_SECONDS - clock))
      if (left !== lastSecond) {
        lastSecond = left
        props.current.onClock(left)
      }
      if (finishedAt < 0 && (shots >= SHOTS_PER_ROUND || popped >= total || left === 0)) finishedAt = clock
      if (finishedAt >= 0 && !ended && clock - finishedAt >= END_DELAY) {
        ended = true
        props.current.onEnd(score)
      }
      draw(clock, dt)
      if (!ended) frame = requestAnimationFrame(tick)
    }
    props.current.onHud(0, SHOTS_PER_ROUND)
    frame = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(frame)
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      handleRef.current = null
    }
  }, [handleRef])

  return (
    <canvas
      ref={canvasRef}
      tabIndex={0}
      aria-label="Balloon board. Move to aim and click to fire, or use the arrow keys to aim and Space to fire."
      className="block aspect-[16/10] w-full cursor-none touch-none rounded-xl bg-[#10204a] outline-none select-none focus-visible:ring-2 focus-visible:ring-amber-300"
    />
  )
}
