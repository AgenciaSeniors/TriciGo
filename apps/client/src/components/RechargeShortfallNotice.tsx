import { View } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { formatTriciCoinNumber, splitRechargeCup } from '@tricigo/utils';

/**
 * Before paying: what comes out of this recharge to cover one that was returned after its balance was
 * spent, and what reaches the wallet (TG-493). The server opens the payment only when this was on screen.
 */
export function RechargeShortfallNotice({ owedCup, creditedCup, asked }: {
  owedCup: number;
  /** What the recharge brings, or null while the amount or the exchange rate is not known. */
  creditedCup: number | null;
  /** The person had pressed "Pagar con tarjeta" before this could be read. */
  asked: boolean;
}) {
  const { t } = useTranslation('common');
  if (owedCup <= 0) return null;
  const split = creditedCup === null ? null : splitRechargeCup(creditedCup, owedCup);
  return (
    <View accessibilityLiveRegion={asked ? 'assertive' : 'none'} className="bg-primary-50 dark:bg-primary-900/20 rounded-lg p-3 mb-3">
      <Text variant="caption" color="primary">
        {t('wallet.recharge_shortfall_owed', { covers: formatTriciCoinNumber(split?.covers ?? owedCup) })}
      </Text>
      {split ? (
        <Text variant="bodySmall" className="font-semibold" style={{ marginTop: 4 }}>
          {t('wallet.recharge_shortfall_arrives', { arrives: formatTriciCoinNumber(split.arrives) })}
        </Text>
      ) : null}
      {split && split.stillOwed > 0 ? (
        <Text variant="caption" color="secondary" style={{ marginTop: 4 }}>
          {t('wallet.recharge_shortfall_rest', { rest: formatTriciCoinNumber(split.stillOwed) })}
        </Text>
      ) : null}
      {asked ? (
        <Text variant="caption" color="primary" style={{ marginTop: 4 }}>{t('wallet.recharge_shortfall_again')}</Text>
      ) : null}
    </View>
  );
}
