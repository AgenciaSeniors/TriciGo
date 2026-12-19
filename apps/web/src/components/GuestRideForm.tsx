import { useTranslation } from '@tricigo/i18n/web';
import type { GuestRideContact } from '@tricigo/utils';
import './guest-ride.css';

function ChoiceMark() {
  return (
    <svg aria-hidden="true" width="1em" height="1em" viewBox="0 0 16 16" fill="none">
      <path d="m2 8 4 4 8-8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function GuestRideForm({
  value, onChange, disabled,
}: {
  value: GuestRideContact | null;
  onChange: (value: GuestRideContact | null) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation('web');
  return (
    <fieldset className="guest-ride-form" disabled={disabled}>
      <div className="guest-ride-options">
        <button type="button" className={`btn-base ${value ? 'btn-secondary-outline' : 'btn-primary-solid'}`} aria-pressed={!value} onClick={() => onChange(null)}>
          {!value && <ChoiceMark />}
          {t('guest_ride.self')}
        </button>
        <button type="button" className={`btn-base ${value ? 'btn-primary-solid' : 'btn-secondary-outline'}`} aria-pressed={!!value}
          onClick={() => { if (!value) onChange({ name: '', phone: '' }); }}>
          {value && <ChoiceMark />}
          {t('guest_ride.guest')}
        </button>
      </div>
      {value && <>
        <label>{t('guest_ride.name')}
          <input className="input-base" aria-label={t('guest_ride.name')}
            value={value.name} onChange={(event) => onChange({ ...value, name: event.target.value })} />
        </label>
        <label>{t('guest_ride.phone')}
          <input className="input-base" aria-label={t('guest_ride.phone')} type="tel"
            value={value.phone} onChange={(event) => onChange({ ...value, phone: event.target.value })} />
        </label>
        <p>{t('guest_ride.payer')}</p>
      </>}
    </fieldset>
  );
}
