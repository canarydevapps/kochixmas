/**
 * The street layout, buildings and coastline are derived from OpenStreetMap,
 * which is ODbL licensed. That licence REQUIRES visible credit wherever the
 * data is used, so this is not decoration — do not remove it.
 *
 * "Visible" is doing real work in that sentence. The old styling was white at
 * 30% over a dark scene, roughly 2.3:1 against the sky, which is a credit you
 * can only find if you already know it is there. It now sits at a contrast that
 * passes for small text, on its own faint plate so it stays readable when the
 * fireworks go off behind it.
 *
 * Bottom-LEFT and nothing else is there: the thumbstick above it is lifted
 * clear (see TouchJoystick), the sound button moved to the opposite corner, and
 * the lobby's countdown is centred. This corner is the credit's alone.
 */
export default function Attribution() {
  return (
    <a
      href="https://www.openstreetmap.org/copyright"
      target="_blank"
      rel="noreferrer noopener"
      /*
       * z-45, not z-30: photo mode draws a full-screen letterbox at z-40 and
       * would cover this. The ODbL requires the OpenStreetMap credit to be
       * visible wherever the map data is shown, and photo mode is still
       * showing it. Sits below the mic dialog at z-50, because a consent
       * dialog outranks a viewfinder.
       */
      className="pointer-events-auto absolute bottom-[calc(0.5rem+env(safe-area-inset-bottom))] left-[calc(0.5rem+env(safe-area-inset-left))] z-45 flex min-h-6 items-center rounded-md bg-slate-950/45 px-1.5 text-[0.6rem] text-white/65 backdrop-blur-[2px] transition hover:bg-slate-950/70 hover:text-white hover:underline pointer-coarse:min-h-8 pointer-coarse:px-2"
    >
      Map data © OpenStreetMap contributors
    </a>
  )
}
