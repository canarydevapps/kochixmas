/**
 * One instanced, camera-facing quad field. Every visual in this module is built
 * from it, which is why the whole social layer costs four draw calls.
 *
 * WHY WRITE THIS BY HAND rather than use `drei`'s `<Instances>`: that helper
 * gives one transform and one colour per instance, and three of the four things
 * here need a fourth channel — which atlas cell to sample. Without it, five
 * emote glyphs would mean five materials, five meshes and five draw calls, and
 * the name tags would be sixteen sprites (which is what the world does today).
 * One `InstancedBufferGeometry` with a cell attribute collapses all of that.
 *
 * BILLBOARDING IS CYLINDRICAL, not screen-aligned. The quad turns to face the
 * camera about the WORLD Y axis only, so its up stays world-up. Screen-aligned
 * billboards tumble when the camera rolls — and photo mode has a roll control,
 * so a screen-aligned plume would lie on its side the moment someone used it.
 * The camera's world-space right vector is read straight out of `viewMatrix`,
 * so there is no uniform to keep in sync.
 *
 * NO LIGHTS AND NO LIGHTING. Every material here is unlit and emissive; at
 * night that is indistinguishable from a glow and it costs one texture fetch.
 *
 * Nothing in this file is React. It builds plain three.js objects that a
 * component mounts with `<primitive>` and writes into from `useFrame`.
 */

import {
  AdditiveBlending,
  BufferAttribute,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  NormalBlending,
  ShaderMaterial,
  Sphere,
  Texture,
  Vector2,
  type Blending,
} from 'three'

const VERTEX_SHADER = /* glsl */ `
  attribute vec3 iOffset;
  attribute vec2 iScale;
  attribute vec4 iColor;
  attribute float iCell;

  uniform vec2 uAtlas;

  varying vec2 vUv;
  varying vec4 vColor;

  void main() {
    // Camera's world-space right vector. viewMatrix is the inverse of the
    // camera's world matrix, so its first ROW is that axis; in column-major GLSL
    // that row is (m[0][0], m[1][0], m[2][0]).
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 up = vec3(0.0, 1.0, 0.0);

    vec3 world = iOffset
      + right * (position.x * iScale.x)
      + up * (position.y * iScale.y);

    // Cell lookup. The canvas's first row is at the TOP, while texture V runs
    // bottom-up, so the row is flipped here rather than by flipping the texture
    // (which would also flip the glyphs).
    float columns = uAtlas.x;
    float rows = uAtlas.y;
    float column = mod(floor(iCell + 0.5), columns);
    float row = floor((floor(iCell + 0.5)) / columns);
    vec2 cell = vec2(1.0 / columns, 1.0 / rows);
    vUv = (vec2(column, rows - 1.0 - row) + uv) * cell;

    vColor = iColor;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`

const FRAGMENT_SHADER = /* glsl */ `
  precision mediump float;

  uniform sampler2D uMap;

  varying vec2 vUv;
  varying vec4 vColor;

  void main() {
    vec4 texel = texture2D(uMap, vUv);
    float alpha = texel.a * vColor.a;
    // Discarding fully transparent fragments early matters here: a plume is
    // mostly empty quad, and on a tiled mobile GPU the blend is the expensive
    // part.
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(texel.rgb * vColor.rgb, alpha);
  }
`

export type QuadField = {
  mesh: Mesh
  geometry: InstancedBufferGeometry
  material: ShaderMaterial
  /**
   * Per-instance buffers, written directly by the render loop.
   *
   * The Float32Arrays are held alongside their attributes because
   * `BufferAttribute.array` is typed as a union of every typed array, and
   * writing through that union costs a cast at every single element — 65,000
   * times a second in the plume loop.
   */
  offset: InstancedBufferAttribute
  scale: InstancedBufferAttribute
  color: InstancedBufferAttribute
  cell: InstancedBufferAttribute
  offsets: Float32Array
  scales: Float32Array
  colors: Float32Array
  cells: Float32Array
  capacity: number
  /**
   * Publishes `count` instances and flags the buffers for upload.
   *
   * Only the rows actually written are uploaded — `updateRange` on each
   * attribute — because at midnight this runs every frame and re-sending a
   * 1,088-instance buffer to describe twelve plumes is the kind of waste that
   * only shows up on the device that can least afford it.
   */
  commit: (count: number) => void
  dispose: () => void
}

export type QuadFieldOptions = {
  capacity: number
  texture: Texture
  atlasColumns: number
  atlasRows: number
  blending?: Blending
  /** Tags must draw over the world; plumes must be hidden by it. */
  depthTest?: boolean
  renderOrder?: number
}

