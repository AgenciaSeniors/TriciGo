import { View } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { formatTriciCoinNumber, splitRechargeCup } from '@tricigo/utils';

interface Shortfall {
  /** What is left to cover of a recharge that was returned after its balance was spent (TG-493). */
  owedCup: number;
  /** What this recharge brings, or null while the amount or the exchange rate is not known. */
  creditedCup: number | null;
}

/** In the form: what comes out of this recharge, and why. */
export function RechargeShortfallNotice({ owedCup, creditedCup, asked }: Shortfall & {
  /** The person had pressed "Pagar con tarjeta" before this could be read. */
  asked: boolean;
}) {
  const { t } = useTranslation('common');
  const split = creditedCup === null ? null : splitRechargeCup(creditedCup, owedCup);
  return (
    <View accessibilityLiveRegion={asked ? 'assertive' : 'none'} className="bg-primary-50 dark:bg-primary-900/20 rounded-lg p-3 mb-3">
      <Text variant="caption" color="primary">
        {t('wallet.recharge_shortfall_owed', { covers: formatTriciCoinNumber(split?.covers ?? owedCup) })}
      </Text>
      {split && split.stillOwed > 0 ? (
        <Text variant="caption" color="primary" style={{ marginTop: 4 }}>
          {t('wallet.recharge_shortfall_rest', { rest: formatTriciCoinNumber(split.stillOwed) })}
        </Text>
      ) : null}
      {asked ? (
        <Text variant="caption" color="primary" style={{ marginTop: 4 }}>{t('wallet.recharge_shortfall_again')}</Text>
      ) : null}
    </View>
  );
}

/** Over "Pagar con tarjeta", which stays in view when the notice scrolls away: nobody pays without reading it. */
export function RechargeShortfallSummary({ owedCup, creditedCup }: Shortfall) {
  const { t } = useTranslation('common');
  if (owedCup <= 0 || creditedCup === null) return null;
  const { covers, arrives } = splitRechargeCup(creditedCup, owedCup);
  return (
    <Text variant="bodySmall" className="font-semibold mb-2" style={{ textAlign: 'center' }}>
      {t('wallet.recharge_shortfall_summary', { covers: formatTriciCoinNumber(covers), arrives: formatTriciCoinNumber(arrives) })}
    </Text>
  );
}
