/**
 * Photo mode.
 *
 * People will want to keep this. A screenshot key already exists on every
 * operating system, so photo mode only earns its place by giving the three
 * things a screenshot cannot: a camera you can actually place, a frame with no
 * interface in it, and a file that is the right shape for wherever it is going.
 *
 *   - CAMERA. Free orbit around your own avatar, with dolly, height, pitch,
 *     roll and focal length. Orbit rather than full fly-cam on purpose: a fly
 *     camera in a multiplayer world is a way to look at places you are not, and
 *     an orbit tethered to your own body cannot be used to watch someone else
 *     from inside a wall.
 *   - FRAME. Aspect letterboxing with the real crop drawn, plus thirds. You are
 *     composing the file, not the window, and the two are different shapes.
 *   - FILE. Cropped to the chosen aspect, credited, timestamped in IST.
 *
 * Everything in here except `capture` is pure arithmetic — the crop, the camera
 * clamps, the orbit solve, the filename — so the geometry can be proved in Node
 * and the only untestable part is the two lines that touch a canvas.
 */

/** Aspect presets. Chosen by where a picture of this actually goes: a phone
 *  story, a post, a desktop background, and the one that needs no explanation. */
export const PHOTO_ASPECTS = [
  { id: 'free', label: 'Screen', ratio: 0 },
  { id: 'wide', label: '16:9', ratio: 16 / 9 },
  { id: 'square', label: '1:1', ratio: 1 },
  { id: 'portrait', label: '4:5', ratio: 4 / 5 },
  { id: 'story', label: '9:16', ratio: 9 / 16 },
] as const

export type PhotoAspectId = (typeof PHOTO_ASPECTS)[number]['id']

export function aspectRatioFor(id: PhotoAspectId): number {
  for (const aspect of PHOTO_ASPECTS) {
    if (aspect.id === id) return aspect.ratio
  }
  return 0
}

/**
 * The crop rectangle for `ratio` inside a canvas, in device pixels.
 *
 * Centred, largest-that-fits, integer. Integer because a half-pixel crop makes
 * `drawImage` resample the whole frame and a resampled frame is a softer frame,
 * which is the one thing a photo mode must not do to you.
 *
 * `ratio` 0 means the canvas itself.
 */
export function cropRect(
  canvasWidth: number,
  canvasHeight: number,
  ratio: number,
): { x: number; y: number; width: number; height: number } {
  const w = Math.max(1, Math.floor(canvasWidth))
  const h = Math.max(1, Math.floor(canvasHeight))
  if (!Number.isFinite(ratio) || ratio <= 0) return { x: 0, y: 0, width: w, height: h }

  const canvasRatio = w / h
  if (canvasRatio > ratio) {
    // Canvas is wider than wanted: trim the sides.
    const width = Math.max(1, Math.round(h * ratio))
    return { x: Math.floor((w - width) / 2), y: 0, width: Math.min(width, w), height: h }
  }
  const height = Math.max(1, Math.round(w / ratio))
  return { x: 0, y: Math.floor((h - height) / 2), width: w, height: Math.min(height, h) }
}

// ---------------------------------------------------------------------------
// The camera
// ---------------------------------------------------------------------------

export type PhotoCameraState = {
  /** Radians around the subject. */
  yaw: number
  /** Radians; positive looks down. */
  pitch: number
  /** Metres from the subject. */
  distance: number
  /** Metres above the subject's feet that the camera AIMS at. */
  targetHeight: number
  /** Degrees, vertical. */
  fov: number
  /** Radians. Small amounts only; a dutch angle is a choice, a capsize is not. */
  roll: number
}

/** The camera may not get closer than this to the ground it is standing on.
 *  Below it the near plane starts clipping through the paving. */
export const MIN_CAMERA_GROUND_CLEARANCE = 0.3

export const PHOTO_CAMERA_LIMITS = {
  minDistance: 0.9,
  maxDistance: 34,
  minPitch: -0.52,
  maxPitch: 1.22,
  minTargetHeight: 0.15,
  maxTargetHeight: 3.4,
  minFov: 16,
  maxFov: 78,
  maxRoll: 0.4,
} as const

export function defaultPhotoCamera(heading = 0): PhotoCameraState {
  return {
    // Start behind-and-left of the avatar's facing, which is the three-quarter
    // view that makes a figure read as a person rather than a shape.
    yaw: heading + Math.PI * 0.82,
    pitch: 0.16,
    distance: 4.2,
    targetHeight: 1.25,
    fov: 36,
    roll: 0,
  }
}

