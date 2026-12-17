/**
 * Minimum separation for a crowd that is sampled, not packed.
 *
 * WHY THIS EXISTS. The dance floor is filled by `sampleDanceFloorPoint`, which
 * draws independent points from a front-biased distribution. Independent points
 * clump: over 322 samples on a 473 m² floor the expected number of pairs within
 * 0.40 m of each other is around a hundred, and the measured figure was 117
 * pairs with the closest two 23.5 mm apart. From the air that is invisible and
 * the floor reads as a crush, which is why it survived three rewrites. From the
 * ground — now that the player walks up to the barricade — it is two people
 * occupying the same body.
 *
 * WHAT IT DOES NOT DO is thin the crowd. Rejection sampling (throw a dart, drop
 * it if it lands near someone) would have been four lines, and it would have
 * capped the front rows at the dart-throwing saturation density while quietly
 * moving the people it rejected to wherever there was room — which is to say it
 * would have flattened exactly the front-to-back gradient the floor exists to
 * show. This relaxes instead: every sampled point is kept, and pairs that are
 * too close push each OTHER apart, half the deficit each, until the constraint
 * is met or the iterations run out. The distribution is preserved because every
 * push is symmetric; the front simply gets a little deeper, which is what
 * happens to a real crush against a barricade.
 *
 * COST. Build time only, once, on a few hundred points. The uniform grid makes
 * each iteration O(n) rather than O(n²) — not because 322² matters, but because
 * the dance floor's head count is a tuning knob and someone will eventually
 * turn it to 2000.
 */

/**
 * Half the correction each of an overlapping pair takes.
 *
 * Exactly half, so the pair's centre of mass does not move and the sampled
 * distribution survives. Over-relaxing it (the usual SOR trick, 0.775 each) was
 * tried and measured: it converges no faster on this geometry and it rings —
 * at a 0.53 m target it ended WORSE than the plain half, at 0.40 m, because a
 * point bounced between two neighbours forever instead of settling between
 * them. Left at the textbook value on the strength of that measurement.
 */
const HALF_PUSH = 0.5

/** Writes a legal position for point `i` — clamp it back into the zone. */
export type SpacingClamp = (index: number, x: number, z: number, out: [number, number]) => void

/**
 * Pushes every pair closer than `minSep` apart, `iterations` times.
 *
 * `xs`/`zs` are modified in place. `clamp` is applied after every move, so the
 * constraint is always satisfied against the zone boundary and never against
 * the separation — a point wedged into a corner stays in the corner and its
 * neighbours move instead, which is the right way round.
 */
export function relaxSpacing(
  xs: Float64Array,
  zs: Float64Array,
  n: number,
  minSep: number,
  iterations: number,
  clamp: SpacingClamp,
): void {
  if (n < 2 || minSep <= 0) return

  const cell = minSep
  const out: [number, number] = [0, 0]
  // Reused between iterations: the grid is rebuilt each pass, but its storage
  // is not, because the point count never changes.
  const order = new Int32Array(n)
  const gx = new Int32Array(n)
  const gz = new Int32Array(n)

  for (let pass = 0; pass < iterations; pass++) {
    /* ---- bucket the points ------------------------------------------- */
    let minX = Infinity
    let minZ = Infinity
    let maxX = -Infinity
    let maxZ = -Infinity
    for (let i = 0; i < n; i++) {
      if (xs[i] < minX) minX = xs[i]
      if (xs[i] > maxX) maxX = xs[i]
      if (zs[i] < minZ) minZ = zs[i]
      if (zs[i] > maxZ) maxZ = zs[i]
    }
    const cols = Math.max(1, Math.floor((maxX - minX) / cell) + 1)
    const rows = Math.max(1, Math.floor((maxZ - minZ) / cell) + 1)
    const cells = cols * rows

    // Counting sort into cells.
    const counts = new Int32Array(cells + 1)
    for (let i = 0; i < n; i++) {
      const cx = Math.min(cols - 1, Math.max(0, Math.floor((xs[i] - minX) / cell)))
      const cz = Math.min(rows - 1, Math.max(0, Math.floor((zs[i] - minZ) / cell)))
      gx[i] = cx
      gz[i] = cz
      counts[cz * cols + cx + 1]++
    }
    for (let c = 0; c < cells; c++) counts[c + 1] += counts[c]
    // A separate write cursor, so `counts` stays usable as the row index.
    const head = new Int32Array(cells + 1)
    head.set(counts)
    for (let i = 0; i < n; i++) order[head[gz[i] * cols + gx[i]]++] = i

    /* ---- push overlapping pairs apart --------------------------------- */
    let worst = 0
    for (let i = 0; i < n; i++) {
      const cx = gx[i]
      const cz = gz[i]
      for (let oz = -1; oz <= 1; oz++) {
        const rz = cz + oz
        if (rz < 0 || rz >= rows) continue
        for (let ox = -1; ox <= 1; ox++) {
          const rx = cx + ox
          if (rx < 0 || rx >= cols) continue
          const c = rz * cols + rx
          for (let k = counts[c]; k < counts[c + 1]; k++) {
            const j = order[k]
            // Each pair once: the lower index does the work for both.
            if (j <= i) continue
            let dx = xs[j] - xs[i]
            let dz = zs[j] - zs[i]
            let d = Math.hypot(dx, dz)
            if (d >= minSep) continue
            if (d < 1e-6) {
              // Exactly coincident, which the sampler can produce: separate
              // them on a deterministic axis derived from the indices so the
              // floor is identical on every reload.
              const a = (i * 2.39996 + j * 0.7) % 6.283185307179586
              dx = Math.cos(a)
              dz = Math.sin(a)
              d = 1
            }
            const deficit = minSep - d
            if (deficit > worst) worst = deficit
            const ux = (dx / d) * deficit * HALF_PUSH
            const uz = (dz / d) * deficit * HALF_PUSH
            clamp(i, xs[i] - ux, zs[i] - uz, out)
            xs[i] = out[0]
            zs[i] = out[1]
            clamp(j, xs[j] + ux, zs[j] + uz, out)
            xs[j] = out[0]
            zs[j] = out[1]
          }
        }
      }
    }
    // Converged: every pair is at or past the target, so further passes are a
    // no-op. The floor reaches this in well under the iteration cap.
    if (worst <= 1e-4) return
  }
}

/**
 * The closest pair in a point set, in metres. Brute force O(n²) — it is a
 * diagnostic, called from the numeric checks and from nothing in the frame loop.
 */
export function closestPairDistance(
  xs: ArrayLike<number>,
  zs: ArrayLike<number>,
  n: number,
): number {
  let best = Infinity
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dx = xs[j] - xs[i]
      const dz = zs[j] - zs[i]
      const d2 = dx * dx + dz * dz
      if (d2 < best) best = d2
    }
  }
  return Math.sqrt(best)
}
