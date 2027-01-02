'use client';

import { useTranslation } from '@tricigo/i18n';

/**
 * The «Prueba» mark of a row that belongs to a test account (TG-143). Same look as the chip of the
 * assist page. Callers render it only when the field is `=== true`: before 00777 the field is
 * absent, and an absent field must not mark a row nor claim it is real.
 */
export function TestChip() {
  const { t } = useTranslation('admin');
  return (
    <span
      data-testid="test-chip"
      className="inline-flex shrink-0 rounded-full bg-surface-sunken px-2 py-0.5 text-xs font-semibold text-ink-muted"
    >
      {t('test_accounts.chip')}
    </span>
  );
}

/**
 * The «Prueba» cell of a CSV row (TG-143): «Sí» when the customer or the driver is a test account
 * (the mark of the rows), «No» when both are known real, «sin dato» before 00777 (no marks).
 */
export function testMarkCsv(
  t: (key: string) => string,
  customerIsTest: boolean | undefined,
  driverIsTest: boolean | undefined,
): string {
  if (customerIsTest === true || driverIsTest === true) return t('test_accounts.csv_yes');
  if (customerIsTest === false && driverIsTest === false) return t('test_accounts.csv_no');
  return t('test_accounts.csv_unknown');
}
