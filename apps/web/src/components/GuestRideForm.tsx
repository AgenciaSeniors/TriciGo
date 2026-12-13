import { useTranslation } from '@tricigo/i18n/web';
import type { GuestRideContact } from '@tricigo/utils';

export function GuestRideForm({
  value, onChange, disabled,
}: {
  value: GuestRideContact | null;
  onChange: (value: GuestRideContact | null) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation('web');
  return (
    <fieldset className="my-3 flex flex-col gap-2" disabled={disabled}>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-base btn-secondary" aria-pressed={!value} onClick={() => onChange(null)}>
          {t('guest_ride.self')}
        </button>
        <button type="button" className="btn-base btn-secondary" aria-pressed={!!value}
          onClick={() => { if (!value) onChange({ name: '', phone: '' }); }}>
          {t('guest_ride.guest')}
        </button>
      </div>
      {value && <>
        <label className="flex flex-col">{t('guest_ride.name')}
          <input className="input-base" aria-label={t('guest_ride.name')}
            value={value.name} onChange={(event) => onChange({ ...value, name: event.target.value })} />
        </label>
        <label className="flex flex-col">{t('guest_ride.phone')}
          <input className="input-base" aria-label={t('guest_ride.phone')} type="tel"
            value={value.phone} onChange={(event) => onChange({ ...value, phone: event.target.value })} />
        </label>
        <p>{t('guest_ride.payer')}</p>
      </>}
    </fieldset>
  );
}
