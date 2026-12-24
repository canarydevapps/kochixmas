/**
 * Festival tokens: the one currency of the fair.
 *
 * Players earn tokens (playing stall games, collecting passport stamps, finding
 * stars) and spend them (food, game rounds). Tokens are play money: never
 * bought, never worth anything outside the world, kept only in this browser.
 *
 * Shared by every activity, so the rules live here and nowhere else:
 *   - start with START_BALANCE on a first visit;
 *   - balance never goes below 0 and is capped at MAX_BALANCE;
 *   - `spend` refuses (returns false) when the balance is short;
 *   - every change is saved to localStorage and announced to subscribers.
 */

export const START_BALANCE = 50
export const MAX_BALANCE = 9999
const KEY = 'kochixmas.tokens.v1'

export type WalletState = {
  balance: number
  /** Total ever earned, for a "tokens earned" line. */
  earned: number
}

const listeners = new Set<() => void>()
let state: WalletState = load()

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function load(): WalletState {
  const raw = storage()?.getItem(KEY)
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<WalletState>
      const balance = Number(parsed.balance)
      const earned = Number(parsed.earned)
      if (Number.isFinite(balance) && Number.isFinite(earned)) {
        return { balance: clamp(Math.round(balance)), earned: Math.max(0, Math.round(earned)) }
      }
    } catch {
      // A corrupt entry starts over.
    }
  }
  return { balance: START_BALANCE, earned: 0 }
}

function clamp(n: number): number {
  return Math.min(MAX_BALANCE, Math.max(0, n))
}

function save(next: WalletState): void {
  state = next
  try {
    storage()?.setItem(KEY, JSON.stringify(state))
  } catch {
    // Private mode or full storage: the wallet still works for this visit.
  }
  for (const listener of listeners) listener()
}

export function walletState(): WalletState {
  return state
}

/** Add tokens. Non-positive or non-finite amounts are ignored. */
export function earnTokens(amount: number): void {
  if (!Number.isFinite(amount) || amount <= 0) return
  const add = Math.round(amount)
  save({ balance: clamp(state.balance + add), earned: state.earned + add })
}

/** Take tokens if the balance covers it. Returns whether it did. */
export function spendTokens(amount: number): boolean {
  if (!Number.isFinite(amount) || amount < 0) return false
  const cost = Math.round(amount)
  if (cost > state.balance) return false
  save({ balance: state.balance - cost, earned: state.earned })
  return true
}

export function subscribeWallet(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** For tests: forget the saved wallet and start fresh. */
export function resetWallet(): void {
  try {
    storage()?.removeItem(KEY)
  } catch {
    // ignore
  }
  save({ balance: START_BALANCE, earned: 0 })
}
