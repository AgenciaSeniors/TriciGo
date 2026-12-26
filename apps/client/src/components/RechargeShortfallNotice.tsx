import { View } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { formatTriciCoinNumber, type splitRechargeCup } from '@tricigo/utils';

/** What this recharge does with what is owed, or null while the amount or the exchange rate is not known. */
type Split = ReturnType<typeof splitRechargeCup> | null;

/** In the form: what comes out of this recharge, and why. */
export function RechargeShortfallNotice({ owedCup, split, asked }: {
  /** What is left to cover of a recharge that was returned after its balance was spent (TG-493). 0: another one covered it meanwhile. */
  owedCup: number;
  split: Split;
  /** The person had pressed "Pagar con tarjeta" before this could be read, or with another exchange rate. */
  asked: boolean;
}) {
  const { t } = useTranslation('common');
  return (
    <View accessibilityLiveRegion={asked ? 'assertive' : 'none'} className="bg-primary-50 dark:bg-primary-900/20 rounded-lg p-3 mb-3">
      <Text variant="caption" color="primary">
        {owedCup === 0 ? t('wallet.recharge_shortfall_gone')
          : split ? t('wallet.recharge_shortfall_owed', { covers: formatTriciCoinNumber(split.covers) })
          : t('wallet.recharge_shortfall_unknown', { owed: formatTriciCoinNumber(owedCup) })}
      </Text>
      {split && split.stillOwed > 0 ? (
        <Text variant="caption" color="primary" style={{ marginTop: 4 }}>
          {t('wallet.recharge_shortfall_rest', { rest: formatTriciCoinNumber(split.stillOwed) })}
        </Text>
      ) : null}
      {asked && split ? (
        <Text variant="caption" color="primary" style={{ marginTop: 4 }}>{t('wallet.recharge_shortfall_again')}</Text>
      ) : null}
    </View>
  );
}

/** Over "Pagar con tarjeta", which stays in view when the notice scrolls away: nobody pays without reading it. */
export function RechargeShortfallSummary({ split }: { split: Split }) {
  const { t } = useTranslation('common');
  if (!split) return null;
  return (
    <Text variant="bodySmall" className="font-semibold mb-2" style={{ textAlign: 'center' }}>
      {split.covers === 0
        ? t('wallet.recharge_shortfall_arrives', { arrives: formatTriciCoinNumber(split.arrives) })
        : t('wallet.recharge_shortfall_summary', { covers: formatTriciCoinNumber(split.covers), arrives: formatTriciCoinNumber(split.arrives) })}
    </Text>
  );
}
