import type { WalletTransactionRide } from '@tricigo/api/services/wallet';
import { cubaTimeZone, formatCUP } from '@tricigo/utils';

export function formatWalletMovementDate(createdAt: string): string {
  return new Date(createdAt).toLocaleString('es', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: cubaTimeZone(createdAt),
  });
}

export function walletRidePresentation(
  ride: WalletTransactionRide,
  date: string,
  t: (key: string, options?: Record<string, unknown>) => string,
) {
  const destination = ride.dropoff_address?.trim();
  const label = destination
    ? t('driver:earnings.tx_ride_to', { destination, date })
    : t('driver:earnings.tx_ride_on', { date });
  const cashLabel = ride.payment_method === 'cash' && ride.final_fare_cup != null
    ? t('driver:earnings.tx_cash_collected', { amount: formatCUP(ride.final_fare_cup) })
    : null;
  return { label, cashLabel };
}
