'use client';

import { useTranslation } from '@tricigo/i18n/web';
import './booking-fields.css';

/** The most the app asks for too. A vehicle takes up to MAX_SEATS; past it the page says so. */
export const MAX_PASSENGERS = 6;

interface Props {
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}

/** "Pasajeros" on /book (TG-478): how many people travel, the rider included. */
export function PassengerStepper({ value, onChange, disabled = false }: Props) {
  const { t } = useTranslation('web');
  return (
    <div className="passenger-stepper" role="group" aria-labelledby="passenger-stepper-label">
      <span id="passenger-stepper-label">{t('rider:ride.passengers', { defaultValue: 'Pasajeros' })}</span>
      <div>
        <button
          type="button"
          onClick={() => onChange(value - 1)}
          disabled={disabled || value <= 1}
          aria-label={t('book.passengers_fewer_aria', { defaultValue: 'Menos pasajeros' })}
        >
          <span aria-hidden="true">−</span>
        </button>
        <output aria-live="polite">{value}</output>
        <button
          type="button"
          onClick={() => onChange(value + 1)}
          disabled={disabled || value >= MAX_PASSENGERS}
          aria-label={t('book.passengers_more_aria', { defaultValue: 'Más pasajeros' })}
        >
          <span aria-hidden="true">+</span>
        </button>
      </div>
    </div>
  );
}