export function clampPhotoCamera(state: PhotoCameraState): PhotoCameraState {
  const L = PHOTO_CAMERA_LIMITS
  const finite = (value: number, fallback: number) => (Number.isFinite(value) ? value : fallback)
  return {
    // Yaw wraps rather than clamping; there is no reason to stop someone going
    // all the way round, and a clamp at +-pi is a wall you hit mid-pan.
    yaw: wrapAngle(finite(state.yaw, 0)),
    pitch: clamp(finite(state.pitch, 0), L.minPitch, L.maxPitch),
    distance: clamp(finite(state.distance, 4), L.minDistance, L.maxDistance),
    targetHeight: clamp(finite(state.targetHeight, 1.25), L.minTargetHeight, L.maxTargetHeight),
    fov: clamp(finite(state.fov, 36), L.minFov, L.maxFov),
    roll: clamp(finite(state.roll, 0), -L.maxRoll, L.maxRoll),
  }
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

export function wrapAngle(radians: number): number {
  const twoPi = Math.PI * 2
  let value = radians % twoPi
  if (value > Math.PI) value -= twoPi
  if (value < -Math.PI) value += twoPi
  return value
}

/**
 * Camera position and aim point for a state, around a subject at (x, groundY, z).
 *
 * Spherical, with the camera placed on a sphere about the AIM point rather than
 * about the feet — so raising `targetHeight` tilts the composition instead of
 * sliding the subject off the bottom of the frame.
 */
export function solvePhotoCamera(
  state: PhotoCameraState,
  subjectX: number,
  subjectGroundY: number,
  subjectZ: number,
  out: {
    posX: number
    posY: number
    posZ: number
    aimX: number
    aimY: number
    aimZ: number
  },
): void {
  const clamped = clampPhotoCamera(state)
  const aimY = subjectGroundY + clamped.targetHeight
  const horizontal = Math.cos(clamped.pitch) * clamped.distance
  out.aimX = subjectX
  out.aimY = aimY
  out.aimZ = subjectZ
  out.posX = subjectX + Math.sin(clamped.yaw) * horizontal
  out.posZ = subjectZ + Math.cos(clamped.yaw) * horizontal
  /*
   * The spherical solve alone puts the camera underground at low pitch and long
   * dolly — at the limits, 17 m below the paving — and a camera under the
   * ground sees the back faces of the world. The height is therefore CLAMPED
   * rather than the pitch: clamping the pitch would make the maximum downward
   * angle depend on the dolly, so pulling back would silently tilt the shot you
   * had already framed. Clamping the height slides the camera up the sphere
   * instead and leaves the aim point exactly where it was, so the subject stays
   * where you put it in the frame.
   */
  out.posY = Math.max(
    subjectGroundY + MIN_CAMERA_GROUND_CLEARANCE,
    aimY + Math.sin(clamped.pitch) * clamped.distance,
  )
}

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

/** IST, which is what the timestamp in the corner should say — the picture was
 *  taken in Kochi regardless of where the phone thinks it is. */
const IST_OFFSET_MINUTES = 330

export function istParts(date: Date): {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
} {
  const shifted = new Date(date.getTime() + IST_OFFSET_MINUTES * 60_000)
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
  }
}

const pad = (value: number, width = 2) => String(value).padStart(width, '0')

/** Sortable, with no characters any filesystem objects to. */
export function photoFilename(date: Date, brand = 'canarymas'): string {
  const p = istParts(date)
  const safeBrand = brand.replace(/[^a-z0-9-]/gi, '').slice(0, 24) || 'photo'
  return `${safeBrand}-${p.year}${pad(p.month)}${pad(p.day)}-${pad(p.hour)}${pad(p.minute)}${pad(p.second)}.png`
}

/** The line burnt into the corner. */
export function photoCaption(date: Date, venue = 'Fort Kochi'): string {
  const p = istParts(date)
  return `${venue} · ${pad(p.day)}.${pad(p.month)}.${p.year} · ${pad(p.hour)}:${pad(p.minute)} IST`
}

export type CaptureOptions = {
  ratio: number
  caption: string
  brand: string
  /** Longest edge of the output. 0 keeps the native crop. Capped so a 4K canvas
   *  cannot be turned into a 60 MB PNG on a phone with 2 GB of RAM. */
  maxEdge?: number
}

