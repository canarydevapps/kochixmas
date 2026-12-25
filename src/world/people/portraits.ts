/**
 * Pictures of the real people, for the entry panel: a small head-and-shoulders
 * portrait of each figure, rendered ONCE from the same mesh, texture and baked
 * pose the world draws, so the face in the picker is the face you walk in as.
 *
 * WHY RENDERED AND NOT SHIPPED AS FILES. The figures' textures are still being
 * worked on; a folder of thumbnails would be a second copy to keep in step and
 * would be wrong the day a shirt changes colour. These cannot disagree with the
 * figure, because they are the figure.
 *
 * WHAT IT COSTS. One throw-away WebGL context, thirteen 128-pixel draws, and
 * then the context is destroyed: nothing is left on the GPU and nothing renders
 * afterwards. The picker shows ordinary <img> elements. It never touches the
 * world's own renderer, and it takes copies cut down to what a portrait needs —
 * a third-size atlas and ONE row of the pose texture — so the throw-away
 * context holds about four megabytes for a moment instead of a hundred and
 * fifty.
 */

import {
  AmbientLight,
  CanvasTexture,
  DataTexture,
  DirectionalLight,
  FloatType,
  LinearMipmapLinearFilter,
  NearestFilter,
  PerspectiveCamera,
  RGBAFormat,
  SRGBColorSpace,
  Scene,
  WebGLRenderer,
  type Texture,
} from 'three'
import { AVATAR_PRESETS } from '../../player/avatarPresets'
import { loadPeople, type Avatar, type ClipRows, type People } from './assets'
import { PeopleCrowd } from './PeopleCrowd'
import {
  browserStorage,
  missingPortraits,
  portraitSignature,
  readPortraitCache,
  writePortraitCache,
  type PortraitFraming,
} from './portraitCache'

/** A copy of one avatar that owns its textures, for a renderer other than the
 *  world's. `dispose` frees what the copy made and nothing of the original. */
export interface AvatarExcerpt {
  avatar: Avatar
  /** The one clip the excerpt carries, with its rows starting at 0. */
  clip: ClipRows
  dispose(): void
}

/**
 * Cut one clip out of an avatar's baked pose texture.
 *
 * The world's textures must not be handed to a second renderer: each renderer
 * keeps its own GPU copy and its own listeners on the texture object, and a
 * preview that comes and goes would leave both behind. So a second renderer
 * gets its own small texture objects — over the SAME pixel data, which is not
 * copied — and throws them away when it is done.
 *
 * @param frames 'first' for a still (one row), 'all' for the whole clip
 * @param atlas  the colour texture the copy should wear; it is disposed with it
 */
export function excerptAvatar(
  avatar: Avatar,
  clipName: string,
  frames: 'first' | 'all',
  atlas: Texture,
): AvatarExcerpt | null {
  const source = avatar.clips.get(clipName) ?? avatar.clips.get('idle')
  if (source === undefined) return null

  const image = avatar.anim.image as { data: Float32Array; width: number; height: number }
  const rows = frames === 'first' ? 1 : source.frames
  const stride = image.width * 4
  if (source.row + rows > image.height) return null
  const anim = new DataTexture(
    image.data.subarray(source.row * stride, (source.row + rows) * stride),
    image.width,
    rows,
    RGBAFormat,
    FloatType,
  )
  anim.minFilter = NearestFilter
  anim.magFilter = NearestFilter
  anim.generateMipmaps = false
  anim.needsUpdate = true

  const clip: ClipRows = { ...source, row: 0, frames: rows }
  return {
    avatar: { ...avatar, atlas, anim, clips: new Map([[clip.name, clip]]) },
    clip,
    dispose() {
      anim.dispose()
      atlas.dispose()
    },
  }
}

/** The avatar's own atlas image as a separate texture object, full size. */
export function cloneAtlas(avatar: Avatar): Texture {
  const atlas = avatar.atlas.clone()
  atlas.needsUpdate = true
  return atlas
}

/** The avatar's atlas, scaled down to at most `maxWidth` pixels across. */
function smallAtlas(avatar: Avatar, maxWidth: number): Texture | null {
  const image = avatar.atlas.image as { width?: number; height?: number } | null
  const width = image?.width ?? 0
  const height = image?.height ?? 0
  if (image === null || width <= 0 || height <= 0) return null

  const k = Math.min(1, maxWidth / width)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * k))
  canvas.height = Math.max(1, Math.round(height * k))
  const context = canvas.getContext('2d')
  if (context === null) return null
  context.drawImage(image as CanvasImageSource, 0, 0, canvas.width, canvas.height)

  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.minFilter = LinearMipmapLinearFilter
  texture.flipY = avatar.atlas.flipY
  return texture
}

