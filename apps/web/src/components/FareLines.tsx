'use client';

import { useTranslation } from '@tricigo/i18n/web';
import {
  fareAmount, fareLineAmount, fareLinePhrase, fareReasonPhrases, TRICICOIN_NAME,
  type FareBreakdown, type FarePhrase,
} from '@tricigo/utils';
import type { FareWaitTerms } from '@tricigo/types';

interface FareLinesProps {
  fare: FareBreakdown;
  /** Booking in TriciCoin: the amounts are read in TriciCoin (1 TriciCoin = 1 CUP). */
  tricicoin?: boolean;
  /** Show the trip line also when it is the only one (a card that is only the breakdown). */
  always?: boolean;
  /** Where the discount comes from, named while booking: the code or the partner place. */
  discountFrom?: string | null;
  /** What waiting would cost, before booking. */
  waitTerms?: FareWaitTerms;
  /** The ride being booked is for later: waiting counts from that time (00740). */
  scheduled?: boolean;
}

/**
 * TG-36: what a price is made of and why, in the words every other place uses (the app, the PDF
 * and the e-mail say the same `common:fare_detail`). It shows amounts and never works one out.
 */
export function FareLines({ fare, tricicoin = false, always = false, discountFrom, waitTerms, scheduled = false }: FareLinesProps) {
  const { t } = useTranslation('common');
  const unit = tricicoin ? TRICICOIN_NAME : undefined;
  const say = (phrase: FarePhrase) => t(`fare_detail.${phrase.word}`, phrase.vars);
  const reasons = fareReasonPhrases(fare.reasons).map(say);
  if (waitTerms) {
    const rate = fareAmount(waitTerms.per_minute_cup, unit);
    reasons.push(waitTerms.max_minutes == null
      ? t('fare_detail.wait_rule_open', { free: waitTerms.free_minutes, rate })
      : t('fare_detail.wait_rule', { free: waitTerms.free_minutes, rate, max: waitTerms.max_minutes }));
    if (scheduled) reasons.push(t('fare_detail.wait_scheduled'));
  }
  const lines = always || fare.lines.length > 1 ? fare.lines : [];

  return (
    <>
      {lines.length > 0 && (
        <dl style={{ margin: '0 0 0.5rem', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
          {lines.map((line) => (
            <div
              key={line.key}
              data-testid={`fare-line-${line.key}`}
              style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', marginBottom: '0.3rem' }}
            >
              <dt>{say(fareLinePhrase(line))}{line.key === 'discount' && discountFrom ? ` (${discountFrom})` : ''}</dt>
              <dd style={{ margin: 0, whiteSpace: 'nowrap', color: 'var(--text-primary)' }}>{fareLineAmount(line, unit)}</dd>
            </div>
          ))}
        </dl>
      )}
      {reasons.map((reason) => (
        <p key={reason} data-testid="fare-reason" style={{ margin: '0 0 0.35rem', fontSize: '0.8rem', lineHeight: 1.45, color: 'var(--text-secondary)' }}>{reason}</p>
      ))}
    </>
  );
}
