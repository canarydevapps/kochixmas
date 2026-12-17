/**
 * Where the room server lives.
 *
 * Its own file because two unrelated things need to agree on the answer: the
 * WebSocket in useRoom.ts, and the HTTP clock prime in timeSync.ts. Before this
 * was split out, the resolver was private to useRoom and the clock could only
 * be synced by a player who had already entered the world.
 */

const DEFAULT_URL = 'ws://localhost:8787'

/**
 * Turns whatever is in `VITE_ROOM_SERVER` into a WebSocket URL.
 *
 * Accepts `ws(s)://host`, `http(s)://host` and a bare `host:port`, because
 * whoever sets the variable at deploy time should not have to remember which,
 * and getting it wrong at five to midnight is not a recoverable mistake.
 */
export function resolveServerUrl(explicit?: string): string {
  // `import.meta.env` is typed loosely by Vite; read it as unknown so no `any`
  // leaks out of this file.
  const configured: unknown = import.meta.env.VITE_ROOM_SERVER
  const raw =
    explicit !== undefined && explicit.length > 0
      ? explicit
      : typeof configured === 'string' && configured.trim().length > 0
        ? configured.trim()
        : DEFAULT_URL

  if (raw.startsWith('ws://') || raw.startsWith('wss://')) return raw
  if (raw.startsWith('https://')) return `wss://${raw.slice('https://'.length)}`
  if (raw.startsWith('http://')) return `ws://${raw.slice('http://'.length)}`
  // Bare host: match the page, because a browser refuses ws:// from https://.
  const secure = typeof window !== 'undefined' && window.location.protocol === 'https:'
  return `${secure ? 'wss' : 'ws'}://${raw}`
}

/**
 * The same server over HTTP, for the `/time` endpoint.
 *
 * Derived from the WebSocket URL rather than configured separately so the two
 * cannot drift: one variable to set at deploy time, and a wss:// room server is
 * always an https:// origin.
 */
export function resolveHttpUrl(explicit?: string): string {
  const ws = resolveServerUrl(explicit)
  if (ws.startsWith('wss://')) return `https://${ws.slice('wss://'.length)}`
  if (ws.startsWith('ws://')) return `http://${ws.slice('ws://'.length)}`
  return ws
}
