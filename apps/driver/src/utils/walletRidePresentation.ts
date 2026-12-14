import type { WalletTransactionRide } from '@tricigo/api/services/wallet';
import { formatCUP, formatDateTime, formatTime } from '@tricigo/utils';

export function walletRidePresentation(
  ride: WalletTransactionRide,
  t: (key: string, options?: Record<string, unknown>) => string,
) {
  const at = ride.completed_at ?? ride.created_at;
  const day = formatDateTime(at, { day: 'numeric', month: 'short' });
  const time = formatTime(at).replace(/^0(?=\d:)/, '');
  const destination = ride.dropoff_address?.trim();
  const date = `${day} ${time}`;
  const label = destination
    ? t('driver:earnings.tx_ride_to', { destination, date })
    : t('driver:earnings.tx_ride_on', { date });
  const cashLabel = ride.payment_method === 'cash' && ride.final_fare_cup != null
    ? t('driver:earnings.tx_cash_collected', { amount: formatCUP(ride.final_fare_cup) })
    : null;
  return { label, cashLabel };
}
