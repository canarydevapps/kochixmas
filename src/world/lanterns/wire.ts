/**
 * The lantern's two frames on the room socket. Client half; the server half is
 * `server/lanterns.mjs`.
 *
 *   -> sl  {t:'sl', x:dm, z:dm, s:seed}
 *          "I let a lantern go here, with this seed." Nothing else: no name, no
 *          wish, no text of any kind. The wish never leaves the device.
 *   <- sl  {t:'sl', i:playerId, x:dm, z:dm, s:seed, a:ageMs}
 *          Someone in the room let one go `a` ms ago (0 when live; more for the
 *          backlog a newly arrived player is sent).
 *
 * Positions are decimetres, like every other position on this socket.
 */

import { MSG, dequantPos, quantPos } from '../../net/protocol'
import { LANTERN_LIFE_MS, LANTERN_SEED_MAX } from './config'

/** Every server frame of this type starts with exactly this (the server
 *  always writes `t` first), which lets the socket handler route it without
 *  parsing every snapshot twice. */
export const LANTERN_FRAME_PREFIX = `{"t":"${MSG.LANTERN}"`

export function isLanternFrame(text: string): boolean {
  return text.startsWith(LANTERN_FRAME_PREFIX)
}

/** The release frame. Takes only a position and a seed, by design. */
export function encodeLanternRelease(x: number, z: number, seed: number): string {
  return JSON.stringify({ t: MSG.LANTERN, x: quantPos(x), z: quantPos(z), s: seed })
}

export type InboundLantern = {
  id: string
  x: number
  z: number
  seed: number
  ageMs: number
}

/** Parses a server lantern frame. Never throws; null for anything unusable. */
export function decodeLanternFrame(text: string): InboundLantern | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const raw = parsed as Record<string, unknown>
  if (raw.t !== MSG.LANTERN || typeof raw.i !== 'string' || raw.i.length === 0) return null
  const x = raw.x
  const z = raw.z
  const s = raw.s
  if (typeof x !== 'number' || typeof z !== 'number' || typeof s !== 'number') return null
  if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isInteger(s)) return null
  if (s < 0 || s > LANTERN_SEED_MAX) return null
  const age = typeof raw.a === 'number' && Number.isFinite(raw.a) ? raw.a : 0
  if (age < 0 || age >= LANTERN_LIFE_MS) return null
  return { id: raw.i, x: dequantPos(x), z: dequantPos(z), seed: s, ageMs: age }
}
