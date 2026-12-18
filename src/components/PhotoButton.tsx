import { socialBus } from '../world/social'

/**
 * Photo mode, as an icon in the identity chip. It used to be a floating pill
 * of its own, which collided with the voice panel at every width it was
 * tried at. P still opens it from anywhere.
 */
export default function PhotoButton() {
  return (
    <button
      type="button"
      onClick={() => socialBus.openPhoto()}
      aria-label="Photo mode"
      aria-keyshortcuts="P"
      title="Photo mode (P)"
      className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 text-white/75 transition hover:bg-white/10 hover:text-white pointer-coarse:h-11 pointer-coarse:w-11"
    >
      <svg
        aria-hidden="true"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
        <circle cx="12" cy="13" r="3.5" />
      </svg>
    </button>
  )
}
