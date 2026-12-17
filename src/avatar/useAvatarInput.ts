import { useEffect, useMemo } from 'react'

/**
 * Avatar input, merged from three sources: keyboard, an on-screen thumbstick
 * (DOM, lives in src/components/TouchJoystick.tsx) and a gamepad.
 *
 * The live state is ONE module-level object that is mutated in place, never
 * replaced. A hook that returned a fresh object would have to re-render the app
 * on every keypress and stick wobble; the frame loop reads the same object every
 * frame instead, so input costs zero React renders. Nothing here should be used
 * as render state — read it inside useFrame.
 */

export type AvatarInputState = {
  /** -1 (back) .. 1 (forward), relative to the camera. */
  forward: number
  /** -1 (left) .. 1 (right), relative to the camera. */
  strafe: number
  /** Shift, a run toggle, or the gamepad's run button. */
  running: boolean
  /** Right-stick camera orbit, -1..1. Continuous axes, not deltas — the
   *  controller scales them by dt. Pointer drag is handled by the controller. */
  lookX: number
  lookY: number
  /** True while a touch thumbstick is being held. */
  pointerActive: boolean
}

const state: AvatarInputState = {
  forward: 0,
  strafe: 0,
  running: false,
  lookX: 0,
  lookY: 0,
  pointerActive: false,
}

const pressed = new Set<string>()
let joystickX = 0
let joystickY = 0
let joystickHeld = false
let joystickRun = false
let runLatched = false
let padForward = 0
let padStrafe = 0
let padRun = false

const clamp1 = (value: number) => (value < -1 ? -1 : value > 1 ? 1 : value)

/** Highest-magnitude wins, so a thumbstick never fights the keyboard. */
const merge = (a: number, b: number) => (Math.abs(a) >= Math.abs(b) ? a : b)

function recompute(): void {
  const keyForward =
    (pressed.has('KeyW') || pressed.has('ArrowUp') ? 1 : 0) -
    (pressed.has('KeyS') || pressed.has('ArrowDown') ? 1 : 0)
  const keyStrafe =
    (pressed.has('KeyD') || pressed.has('ArrowRight') ? 1 : 0) -
    (pressed.has('KeyA') || pressed.has('ArrowLeft') ? 1 : 0)

  state.forward = clamp1(merge(merge(keyForward, joystickY), padForward))
  state.strafe = clamp1(merge(merge(keyStrafe, joystickX), padStrafe))
  state.running =
    runLatched ||
    joystickRun ||
    padRun ||
    pressed.has('ShiftLeft') ||
    pressed.has('ShiftRight')
  state.pointerActive = joystickHeld
}

/* ------------------------------------------------------------------ *
 * Component-free API — anything can drive the avatar without React.
 * ------------------------------------------------------------------ */

/** Read the live state (same object every call; do not keep a copy of it). */
export function readAvatarInput(): Readonly<AvatarInputState> {
  return state
}

/**
 * Feed the thumbstick. x/y are normalised to the unit disc, y positive = push
 * forward (TouchJoystick already flips screen-space Y for you).
 */
export function setJoystickAxes(x: number, y: number): void {
  joystickX = clamp1(x)
  joystickY = clamp1(y)
  joystickHeld = true
  // Pushing the stick to its edge is the touch equivalent of holding Shift.
  joystickRun = Math.hypot(joystickX, joystickY) > 0.92
  recompute()
}

/** Thumbstick released — snaps back to centre. */
export function releaseJoystick(): void {
  joystickX = 0
  joystickY = 0
  joystickHeld = false
  joystickRun = false
  recompute()
}

/** Run toggle for an on-screen button. */
export function setRunLatched(running: boolean): void {
  runLatched = running
  recompute()
}

export function toggleRun(): boolean {
  runLatched = !runLatched
  recompute()
  return runLatched
}

/** Drop everything — call when the player leaves, or the window loses focus. */
export function resetAvatarInput(): void {
  pressed.clear()
  joystickX = 0
  joystickY = 0
  joystickHeld = false
  joystickRun = false
  runLatched = false
  padForward = 0
  padStrafe = 0
  padRun = false
  state.lookX = 0
  state.lookY = 0
  recompute()
}

/** Typing a name into the HUD must not walk the avatar across the square. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable
  )
}

let keyboardUsers = 0
let detachKeyboard: (() => void) | null = null

/**
 * Attach the keyboard listeners outside React. Ref-counted, so several hooks
 * (or a hook plus a plain script) share one set of listeners. Returns the
 * matching detach.
 */
export function attachAvatarKeyboard(): () => void {
  keyboardUsers += 1

  if (keyboardUsers === 1) {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTyping(event.target)) return
      pressed.add(event.code)
      recompute()
    }
    const onKeyUp = (event: KeyboardEvent) => {
      pressed.delete(event.code)
      recompute()
    }
    // Keys held while the tab loses focus never send keyup, which would leave
    // the avatar jogging into the sea forever.
    const onBlur = () => {
      pressed.clear()
      recompute()
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)

    detachKeyboard = () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      pressed.clear()
      recompute()
    }
  }

  let released = false
  return () => {
    if (released) return
    released = true
    keyboardUsers -= 1
    if (keyboardUsers <= 0) {
      keyboardUsers = 0
      detachKeyboard?.()
      detachKeyboard = null
    }
  }
}

const PAD_DEADZONE = 0.18

const deadzone = (value: number) =>
  Math.abs(value) < PAD_DEADZONE
    ? 0
    : (value - Math.sign(value) * PAD_DEADZONE) / (1 - PAD_DEADZONE)

/**
 * Poll connected gamepads. The Gamepad API has no events for axes, so this must
 * be called once per frame — the controller does it from useFrame rather than
 * starting a second animation loop.
 */
export function pollGamepad(): void {
  if (typeof navigator === 'undefined' || !navigator.getGamepads) return

  let found = false
  const pads = navigator.getGamepads()
  for (const pad of pads) {
    if (!pad || !pad.connected) continue
    found = true

    padStrafe = deadzone(pad.axes[0] ?? 0)
    padForward = -deadzone(pad.axes[1] ?? 0) // stick up is -1
    state.lookX = deadzone(pad.axes[2] ?? 0)
    state.lookY = deadzone(pad.axes[3] ?? 0)
    // A / cross, or clicking the left stick.
    padRun = (pad.buttons[0]?.pressed ?? false) || (pad.buttons[10]?.pressed ?? false)
    break
  }

  if (!found) {
    padStrafe = 0
    padForward = 0
    padRun = false
    state.lookX = 0
    state.lookY = 0
  }
  recompute()
}

/* ------------------------------------------------------------------ *
 * React entry point
 * ------------------------------------------------------------------ */

export type AvatarInputOptions = {
  /** Bind WASD/arrows/Shift. Default true. */
  keyboard?: boolean
}

/**
 * Returns the live input state. The object identity is STABLE and its fields are
 * mutated in place, so read it inside a frame loop:
 *
 *   const input = useAvatarInput()
 *   useFrame(() => { if (input.forward > 0) ... })
 */
export function useAvatarInput(options: AvatarInputOptions = {}): AvatarInputState {
  const { keyboard = true } = options

  useEffect(() => {
    if (!keyboard) return
    return attachAvatarKeyboard()
  }, [keyboard])

  // Identity never changes; useMemo only to make that explicit to readers.
  return useMemo(() => state, [])
}

export default useAvatarInput
