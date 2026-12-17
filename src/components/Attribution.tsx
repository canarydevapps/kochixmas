/**
 * The street layout, buildings and coastline are derived from OpenStreetMap,
 * which is ODbL licensed. That licence REQUIRES visible credit wherever the
 * data is used, so this is not decoration — do not remove it.
 */
export default function Attribution() {
  return (
    <a
      href="https://www.openstreetmap.org/copyright"
      target="_blank"
      rel="noreferrer noopener"
      className="pointer-events-auto absolute bottom-2 left-3 text-[0.55rem] text-white/30 transition hover:text-white/60"
    >
      Map data © OpenStreetMap contributors
    </a>
  )
}
