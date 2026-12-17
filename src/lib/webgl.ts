/**
 * Not every visitor gets a GPU — locked-down work laptops, old phones and
 * browsers with hardware acceleration disabled all fail here. Detect it up
 * front so the page can show something instead of a blank canvas.
 */
export function supportsWebGL(): boolean {
  if (typeof window === 'undefined') return false

  try {
    const canvas = document.createElement('canvas')
    const gl =
      canvas.getContext('webgl2') ??
      canvas.getContext('webgl') ??
      canvas.getContext('experimental-webgl')
    return gl != null
  } catch {
    return false
  }
}
