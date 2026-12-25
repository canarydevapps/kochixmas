/**
 * three.js's own loading progress -- every TextureLoader, FileLoader and
 * GLTFLoader without a manager of its own reports to DefaultLoadingManager --
 * fed into the opening screen's progress as the 'assets' stage.
 *
 * Kept apart from progress.ts so that module stays free of three.js. Imported
 * for its side effect by the loading line (src/components/WorldLoading.tsx).
 *
 * The manager has one slot per callback. Whatever was there first (drei's
 * useProgress, if anything ever mounts it) is chained, not replaced.
 */

import { DefaultLoadingManager } from 'three'
import { reportStage } from './progress'

const before = DefaultLoadingManager.onProgress
DefaultLoadingManager.onProgress = (url, loaded, total) => {
  before?.(url, loaded, total)
  if (total > 0) reportStage('assets', loaded / total, [loaded, total])
}
