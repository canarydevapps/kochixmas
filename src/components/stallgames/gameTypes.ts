/** What the overlay needs from a running mini-game. */
export type GameHandle = {
  /** A key went down while the game is open. Return true if the game used it. */
  keyDown(event: KeyboardEvent): boolean
  keyUp(event: KeyboardEvent): void
  /** Points so far, for a player who quits mid-round. */
  score(): number
}

export type GameProps = {
  /** Points and what is left (rings or shots), whenever either changes. */
  onHud(score: number, left: number): void
  /** Whole seconds left on the round clock, whenever it ticks over. */
  onClock(secondsLeft: number): void
  /** A short sentence for screen readers: "Ringer, 3 points." */
  onAnnounce(text: string): void
  /** The round is over. */
  onEnd(score: number): void
}

/** Logical canvas size; the element is scaled to fit and to the pixel ratio. */
export const VIEW_W = 640
export const VIEW_H = 400

/** Size the backing store to the element and the pixel ratio (capped at 2). */
export function fitCanvas(canvas: HTMLCanvasElement): number {
  const ratio = Math.min(2, window.devicePixelRatio || 1)
  const rect = canvas.getBoundingClientRect()
  const width = Math.max(1, Math.round(rect.width * ratio))
  const height = Math.max(1, Math.round((rect.width * VIEW_H * ratio) / VIEW_W))
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
  return width / VIEW_W
}

/** A pointer event's position in logical canvas units. */
export function pointerToView(canvas: HTMLCanvasElement, clientX: number, clientY: number, out: { x: number; y: number }): void {
  const rect = canvas.getBoundingClientRect()
  out.x = ((clientX - rect.left) / Math.max(1, rect.width)) * VIEW_W
  out.y = ((clientY - rect.top) / Math.max(1, rect.height)) * VIEW_H
}
