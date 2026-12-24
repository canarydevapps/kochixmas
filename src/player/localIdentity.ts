import { avatarPresetOrDefault } from './avatarPresets'

/**
 * Who the local visitor is, for the room socket.
 *
 * The same shape and the same reason as `localPose.ts`: the answer is decided
 * in one place (the entry panel, when the visitor presses Enter) and needed in
 * another that shares no React parent with it worth re-rendering (the socket's
 * handshake). So it is one mutable module-level object, written before the
 * room is enabled and read once per connection.
 *
 * It holds the two things about a body that other players have to be told and
 * that the palette tuple the socket is configured with does not carry: which
 * real person it is, and how tall that person stands.
 */
export type LocalIdentity = {
  /** Avatar id of the chosen person, e.g. `male-09`. Null before the first
   *  Enter, in which case the handshake sends none. */
  person: string | null
  /** Standing height in whole centimetres, or null before the first Enter. */
  heightCm: number | null
}

export const localIdentity: LocalIdentity = {
  person: null,
  heightCm: null,
}

/** Record who the visitor is entering as. Takes the profile's `avatarId`. */
export function setLocalIdentity(avatarId: string): void {
  const preset = avatarPresetOrDefault(avatarId)
  localIdentity.person = preset.person
  localIdentity.heightCm = Math.round(preset.heightM * 100)
}
