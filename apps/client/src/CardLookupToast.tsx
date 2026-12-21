import type { CardLookupResult, GameSettings } from '@upndown/shared-types';

// The answer to a card lookup (the card seeker or the Nas check): where the card is, or that it is not one of the game's cards.
export function CardLookupToast({ toast, settings }: { toast: CardLookupResult | null; settings: GameSettings | undefined }): JSX.Element | null {
  if (!toast) return null;
  return (
    <div className="card-lookup-toast" role="status" aria-live="polite">
      {toast.playerName ? `${toast.playerName} checked — ` : ''}
      <strong>{toast.cardValue}</strong>:{' '}
      {toast.status === 'in-draw' && '📦 In Draw Pile'}
      {toast.status === 'in-hand' && `🤚 In Hand (${toast.holderName ?? '?'})`}
      {toast.status === 'played' && '✓ Played'}
      {toast.status === 'out-of-range' && `Not one of this game's cards (${settings?.minCardValue ?? '?'} to ${settings?.maxCardValue ?? '?'})`}
    </div>
  );
}
