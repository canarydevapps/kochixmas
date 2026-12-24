/** A small stable angle per stamp id, -9..9 degrees, so each sits a little askew. */
export function stampTilt(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0
  return (Math.abs(h) % 19) - 9
}
