'use client';

/**
 * What the rider pays and how, from the search to the end of the ride (TG-109),
 * as the rider app says it: the same rule and the same texts (@tricigo/utils,
 * ridePayment.ts; `rider:ride_payment.*`). Before completion every figure is an
 * estimate and carries "~"; at the destination a passenger ride says what to
 * hand over; once closed it says only what the server recorded. Without anything
 * known to say, there is no line.
 */
import { useTranslation } from '@tricigo/i18n/web';
import {
  ridePaymentTexts,
  ridePaymentView,
  type RidePaymentInput,
  type RidePaymentSplit,
} from '@tricigo/utils';

interface RidePaymentLineProps {
  ride: RidePaymentInput & { ride_mode?: string | null; requester_rides_along?: boolean | null };
  /** The ride's fare splits: with invitees the rider pays their own part. Null while they have not been read. */
  splits?: ReadonlyArray<RidePaymentSplit> | null;
}

export function RidePaymentLine({ ride, splits = [] }: RidePaymentLineProps) {
  const { t } = useTranslation('rider');
  const view = ridePaymentView(ride, splits);
  const texts = view && ridePaymentTexts(view, ride.ride_mode === 'cargo' || ride.requester_rides_along === false);
  if (!texts) return null;
  const { main, notes } = texts;
  const mainText = t(main.key, main.values);
  const noteTexts = notes.map((note) => t(note.key, note.values));

  if (view.phase === 'closed') {
    return (
      <div className="track-payment-line track-payment-line--closed" data-testid="ride-payment-line">
        <p className="track-payment-line-main">{mainText}</p>
        {noteTexts.map((note) => (
          <p key={note} className="track-payment-line-note">{note}</p>
        ))}
      </div>
    );
  }

  const arrived = view.phase === 'arrived';
  return (
    <div
      className={`track-card track-payment-line${arrived ? ' track-payment-line--arrived' : ''}`}
      data-testid="ride-payment-line"
      role={arrived ? 'status' : undefined}
      aria-live={arrived ? 'polite' : undefined}
    >
      <p className="track-payment-line-main">{mainText}</p>
      {noteTexts.map((note) => (
        <p key={note} className="track-payment-line-note">{note}</p>
      ))}
    </div>
  );
}
