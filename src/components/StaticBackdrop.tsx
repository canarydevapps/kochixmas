/**
 * Shown instead of the 3D world when the device has no WebGL. Pure CSS, so the
 * countdown and the sense of occasion still come through.
 */
export default function StaticBackdrop() {
  return (
    <div className="absolute inset-0 overflow-hidden bg-[#050912]">
      {/* Night sky gradient down to the waterline */}
      <div className="absolute inset-0 bg-gradient-to-b from-[#060d1c] via-[#0a1830] to-[#061018]" />

      {/* Distant glow across the water */}
      <div className="absolute inset-x-0 top-[58%] h-40 bg-[radial-gradient(ellipse_at_center,rgba(255,170,90,0.22),transparent_70%)]" />

      {/* Water */}
      <div className="absolute inset-x-0 bottom-0 h-[38%] bg-gradient-to-b from-[#0a1826] to-[#04090f]" />

      {/* A few stars */}
      <div
        className="absolute inset-0 opacity-70"
        style={{
          backgroundImage:
            'radial-gradient(1.5px 1.5px at 12% 18%, #fff, transparent), radial-gradient(1.5px 1.5px at 38% 9%, #cfe3ff, transparent), radial-gradient(1px 1px at 62% 22%, #fff, transparent), radial-gradient(1.5px 1.5px at 81% 12%, #ffe9c4, transparent), radial-gradient(1px 1px at 27% 31%, #fff, transparent), radial-gradient(1px 1px at 72% 36%, #dbe9ff, transparent)',
        }}
      />
    </div>
  )
}