export const MAX_CAPTURE_EDGE = 3840

/**
 * Reads the frame out of a WebGL canvas and returns a cropped, captioned PNG.
 *
 * TIMING IS THE WHOLE TRICK. The canvas is not created with
 * `preserveDrawingBuffer`, so its colour buffer is undefined the moment the
 * browser composites the page. The only safe place to read it is inside the
 * same task as the draw — which here means a `useFrame` callback with a
 * priority HIGHER than the one the night grade owns (it claims priority 1 and
 * performs the actual render), so this runs after the composited frame exists
 * and before control returns to the browser. Anything later — a promise
 * continuation, a timeout, a React effect — gets a blank image.
 *
 * Returns null rather than throwing on any failure. A failed photo is a
 * disappointment; an exception inside the render loop is the end of the party.
 */
export function captureCanvas(
  source: HTMLCanvasElement,
  options: CaptureOptions,
): HTMLCanvasElement | null {
  try {
    const rect = cropRect(source.width, source.height, options.ratio)
    if (rect.width < 2 || rect.height < 2) return null

    const maxEdge = Math.min(MAX_CAPTURE_EDGE, options.maxEdge ?? MAX_CAPTURE_EDGE)
    const longest = Math.max(rect.width, rect.height)
    const scale = longest > maxEdge ? maxEdge / longest : 1
    const outWidth = Math.max(2, Math.round(rect.width * scale))
    const outHeight = Math.max(2, Math.round(rect.height * scale))

    const target = document.createElement('canvas')
    target.width = outWidth
    target.height = outHeight
    const context = target.getContext('2d')
    if (context === null) return null

    context.drawImage(
      source,
      rect.x,
      rect.y,
      rect.width,
      rect.height,
      0,
      0,
      outWidth,
      outHeight,
    )

    drawCaption(context, outWidth, outHeight, options.brand, options.caption)
    return target
  } catch {
    return null
  }
}

/**
 * The credit, bottom-left, small.
 *
 * Scaled to the output's SHORT edge, so the same picture looks the same whether
 * it came off a phone or a 4K monitor. Drawn with a shadow rather than a plate:
 * a plate is a rectangle somebody has to crop out, a shadow survives any
 * background the night throws at it.
 */
function drawCaption(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  brand: string,
  caption: string,
): void {
  const unit = Math.min(width, height)
  const margin = Math.round(unit * 0.035)
  const brandSize = Math.max(11, Math.round(unit * 0.028))
  const captionSize = Math.max(9, Math.round(unit * 0.018))

  context.save()
  context.textBaseline = 'alphabetic'
  context.shadowColor = 'rgba(0, 0, 0, 0.65)'
  context.shadowBlur = Math.round(unit * 0.012)
  context.shadowOffsetY = Math.max(1, Math.round(unit * 0.002))

  context.font = `600 ${brandSize}px system-ui, -apple-system, "Segoe UI", sans-serif`
  context.fillStyle = 'rgba(248, 243, 230, 0.92)'
  context.fillText(brand, margin, height - margin - captionSize - Math.round(unit * 0.012))

  context.font = `400 ${captionSize}px system-ui, -apple-system, "Segoe UI", sans-serif`
  context.fillStyle = 'rgba(248, 243, 230, 0.66)'
  context.fillText(caption, margin, height - margin)
  context.restore()
}

/**
 * Hands a captured canvas to the user as a download.
 *
 * `toBlob` rather than `toDataURL`: a 4K PNG as a data URL is a ~40 MB string
 * that has to be built, kept and then put in an href, and mobile Safari will
 * simply refuse it. Falls back to opening the image in a tab when the download
 * attribute is not honoured, which is the case inside some in-app browsers —
 * and an in-app browser is exactly where a festival link gets opened.
 */
export function downloadCanvas(canvas: HTMLCanvasElement, filename: string): void {
  const finish = (url: string, revoke: boolean) => {
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
    link.remove()
    if (revoke) window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }

  try {
    canvas.toBlob((blob) => {
      if (blob === null) {
        finish(canvas.toDataURL('image/png'), false)
        return
      }
      finish(URL.createObjectURL(blob), true)
    }, 'image/png')
  } catch {
    try {
      finish(canvas.toDataURL('image/png'), false)
    } catch {
      /* nothing more to try; the photo is lost, the party is not */
    }
  }
}
