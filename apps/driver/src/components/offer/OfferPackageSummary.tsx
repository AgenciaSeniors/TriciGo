/**
 * OfferPackageSummary — the package of a delivery on the offer card
 * (TG-9 point 10).
 *
 * Until now the card only showed a "Cargo" chip and the driver accepted a
 * delivery without knowing what it was. This asks get_offer_package (00721),
 * which answers a driver with a pending offer with the package only: never the
 * recipient, the delivery code or the instructions. While it loads, or when
 * there is nothing to show (function missing, offer gone), it renders nothing:
 * the card works as before.
 */
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { PlainText as RNText } from '@tricigo/ui/PlainText';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from '@tricigo/i18n';
import { deliveryService, type OfferPackage } from '@tricigo/api';
import { midnightEmber } from '@tricigo/theme';
import { offerPackageFacts } from '@/utils/offerPackage';

export function OfferPackageSummary({ rideId }: { rideId: string }) {
  const { t, i18n } = useTranslation('driver');
  const [pkg, setPkg] = useState<OfferPackage | null>(null);

  useEffect(() => {
    let alive = true;
    setPkg(null);
    deliveryService
      .getOfferPackage(rideId)
      .then((found) => {
        if (alive) setPkg(found);
      })
      .catch(() => {
        // getOfferPackage already turns errors into null; nothing to show.
      });
    return () => {
      alive = false;
    };
  }, [rideId]);

  if (!pkg) return null;
  const facts = offerPackageFacts(pkg, t, i18n.language || 'es');
  const description = pkg.package_description?.trim() || null;
  const accompanies = pkg.client_accompanies === true;
  if (facts.length === 0 && !description && !accompanies) return null;

  const a11y = [
    t('delivery.package_details'),
    facts.join(', '),
    description,
    accompanies ? t('delivery.client_accompanies') : null,
  ].filter(Boolean).join('. ');

  return (
    <View
      accessible
      accessibilityLabel={a11y}
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 10,
        backgroundColor: midnightEmber.map.bg.surface,
        borderColor: midnightEmber.map.line.default,
        borderWidth: 1,
        borderRadius: midnightEmber.radius.input,
        paddingVertical: 10,
        paddingHorizontal: 12,
        marginBottom: 14,
      }}
    >
      <Ionicons
        name="cube-outline"
        size={16}
        color={midnightEmber.accent[500]}
        style={{ marginTop: 2 }}
      />
      <View style={{ flex: 1, gap: 2 }}>
        {facts.length > 0 && (
          <RNText style={{ ...midnightEmber.text.caption, color: midnightEmber.map.text.secondary }}>
            {facts.join(' · ')}
          </RNText>
        )}
        {description && (
          <RNText
            style={{ ...midnightEmber.text.body, color: midnightEmber.map.text.primary }}
            numberOfLines={2}
          >
            {description}
          </RNText>
        )}
        {accompanies && (
          <RNText style={{ ...midnightEmber.text.caption, color: midnightEmber.state.info }}>
            {t('delivery.client_accompanies')}
          </RNText>
        )}
      </View>
    </View>
  );
}
