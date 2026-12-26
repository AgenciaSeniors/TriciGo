/**
 * How a ride is paid, in the words of the receipts. A mixed or a company ride used to read
 * "TriciCoin" in the trip list, and a company one in its detail too (TG-36).
 */
export function paymentMethodLabel(t: (key: string) => string, method: string): string {
  return t(
    method === 'cash' ? 'driver:trip.cash'
      : method === 'mixed' ? 'rider:payment.mixed'
        : method === 'corporate' ? 'driver:payment.corporate'
          : method === 'stripe' ? 'driver:home.payment_stripe'
            : 'driver:trip.tricicoin',
  );
}
