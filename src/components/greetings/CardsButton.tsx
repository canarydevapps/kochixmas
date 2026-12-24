import { greetingsStore, useGreetings } from '../../world/greetings/store'

/**
 * "Cards", as an icon in the identity chip beside photo mode: opens the list of
 * greeting cards collected this visit, with the mute and block controls.
 */
export default function CardsButton() {
  const { cards, cardsOpen, muted } = useGreetings()
  const count = cards.length
  return (
    <button
      type="button"
      onClick={() => greetingsStore.setCardsOpen(!cardsOpen)}
      aria-label={`Greeting cards, ${count} collected${muted ? ', greetings muted' : ''}`}
      aria-expanded={cardsOpen}
      title="Greeting cards"
      className="relative flex h-8 w-8 items-center justify-center rounded-full border border-white/15 text-white/75 transition hover:bg-white/10 hover:text-white pointer-coarse:h-11 pointer-coarse:w-11"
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
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M3 7l9 6 9-6" />
      </svg>
      {muted && (
        <span aria-hidden className="absolute -bottom-0.5 -left-0.5 h-2 w-2 rounded-full bg-white/60" />
      )}
      {count > 0 && (
        <span
          aria-hidden
          className="absolute -top-1 -right-1 min-w-[1rem] rounded-full bg-amber-300 px-1 text-[0.6rem] leading-4 font-bold text-stone-900"
        >
          {count > 99 ? '99+' : count}
        </span>
      )}
    </button>
  )
}