export function createQuadField(options: QuadFieldOptions): QuadField {
  const capacity = Math.max(1, Math.floor(options.capacity))

  const geometry = new InstancedBufferGeometry()
  // A unit quad centred on its anchor. Two triangles; the only geometry in the
  // module that is not an instance attribute.
  geometry.setAttribute(
    'position',
    new BufferAttribute(
      new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]),
      3,
    ),
  )
  geometry.setAttribute(
    'uv',
    new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2),
  )
  geometry.setIndex(new BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1))

  const offsets = new Float32Array(capacity * 3)
  const scales = new Float32Array(capacity * 2)
  const colors = new Float32Array(capacity * 4)
  const cells = new Float32Array(capacity)
  const offset = new InstancedBufferAttribute(offsets, 3)
  const scale = new InstancedBufferAttribute(scales, 2)
  const color = new InstancedBufferAttribute(colors, 4)
  const cell = new InstancedBufferAttribute(cells, 1)
  offset.setUsage(DynamicDrawUsage)
  scale.setUsage(DynamicDrawUsage)
  color.setUsage(DynamicDrawUsage)
  cell.setUsage(DynamicDrawUsage)

  geometry.setAttribute('iOffset', offset)
  geometry.setAttribute('iScale', scale)
  geometry.setAttribute('iColor', color)
  geometry.setAttribute('iCell', cell)
  geometry.instanceCount = 0

  const material = new ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms: {
      uMap: { value: options.texture },
      uAtlas: { value: new Vector2(options.atlasColumns, options.atlasRows) },
    },
    transparent: true,
    blending: options.blending ?? AdditiveBlending,
    depthWrite: false,
    depthTest: options.depthTest ?? true,
  })

  const mesh = new Mesh(geometry, material)
  /*
   * Frustum culling OFF, with a deliberate reason: the bounding volume would
   * have to be recomputed every frame from instance data that changes every
   * frame, and a stale volume means plumes popping out of existence at the edge
   * of the screen. One un-culled draw call of a few thousand triangles is far
   * cheaper than being wrong about it. The bounding sphere is still set to
   * something enormous so nothing downstream computes one from the unit quad.
   */
  mesh.frustumCulled = false
  geometry.boundingSphere = new Sphere(undefined, 1e6)
  mesh.renderOrder = options.renderOrder ?? 0
  mesh.matrixAutoUpdate = false

  const commit = (count: number) => {
    const live = Math.max(0, Math.min(capacity, Math.floor(count)))
    geometry.instanceCount = live
    if (live === 0) return
    offset.needsUpdate = true
    scale.needsUpdate = true
    color.needsUpdate = true
    cell.needsUpdate = true
    offset.clearUpdateRanges()
    scale.clearUpdateRanges()
    color.clearUpdateRanges()
    cell.clearUpdateRanges()
    offset.addUpdateRange(0, live * 3)
    scale.addUpdateRange(0, live * 2)
    color.addUpdateRange(0, live * 4)
    cell.addUpdateRange(0, live)
  }

  const dispose = () => {
    geometry.dispose()
    material.dispose()
  }

  return {
    mesh,
    geometry,
    material,
    offset,
    scale,
    color,
    cell,
    offsets,
    scales,
    colors,
    cells,
    capacity,
    commit,
    dispose,
  }
}

/**
 * Writes one instance. Inlined by every caller's hot loop, so it takes plain
 * numbers rather than an object — the alternative allocates a vector per
 * particle per frame, which at 1,088 particles is 65,000 objects a second.
 */
export function writeQuad(
  field: QuadField,
  index: number,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  r: number,
  g: number,
  b: number,
  a: number,
  cellIndex: number,
): void {
  if (index < 0 || index >= field.capacity) return
  const o = index * 3
  field.offsets[o] = x
  field.offsets[o + 1] = y
  field.offsets[o + 2] = z
  const s = index * 2
  field.scales[s] = width
  field.scales[s + 1] = height
  const c = index * 4
  field.colors[c] = r
  field.colors[c + 1] = g
  field.colors[c + 2] = b
  field.colors[c + 3] = a
  field.cells[index] = cellIndex
}

/** Alpha-blended variant for the name tags, which are dark plates and must not
 *  be additive — an additive dark plate is invisible. */
export function createTagField(options: Omit<QuadFieldOptions, 'blending'>): QuadField {
  return createQuadField({ ...options, blending: NormalBlending })
}

// ---------------------------------------------------------------------------
// Ground rings
// ---------------------------------------------------------------------------