/** Person id -> an image URL of their portrait. */
export type Portraits = ReadonlyMap<string, string>

/**
 * How every portrait is drawn. Also the cache's signature (portraitCache.ts):
 * change a number here and every kept picture is redrawn on the next visit.
 *
 *   size    pixels on a side. Shown at 24 to 48 CSS pixels: sharp at 3x.
 *   fov     vertical field of view, degrees. Long, so a face is not bulged by
 *           perspective.
 *   centre  where the frame is centred, as a fraction of the figure's height,
 *   half    and half of how much it spans: the top of the head to the chest.
 *   yaw     a slight turn of the shoulders: a passport photo, not a mugshot.
 */
const FRAMING: PortraitFraming = { size: 128, fov: 18, centre: 0.9, half: 0.155, yaw: 0.22 }
const PORTRAIT_SIZE = FRAMING.size
const PORTRAIT_FOV = FRAMING.fov
const FRAME_CENTRE = FRAMING.centre
const FRAME_HALF = FRAMING.half

/** The signature the kept pictures must carry to be used. */
export const PORTRAIT_SIGNATURE = portraitSignature(FRAMING)

let kept: Portraits | null = null

/**
 * The pictures kept from an earlier visit, read once per page. Synchronous, so
 * the entry panel can show the visitor's own face on its very first paint;
 * empty on a first visit, after a version bump, or with storage blocked.
 */
export function keptPortraits(): Portraits {
  kept ??= readPortraitCache(browserStorage(), PORTRAIT_SIGNATURE)
  return kept
}

/** Draw every figure's portrait. Synchronous, and leaves nothing behind. */
export function renderPortraits(people: People): Portraits {
  const portraits = new Map<string, string>()
  const canvas = document.createElement('canvas')
  canvas.width = PORTRAIT_SIZE
  canvas.height = PORTRAIT_SIZE

  const excerpts: (AvatarExcerpt | null)[] = []
  let renderer: WebGLRenderer | null = null
  let crowd: PeopleCrowd | null = null
  try {
    renderer = new WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      // toDataURL reads the buffer after the draw has been presented.
      preserveDrawingBuffer: true,
      powerPreference: 'low-power',
    })
    renderer.setPixelRatio(1)
    renderer.setSize(PORTRAIT_SIZE, PORTRAIT_SIZE, false)
    renderer.setClearColor(0x000000, 0)

    for (const avatar of people.avatars) {
      const atlas = smallAtlas(avatar, 512)
      excerpts.push(atlas === null ? null : excerptAvatar(avatar, 'idle', 'first', atlas))
    }
    const usable = excerpts.filter((excerpt): excerpt is AvatarExcerpt => excerpt !== null)
    if (usable.length === 0) return portraits

    crowd = new PeopleCrowd(
      { avatars: usable.map((excerpt) => excerpt.avatar), clipNames: ['idle'] },
      1,
    )
    const scene = new Scene()
    scene.add(new AmbientLight(0xffffff, 1.5))
    const key = new DirectionalLight(0xfff2e2, 2.0)
    key.position.set(0.7, 1.1, 1.6)
    scene.add(key)
    scene.add(crowd.group)

    const camera = new PerspectiveCamera(PORTRAIT_FOV, 1, 0.1, 20)
    const tan = Math.tan((PORTRAIT_FOV * Math.PI) / 360)
    const meshes = crowd.group.children

    usable.forEach((excerpt, i) => {
      if (crowd === null || renderer === null) return
      const height = excerpt.avatar.height
      crowd.begin()
      crowd.add(i, 0, 0, 0, FRAMING.yaw, 1, 0)
      crowd.end()
      // Only this person, and not the contact shadow at their feet.
      meshes.forEach((mesh, m) => {
        mesh.visible = m === i
      })

      const focus = height * FRAME_CENTRE
      camera.position.set(0, focus + height * 0.01, (height * FRAME_HALF) / tan)
      camera.lookAt(0, focus, 0)
      renderer.render(scene, camera)
      portraits.set(excerpt.avatar.id, canvas.toDataURL('image/webp', 0.9))
    })
  } finally {
    crowd?.dispose()
    for (const excerpt of excerpts) excerpt?.dispose()
    if (renderer !== null) {
      renderer.dispose()
      // Give the context back now. Browsers allow a page only a handful, and
      // one left to the garbage collector can cost the world its own.
      renderer.forceContextLoss()
    }
  }
  return portraits
}

