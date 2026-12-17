/**
 * Shared numeric invariant checks.
 *
 * Every assertion in here answers the same question in a different shape: did
 * this module emit a number a GPU can use? `expect(x).toBeCloseTo(y)` passes
 * for NaN against NaN in some matcher implementations and `toBeGreaterThan`
 * is silently false for NaN rather than failing loudly, so the checks below
 * are written as explicit scans that report WHERE the bad value is. An index
 * is the difference between "the walkway has a NaN" and a bug you can fix.
 */

export type Named = { readonly label: string }

/** Every element finite. Returns a human-readable failure, or null. */
export function findNonFinite(
  values: ArrayLike<number>,
  label: string,
  stride = 1,
): string | null {
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i] as number
    if (!Number.isFinite(v)) {
      const element = Math.floor(i / stride)
      const lane = i % stride
      return `${label}: non-finite ${String(v)} at index ${i} (element ${element}, component ${lane}) of ${values.length}`
    }
  }
  return null
}

export function expectAllFinite(values: ArrayLike<number>, label: string, stride = 1): void {
  const failure = findNonFinite(values, label, stride)
  if (failure !== null) throw new Error(failure)
}

/**
 * Triangle indices must address a vertex that exists. An out-of-range index is
 * not a visual glitch: WebGL either drops the draw call or reads garbage.
 */
export function expectIndicesInRange(
  indices: ArrayLike<number>,
  vertexCount: number,
  label: string,
): void {
  if (indices.length % 3 !== 0) {
    throw new Error(`${label}: index count ${indices.length} is not a multiple of 3`)
  }
  for (let i = 0; i < indices.length; i += 1) {
    const idx = indices[i] as number
    if (!Number.isInteger(idx) || idx < 0 || idx >= vertexCount) {
      throw new Error(
        `${label}: index[${i}] = ${String(idx)} is outside 0..${vertexCount - 1} (triangle ${Math.floor(i / 3)})`,
      )
    }
  }
}

/**
 * Normals must be unit length. A zero-length normal is the classic symptom of
 * a degenerate triangle; a non-unit one means somebody forgot to normalise and
 * every lighting term downstream is wrong by that factor.
 */
export function expectUnitNormals(
  normals: ArrayLike<number>,
  label: string,
  tolerance = 1e-3,
): void {
  if (normals.length % 3 !== 0) {
    throw new Error(`${label}: normal array length ${normals.length} is not a multiple of 3`)
  }
  let worst = 0
  let worstAt = -1
  for (let i = 0; i < normals.length; i += 3) {
    const x = normals[i] as number
    const y = normals[i + 1] as number
    const z = normals[i + 2] as number
    const len = Math.sqrt(x * x + y * y + z * z)
    if (!Number.isFinite(len)) {
      throw new Error(`${label}: normal ${i / 3} is non-finite (${x}, ${y}, ${z})`)
    }
    const error = Math.abs(len - 1)
    if (error > worst) {
      worst = error
      worstAt = i / 3
    }
  }
  if (worst > tolerance) {
    throw new Error(
      `${label}: normal ${worstAt} has length off by ${worst.toFixed(6)} (tolerance ${tolerance})`,
    )
  }
}

/** Nothing below the given floor. Reports the worst offender. */
export function expectNoneBelow(
  values: ArrayLike<number>,
  floor: number,
  label: string,
  stride = 3,
  component = 1,
): void {
  let worst = Infinity
  let worstAt = -1
  for (let i = component; i < values.length; i += stride) {
    const v = values[i] as number
    if (v < worst) {
      worst = v
      worstAt = Math.floor(i / stride)
    }
  }
  if (worstAt >= 0 && worst < floor) {
    throw new Error(`${label}: element ${worstAt} sits at ${worst}, below the floor ${floor}`)
  }
}

/** Bitwise-identical typed arrays. Used for determinism checks. */
export function expectIdentical(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  label: string,
): void {
  if (a.length !== b.length) {
    throw new Error(`${label}: lengths differ, ${a.length} vs ${b.length}`)
  }
  for (let i = 0; i < a.length; i += 1) {
    if (!Object.is(a[i], b[i])) {
      throw new Error(`${label}: differs at index ${i}: ${String(a[i])} vs ${String(b[i])}`)
    }
  }
}

/** A deterministic, well-distributed PRNG for tests that need a fixed seed. */
export function seededRng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