const RING_VERTEX = /* glsl */ `
  attribute vec3 iOffset;
  attribute vec2 iScale;
  attribute vec4 iColor;

  varying vec2 vLocal;
  varying vec4 vColor;

  void main() {
    // The quad is already in the XZ plane (see the geometry below), so the ring
    // lies flat on the ground without a per-instance rotation.
    vec3 world = iOffset + vec3(position.x * iScale.x, 0.0, position.z * iScale.x);
    vLocal = position.xz * 2.0;
    vColor = iColor;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`

/**
 * An annulus drawn analytically in the fragment shader, on a flat quad.
 *
 * Cheaper and much softer than ring GEOMETRY: a 32-segment ring mesh is 64
 * triangles per instance with visibly faceted edges at close range, while this
 * is two triangles with a mathematically smooth edge at any size. The band is
 * fixed in LOCAL space, so an expanding ring thins as it grows, which is what a
 * shockwave does.
 */
const RING_FRAGMENT = /* glsl */ `
  precision mediump float;

  varying vec2 vLocal;
  varying vec4 vColor;

  void main() {
    float radius = length(vLocal);
    // Band centred at 0.82 of the quad's half-extent, so the ring never touches
    // the quad's edge where bilinear sampling would clip it.
    float band = 1.0 - smoothstep(0.0, 0.17, abs(radius - 0.82));
    // A faint inner wash, so the ring reads as a disc of light rather than a
    // wireframe circle.
    float wash = (1.0 - smoothstep(0.0, 0.82, radius)) * 0.16;
    float alpha = (band + wash) * vColor.a;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(vColor.rgb, alpha);
  }
`

export type RingField = {
  mesh: Mesh
  geometry: InstancedBufferGeometry
  material: ShaderMaterial
  offset: InstancedBufferAttribute
  scale: InstancedBufferAttribute
  color: InstancedBufferAttribute
  offsets: Float32Array
  scales: Float32Array
  colors: Float32Array
  capacity: number
  commit: (count: number) => void
  dispose: () => void
}

export function createRingField(capacity: number): RingField {
  const size = Math.max(1, Math.floor(capacity))
  const geometry = new InstancedBufferGeometry()
  // Unit quad in the XZ plane.
  geometry.setAttribute(
    'position',
    new BufferAttribute(
      new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5]),
      3,
    ),
  )
  geometry.setIndex(new BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1))

  const offsets = new Float32Array(size * 3)
  const scales = new Float32Array(size * 2)
  const colors = new Float32Array(size * 4)
  const offset = new InstancedBufferAttribute(offsets, 3)
  const scale = new InstancedBufferAttribute(scales, 2)
  const color = new InstancedBufferAttribute(colors, 4)
  offset.setUsage(DynamicDrawUsage)
  scale.setUsage(DynamicDrawUsage)
  color.setUsage(DynamicDrawUsage)
  geometry.setAttribute('iOffset', offset)
  geometry.setAttribute('iScale', scale)
  geometry.setAttribute('iColor', color)
  geometry.instanceCount = 0

  const material = new ShaderMaterial({
    vertexShader: RING_VERTEX,
    fragmentShader: RING_FRAGMENT,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    depthTest: true,
  })

  const mesh = new Mesh(geometry, material)
  mesh.frustumCulled = false
  mesh.matrixAutoUpdate = false
  geometry.boundingSphere = new Sphere(undefined, 1e6)

  const commit = (count: number) => {
    const live = Math.max(0, Math.min(size, Math.floor(count)))
    geometry.instanceCount = live
    if (live === 0) return
    offset.needsUpdate = true
    scale.needsUpdate = true
    color.needsUpdate = true
  }

  return {
    mesh,
    geometry,
    material,
    offset,
    scale,
    color,
    offsets,
    scales,
    colors,
    capacity: size,
    commit,
    dispose: () => {
      geometry.dispose()
      material.dispose()
    },
  }
}

export function writeRing(
  field: RingField,
  index: number,
  x: number,
  y: number,
  z: number,
  radius: number,
  r: number,
  g: number,
  b: number,
  a: number,
): void {
  if (index < 0 || index >= field.capacity) return
  const o = index * 3
  field.offsets[o] = x
  field.offsets[o + 1] = y
  field.offsets[o + 2] = z
  const s = index * 2
  // The quad is a unit square, so its half-extent is 0.5 and the band sits at
  // 0.82 of that. Scaling by radius / 0.41 puts the band exactly at `radius`.
  field.scales[s] = radius / 0.41
  field.scales[s + 1] = radius / 0.41
  const c = index * 4
  field.colors[c] = r
  field.colors[c + 1] = g
  field.colors[c + 2] = b
  field.colors[c + 3] = a
}