let pending: Promise<Portraits> | null = null

/**
 * How long a portrait waits for the world before drawing anyway, ms, when no
 * world canvas has appeared (no WebGL: there will be no first frame).
 */
const WORLD_WAIT_MS = 30_000
/**
 * The cap when the world canvas IS on the page and still loading. MEASURED,
 * production build, cold, busy Intel UHD laptop: a world load ran past the
 * 30 s cap, the portraits drew in the middle of the shader wait, and that one
 * task froze the page for 20.7 s -- 12.4 s of it a single getProgramInfoLog
 * queued behind the world's own shader compiles. Waiting for the world is
 * always cheaper than that; this cap only covers a context that never draws.
 */
const WORLD_LOADING_WAIT_MS = 180_000

/**
 * Resolves once the world has put its first frame on screen (the
 * `world:first-frame` mark NightGrade leaves), or after WORLD_WAIT_MS -- longer
 * while the world's canvas is on the page and still loading.
 *
 * MEASURED, production build, Intel UHD laptop: drawn while the world was
 * still loading, the portraits' throw-away context spent 1-26 s of main
 * thread in texture uploads and uniform reads, because every synchronous call
 * into the GPU process queued behind the world's own megabytes of first-frame
 * uploads. After the first frame that queue is empty and the same thirteen
 * draws are quick. The picker shows its swatches until then, as it always did
 * while these were pending.
 */
export function afterWorldFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof performance === 'undefined' || typeof PerformanceObserver === 'undefined') {
      resolve()
      return
    }
    if (performance.getEntriesByName('world:first-frame').length > 0) {
      resolve()
      return
    }
    let done = false
    const finish = () => {
      if (done) return
      done = true
      observer.disconnect()
      window.clearTimeout(timer)
      resolve()
    }
    const observer = new PerformanceObserver((list) => {
      if (list.getEntriesByName('world:first-frame').length > 0) finish()
    })
    observer.observe({ type: 'mark', buffered: true })
    const loading = () => typeof document !== 'undefined' && document.querySelector('canvas') !== null
    let timer = window.setTimeout(function giveUp() {
      // The world canvas is up and still loading: keep waiting for it.
      if (loading() && performance.now() < WORLD_LOADING_WAIT_MS) timer = window.setTimeout(giveUp, 5_000)
      else finish()
    }, WORLD_WAIT_MS)
  })
}

/**
 * Everyone's portrait, made once and shared.
 *
 * When an earlier visit left a picture of every person (`keptPortraits`), that
 * set IS the answer: nothing is downloaded or drawn, and the throw-away
 * context is never made. Otherwise they are drawn after the world's first
 * frame and kept for next time. Rejects only when nothing could be drawn and
 * nothing was kept (no WebGL2, a lost context, the figures failed to load).
 */
export function loadPortraits(): Promise<Portraits> {
  pending ??= (async () => {
    const before = keptPortraits()
    const everyone = AVATAR_PRESETS.map((preset) => preset.person)
    if (missingPortraits(before, everyone).length === 0) return before
    try {
      const drawn = await drawPortraits()
      writePortraitCache(browserStorage(), PORTRAIT_SIGNATURE, drawn)
      return drawn
    } catch (cause) {
      // A partial set from last time is still better than no face at all.
      if (before.size > 0) return before
      throw cause
    }
  })()
  return pending
}

function drawPortraits(): Promise<Portraits> {
  return Promise.all([loadPeople(), afterWorldFrame()]).then(
    ([people]) =>
      new Promise<Portraits>((resolve, reject) => {
        const draw = () => {
          try {
            const portraits = renderPortraits(people)
            if (portraits.size === 0) reject(new Error('people: no portrait could be drawn'))
            else resolve(portraits)
          } catch (cause) {
            reject(cause instanceof Error ? cause : new Error(String(cause)))
          }
        }
        // When the page has a moment: the figures finish loading while the
        // world is still building, and a portrait is the least urgent thing.
        if (typeof requestIdleCallback === 'function') requestIdleCallback(draw, { timeout: 1500 })
        else setTimeout(draw, 0)
      }),
  )
}
