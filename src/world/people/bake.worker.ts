/**
 * Runs `bakeSkinRows` off the main thread. See bakeAsync.ts for why and for
 * the message shape; this side only bakes and hands the rows back by transfer.
 */

import { bakeSkinRows, type BakeInput } from './bake'

type Request = { id: number; input: BakeInput }

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Request>) => void) | null
  postMessage(message: unknown, transfer: Transferable[]): void
}

scope.onmessage = (event) => {
  const { id, input } = event.data
  try {
    const out = bakeSkinRows(input)
    scope.postMessage({ id, out }, [out.data.buffer])
  } catch (error) {
    scope.postMessage({ id, error: error instanceof Error ? error.message : String(error) }, [])
  }
}
