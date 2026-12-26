// ============================================================
// What removing a person from a company, or suspending the company, does to its
// open rides (TG-492). The server decides it (00855): a ride without a driver is
// canceled, one with a driver goes on and the company pays it. Here are only the
// words the app and the web show before, from the server's two numbers.
// ============================================================

export interface CompanyOpenRides {
  /** Searching or scheduled, without a driver: they are canceled. */
  to_cancel: number;
  /** With a driver assigned or under way: the company still pays them. */
  to_pay: number;
}

type TranslateFn = (key: string, options?: { count?: number }) => string;

/**
 * One sentence for each kind of ride the person has, or the one that says they
 * have none. `t` is any i18next `t`: the keys carry their namespace.
 */
export function removedPersonRidesText(t: TranslateFn, rides: CompanyOpenRides): string[] {
  const lines = [
    ...(rides.to_cancel > 0 ? [t('common:company_rides.canceled', { count: rides.to_cancel })] : []),
    ...(rides.to_pay > 0 ? [t('common:company_rides.paid', { count: rides.to_pay })] : []),
  ];
  return lines.length > 0 ? lines : [t('common:company_rides.none')];
}
