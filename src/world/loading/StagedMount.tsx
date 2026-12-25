/**
 * Mounts the world a part at a time, so the driver can compile shader programs
 * WHILE the rest of the scene is still being built instead of after it.
 *
 * THE PROBLEM, MEASURED (production build, cold, Intel UHD laptop): opening
 * the world was three waits in a row -- the scene build (13-28 s of main
 * thread, one task), then every shader program compiling on the driver's
 * threads (14-23 s, the main thread IDLE throughout), then the first frame's
 * uploads. The GPU sat idle while the CPU built, then the CPU sat idle while
 * the GPU compiled.
 *
 * THE FIX. The first commit mounts only what the programs depend on: every
 * light (three keys each lit program on the scene's light COUNT, so a program
 * compiled before the last light arrives is thrown away and built again), the
 * fog and background, the frame owner (NightGrade) and the camera rig. The
 * rest follows one part per frame. ShaderWarmup hands each part's new
 * materials to the driver the frame after it mounts, so the driver works
 * through the first parts' programs while the main thread builds the next.
 * Nothing is drawn until every part is in and every program is ready -- the
 * same single reveal as before (`isStaging`, loading/staging.ts).
 *
 * WHAT GOES IN THE FIRST COMMIT, and why it is a list:
 *   - every host element that is not a `<group>`: lights, `<color>`, `<fog>`
 *     (they `attach` to the scene), the sun and moon discs;
 *   - fragments (the camera rig);
 *   - the component types in `upfront`: the frame owner, the camera
 *     controller, and every component that carries a light.
 * `<group>` elements are opened and their children staged one by one, so a
 * group holding one lit component and eight unlit ones costs one part up
 * front, not nine.
 *
 * A component that adds a light but is not in `upfront` is still CORRECT:
 * ShaderWarmup notices the light count moved after it compiled and compiles
 * the scene again before the first frame. It is only slower, and in a dev
 * build this says which part did it.
 *
 * KEYS. The children are always rendered through the same transformation
 * (`Children.toArray`, groups cloned with their staged children), during
 * staging and after it, so finishing never remounts anything.
 *
 * `/?nofix=staging` mounts everything in one commit, as before.
 */

