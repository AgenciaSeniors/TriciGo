import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text } from '@tricigo/ui/Text';
import { useTokens } from '@/hooks/useTokens';
import { promoCheckFailedOf, useRideStore } from '@/stores/ride.store';

/**
 * TG-467: the booking checks by itself a code already in the field (the home's, the sign-up one,
 * one a canceled ride gave back). When that check gets no answer, the code stays with no discount.
 * This line, next to the price, says so and that a tap on "Aplicar" tries again. It reads the
 * state of the field's entry (promoCheckFailedOf), so a late answer about an older code cannot
 * show or hide it. The price and the request do not change.
 */
export function PromoCheckFailedLine({ marginTop = 4 }: { marginTop?: number }) {
  const { t } = useTranslation('rider');
  const tokens = useTokens();
  const failed = useRideStore(promoCheckFailedOf);
  const code = useRideStore((s) => s.promoCode.trim().toUpperCase());
  if (!failed) return null;
  return (
    <Text
      testID="promo-check-failed-line"
      variant="caption"
      style={{ color: tokens.ink.primary, marginTop, textAlign: 'center' }}
      accessibilityLiveRegion="polite"
    >
      {t('ride.promo_check_failed_line', { code })}
    </Text>
  );
}
