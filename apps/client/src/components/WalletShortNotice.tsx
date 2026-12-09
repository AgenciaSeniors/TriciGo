import React from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { useTokens } from '@/hooks/useTokens';

/**
 * TG-81: TriciCoin is selected and the balance does not cover the ride
 * (walletCoversFare). Said before the rider taps "Solicitar", with the two
 * ways out: a toast fired on the tap was not seen over the booking sheet.
 * The request button stays on (the tap reads the balance again), and a tap
 * that fails for another reason, such as no connection, says so beside it.
 */
export function WalletShortNotice({ onRecharge, onPayCash }: { onRecharge: () => void; onPayCash: () => void }) {
  const { t } = useTranslation('rider');
  const tokens = useTokens();
  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={{
        marginTop: 8,
        padding: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: tokens.accent.warm,
        backgroundColor: tokens.bg.elev1,
        gap: 10,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ionicons name="wallet-outline" size={18} color={tokens.accent.warm} />
        <Text variant="caption" style={{ flex: 1, color: tokens.ink.primary, fontWeight: '600' }}>
          {t('ride.wallet_short_msg', { defaultValue: 'No tienes saldo suficiente. Recarga o paga en efectivo.' })}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Button
            title={t('ride.wallet_short_recharge', { defaultValue: 'Recargar' })}
            size="sm"
            variant="outline"
            fullWidth
            onPress={onRecharge}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            title={t('ride.wallet_short_pay_cash', { defaultValue: 'Pagar en efectivo' })}
            size="sm"
            fullWidth
            onPress={onPayCash}
          />
        </View>
      </View>
    </View>
  );
}
