'use client';

import { useTranslation } from '@tricigo/i18n/web';
import {
  deviceOnCubaTime, fareAmount, fareLineAmount, fareLinePhrase, fareReasonPhrases, TRICICOIN_NAME,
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

const NOTE = { fontSize: '0.8rem', lineHeight: 1.45, color: 'var(--text-secondary)' } as const;

/**
 * TG-36: what a price is made of and why, in the words every other place uses (the app, the PDF
 * and the e-mail say the same `common:fare_detail`). It shows amounts and never works one out.
 */
export function FareLines({ fare, tricicoin = false, always = false, discountFrom, waitTerms, scheduled = false }: FareLinesProps) {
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
  const lines = always || fare.lines.length > 1 ? fare.lines : [];

  return (
    <>
      {lines.length > 0 && (
        <dl style={{ margin: '0 0 0.5rem', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
          {lines.map((line) => (
            <div
              key={line.key}
              data-testid={`fare-line-${line.key}`}
              // With large text the amount goes below its words, not off the screen.
              style={{ display: 'flex', flexWrap: 'wrap', gap: '0 0.75rem', marginBottom: '0.3rem' }}
            >
              <dt style={{ flex: '1 1 8rem' }}>{say(fareLinePhrase(line))}{line.key === 'discount' && discountFrom ? ` (${discountFrom})` : ''}</dt>
              <dd style={{ margin: '0 0 0 auto', whiteSpace: 'nowrap', color: 'var(--text-primary)' }}>{fareLineAmount(line, unit)}</dd>
            </div>
          ))}
        </dl>
      )}
      {reasons.length > 0 && (
        <div style={NOTE}>{reasons.map((reason) => <p key={reason} data-testid="fare-reason" style={{ margin: 0 }}>{reason}</p>)}</div>
      )}
      {wait.length > 0 && (
        <div style={{ ...NOTE, marginTop: '0.5rem' }}>{wait.map((line) => <p key={line} data-testid="fare-wait" style={{ margin: 0 }}>{line}</p>)}</div>
      )}
    </>
  );
}