import { useFrame } from '@react-three/fiber'
import {
  Children,
  Fragment,
  cloneElement,
  isValidElement,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react'
import { fixDisabled } from '../perf/switches'
import { stagingBegin, stagingEnd, stagingProgress } from './staging'

type AnyElement = ReactElement<{ children?: ReactNode }>

type Props = {
  children: ReactNode
  /** Component types mounted in the first commit (see the header). */
  upfront: readonly unknown[]
}

/** One stageable thing: a top-level child, or one child of a top-level group. */
type Unit = { top: number; inner: number; element: AnyElement; first: boolean }

function nameOf(element: AnyElement): string {
  const type = element.type as string | { displayName?: string; name?: string; type?: { name?: string } }
  if (typeof type === 'string') return type
  return type.displayName || type.name || type.type?.name || 'component'
}

function isGroup(node: ReactNode): node is AnyElement {
  return isValidElement(node) && node.type === 'group'
}

function isFirst(element: AnyElement, upfront: readonly unknown[]): boolean {
  if (typeof element.type === 'string') return element.type !== 'group'
  if (element.type === Fragment) return true
  return upfront.includes(element.type)
}

/** The units, in mount order: first-commit units, then the rest in JSX order. */
export function planUnits(top: readonly ReactNode[], upfront: readonly unknown[]): Unit[] {
  const first: Unit[] = []
  const later: Unit[] = []
  top.forEach((node, t) => {
    if (!isValidElement(node)) return
    if (isGroup(node)) {
      Children.toArray(node.props.children).forEach((child, i) => {
        if (!isValidElement(child)) return
        const unit = { top: t, inner: i, element: child as AnyElement, first: isFirst(child as AnyElement, upfront) }
        ;(unit.first ? first : later).push(unit)
      })
      return
    }
    const unit = { top: t, inner: -1, element: node as AnyElement, first: isFirst(node as AnyElement, upfront) }
    ;(unit.first ? first : later).push(unit)
  })
  return [...first, ...later]
}

/** Count of lights in the scene, by kind and shadow: what three keys programs on. */
function lightSignature(root: { traverseVisible(cb: (o: unknown) => void): void }): string {
  const counts: Record<string, number> = {}
  root.traverseVisible((o) => {
    const light = o as { isLight?: boolean; type?: string; castShadow?: boolean; map?: unknown }
    if (light.isLight !== true) return
    const key = `${light.type}${light.castShadow ? '+s' : ''}${light.map ? '+m' : ''}`
    counts[key] = (counts[key] ?? 0) + 1
  })
  return Object.keys(counts)
    .sort()
    .map((k) => `${k}:${counts[k]}`)
    .join(',')
}

const OFF = fixDisabled('staging')

/**
 * Parts revealed per frame start at one; while each commit stays this cheap,
 * the next frame takes twice as many (up to MAX_BATCH). Tiny parts -- a survey
 * ring, a sign -- then do not cost a frame each.
 */
const CHEAP_COMMIT_MS = 12
const MAX_BATCH = 8

export default function StagedMount({ children, upfront }: Props) {
  const top = Children.toArray(children)
  const units = planUnits(top, upfront)
  const firstCount = units.filter((u) => u.first).length

  const [revealed, setRevealed] = useState(() => (OFF ? units.length : firstCount))
  const done = revealed >= units.length
  /** performance.now() when the pending reveal was asked for; 0 when none is pending. */
  const asked = useRef(0)
  const batch = useRef(1)
  const begun = useRef(false)
  const finished = useRef(false)
  const before = useRef(revealed)
  const lights = useRef<string | null>(null)
  const sceneRef = useRef<{ traverseVisible(cb: (o: unknown) => void): void } | null>(null)

  const shown = new Set<Unit>(units.slice(0, revealed))

  useLayoutEffect(() => {
    if (finished.current) return
    if (!begun.current) {
      begun.current = true
      stagingBegin(units.length - firstCount)
    }
    if (asked.current > 0) {
      const took = performance.now() - asked.current
      batch.current = took < CHEAP_COMMIT_MS ? Math.min(batch.current * 2, MAX_BATCH) : 1
      asked.current = 0
    }
    if (import.meta.env.DEV && sceneRef.current !== null) {
      // A part that adds a light after the first commit makes every lit
      // program compiled so far stale. Still correct (see the header), but
      // say which part, so it can join `upfront`.
      const now = lightSignature(sceneRef.current)
      if (lights.current !== null && now !== lights.current && revealed > before.current) {
        const names = units.slice(before.current, revealed).map((u) => nameOf(u.element))
        console.warn(
          `[StagedMount] the light count changed after the first commit, in: ${names.join(', ')}. ` +
            'Add the component that carries the light to `upfront` in Scene.tsx, or the opening compiles lit shaders twice.',
        )
      }
      lights.current = now
    }
    before.current = revealed
    if (done) {
      finished.current = true
      stagingEnd()
    } else {
      stagingProgress(revealed - firstCount)
    }
  })

  useFrame((state) => {
    if (sceneRef.current === null) {
      sceneRef.current = state.scene
      if (import.meta.env.DEV) lights.current = lightSignature(state.scene)
    }
    if (finished.current || asked.current > 0) return
    asked.current = performance.now()
    setRevealed((n) => Math.min(n + batch.current, units.length))
  })

  return top.map((node, t) => {
    if (!isValidElement(node)) return node
    if (isGroup(node)) {
      const inner = Children.toArray(node.props.children).filter((child, i) => {
        if (!isValidElement(child)) return true
        return units.some((u) => u.top === t && u.inner === i && shown.has(u))
      })
      return cloneElement(node, undefined, inner)
    }
    const unit = units.find((u) => u.top === t && u.inner === -1)
    return unit === undefined || shown.has(unit) ? node : null
  })
}
