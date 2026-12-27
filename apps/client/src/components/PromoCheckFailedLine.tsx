import React, { useEffect } from 'react';
import { AccessibilityInfo, Platform, Pressable } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Text } from '@tricigo/ui/Text';
import { useTokens } from '@/hooks/useTokens';
import { promoCheckFailedOf, useRideStore } from '@/stores/ride.store';

/** The last code VoiceOver was told about: the line mounts again after the map, and it is not news. */
let announcedEntry = 0;

/**
 * TG-467: the booking checks by itself a code already in the field (the home's, the sign-up one,
 * one a canceled ride gave back). When that check gets no answer, the code stays with no discount.
 * This line, next to the price, says so and that a tap on "Aplicar" tries again. It reads the
 * state of the field's entry (promoCheckFailedOf), so a late answer about an older code cannot
 * show or hide it. The price and the request do not change.
 *
 * `waitsForTap`: the home's code was accepted, but the partner place at the destination did not answer
 * what it takes off. The larger discount counts and the code is spent either way (00559), so it gives
 * nothing until the rider taps "Aplicar". The same line says it.
 *
 * "Aplicar" is inside the folded code field, so a tap on the line opens it (Eduardo, 2026-12-25).
 */
export function PromoCheckFailedLine({ waitsForTap = false, onPress }: { waitsForTap?: boolean; onPress: () => void }) {
  const { t } = useTranslation('rider');
  const tokens = useTokens();
  const failed = useRideStore(promoCheckFailedOf) || waitsForTap;
  const entryId = useRideStore((s) => s.promoEntry.id);
  const code = useRideStore((s) => s.promoCode.trim().toUpperCase());
  const line = t('ride.promo_check_failed_line', { code });

  // iOS has no accessibilityLiveRegion. Queued, so it does not cut what VoiceOver is reading.
  useEffect(() => {
    if (Platform.OS !== 'ios' || !failed || announcedEntry === entryId) return;
    announcedEntry = entryId;
    AccessibilityInfo.announceForAccessibilityWithOptions(line, { queue: true });
  }, [failed, entryId, line]);

  if (!failed) return null;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" hitSlop={8} style={{ marginTop: 4 }}>
      <Text
        testID="promo-check-failed-line"
        variant="caption"
        style={{ color: tokens.ink.primary, textAlign: 'center', textDecorationLine: 'underline' }}
        accessibilityLiveRegion="polite"
      >
        {line}
      </Text>
    </Pressable>
  );
}
