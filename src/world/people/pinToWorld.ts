import type { Object3D } from 'three'

/**
 * Make an object's children land at WORLD coordinates, whatever its parents do.
 *
 * WHY THIS EXISTS: the room server hands out positions in world metres, and
 * the other players' bodies are drawn from them. But the component that draws
 * them is mounted inside the group that carries the Veli cluster to Marine
 * Drive, an offset of about 1.7 km — so every body was drawn 1.7 km from its
 * owner's name tag and nobody ever saw another player. Depending on where a
 * parent happens to put us is how that went unnoticed; this cancels the parent
 * instead, so the answer does not depend on the mounting point at all.
 *
 * Call it once a frame, before the scene is drawn. It walks the handful of
 * nodes up to the scene and inverts one 4x4: nothing, per frame, and it stays
 * right if a parent is ever moved or animated.
 *
 * The object must not be transformed any other way: its own position, rotation
 * and scale are ignored from here on (`matrixAutoUpdate` is switched off).
 */
export function pinToWorld(object: Object3D): void {
  object.matrixAutoUpdate = false
  const parent = object.parent
  if (parent === null) {
    object.matrix.identity()
  } else {
    parent.updateWorldMatrix(true, false)
    object.matrix.copy(parent.matrixWorld).invert()
  }
  object.matrixWorldNeedsUpdate = true
}
