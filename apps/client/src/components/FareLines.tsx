import React from 'react';
import { View, useWindowDimensions } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import {
  deviceOnCubaTime, fareAmount, fareLineAmount, fareLinePhrase, fareReasonPhrases, TRICICOIN_NAME,
  type FareBreakdown, type FareLine, type FarePhrase,
} from '@tricigo/utils';
import type { FareWaitTerms } from '@tricigo/types';

interface FareLinesProps {
  fare: FareBreakdown;
  /** A TriciCoin ride is read in TriciCoin (1 TriciCoin = 1 CUP). */
  tricicoin?: boolean;
  /** Show the trip line also when it is the only one (a card that is only the breakdown). */
  always?: boolean;
  /** Where the discount comes from, named while booking: the code or the partner place. */
  discountFrom?: string | null;
  /** The discount is being checked again, so `fare` has none: its line stays, without an amount. */
  checkingDiscount?: boolean;
  /** What waiting would cost, before booking. */
  waitTerms?: FareWaitTerms;
  /** The ride being booked is for later: waiting counts from that time (00740). */
  scheduled?: boolean;
}

/**
 * TG-36: what a price is made of and why, in the words every other place uses (the web, the PDF
 * and the e-mail say the same `common:fare_detail`). It shows amounts and never works one out.
 */
export function FareLines({ fare, tricicoin = false, always = false, discountFrom, checkingDiscount = false, waitTerms, scheduled = false }: FareLinesProps) {
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const { t } = useTranslation('common');
  const unit = tricicoin ? TRICICOIN_NAME : undefined;
  // "(Cuba time)" only for someone whose clock shows another hour. A receipt travels, so it always says it.
  const say = (phrase: FarePhrase) =>
    t(`fare_detail.${phrase.word === 'band' && deviceOnCubaTime() ? 'band_here' : phrase.word}`, phrase.vars);
  const reasons = fareReasonPhrases(fare.reasons).map(say);
  // A condition, not a part of the price: apart from the reasons.
  const wait: string[] = [];
  if (waitTerms) {
    const rate = fareAmount(waitTerms.per_minute_cup, unit);
    wait.push(waitTerms.max_minutes == null
      ? t('fare_detail.wait_rule_open', { free: waitTerms.free_minutes, rate })
      : t('fare_detail.wait_rule', { free: waitTerms.free_minutes, rate, max: waitTerms.max_minutes }));
    if (scheduled) wait.push(t('fare_detail.wait_scheduled'));
  }
  const isShare = (line: FareLine) => line.key === 'share';
  const parts: FareLine[] = checkingDiscount
    ? [...fare.lines.filter((line) => !isShare(line)), { key: 'discount', cup: 0 }, ...fare.lines.filter(isShare)]
    : fare.lines;
  const lines = always || parts.length > 1 ? parts : [];

  return (
    <View style={{ gap: 6 }}>
      {lines.map((line) => {
        const label = say(fareLinePhrase(line)) + (line.key === 'discount' && discountFrom ? ` (${discountFrom})` : '');
        const pending = checkingDiscount && line.key === 'discount';
        const amount = pending ? '…' : fareLineAmount(line, unit);
        return (
          <View
            key={line.key}
            testID={`fare-line-${line.key}`}
            accessible
            accessibilityLabel={`${label}: ${pending ? t('fare_detail.checking') : amount}`}
            style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, ...(largeText ? { flexWrap: 'wrap' } : null) }}
          >
            <Text variant="bodySmall" color="secondary" style={{ flex: 1, ...(largeText ? { minWidth: 100 * Math.min(fontScale, 2), flexBasis: '45%' } : null) }}>{label}</Text>
            <Text variant="bodySmall" style={largeText ? { flexShrink: 0, maxWidth: '100%' } : undefined}>{amount}</Text>
          </View>
        );
      })}
      {reasons.length > 0 && (
        <View style={{ gap: 2 }}>
          {reasons.map((reason) => <Text key={reason} testID="fare-reason" variant="caption" color="secondary">{reason}</Text>)}
        </View>
      )}
      {wait.length > 0 && (
        <View style={{ gap: 2 }}>
          {wait.map((line) => <Text key={line} testID="fare-wait" variant="caption" color="secondary">{line}</Text>)}
        </View>
      )}
    </View>
  );
}
