'use client';

import { useTranslation } from '@tricigo/i18n/web';
import { MAX_SEATS } from '@tricigo/utils';

interface Props {
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}

/** "Pasajeros" on /book (TG-478): how many people travel, the rider included. Up to what a triciclo takes. */
export function PassengerStepper({ value, onChange, disabled = false }: Props) {
  const { t } = useTranslation('web');
  return (
    <div className="book-seats" role="group" aria-labelledby="passenger-stepper-label">
      <span id="passenger-stepper-label" className="book-label">{t('rider:ride.passengers', { defaultValue: 'Pasajeros' })}</span>
      <div>
        <button
          type="button"
          className="book-mark"
          onClick={() => onChange(value - 1)}
          disabled={disabled || value <= 1}
          aria-label={t('book.passengers_fewer_aria', { defaultValue: 'Menos pasajeros' })}
        >
          <span aria-hidden="true">−</span>
        </button>
        <output aria-live="polite">{value}</output>
        <button
          type="button"
          className="book-mark"
          onClick={() => onChange(value + 1)}
          disabled={disabled || value >= MAX_SEATS}
          aria-label={t('book.passengers_more_aria', { defaultValue: 'Más pasajeros' })}
        >
          <span aria-hidden="true">+</span>
        </button>
      </div>
    </div>
  );
}
