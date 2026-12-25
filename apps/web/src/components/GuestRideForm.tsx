import { useTranslation } from '@tricigo/i18n/web';
import type { GuestRideContact } from '@tricigo/utils';
import { FormField } from './FormField';
import { ChoiceMark } from './ui/ChoiceMark';
import './guest-ride.css';

/** Where the page sends the focus: the whole block, or the field with a problem. */
export const GUEST_RIDE_IDS = { block: 'guest-ride', name: 'guest-ride-name', phone: 'guest-ride-phone' } as const;

export type GuestRideProblem = 'invalid_name' | 'invalid_phone';

interface GuestRideFormProps {
  value: GuestRideContact | null;
  onChange: (value: GuestRideContact | null) => void;
  disabled?: boolean;
  /** What the last request found wrong: said under its field. */
  problem?: GuestRideProblem | null;
  /** Who pays, and how. */
  payer?: string;
  /** The pickup, when it is the place where the requester is now. */
  devicePickup?: string | null;
  onChangePickup?: () => void;
}

export function GuestRideForm({ value, onChange, disabled, problem, payer, devicePickup, onChangePickup }: GuestRideFormProps) {
  const { t } = useTranslation('web');
  return (
    <fieldset id={GUEST_RIDE_IDS.block} tabIndex={-1} className="guest-ride-form" disabled={disabled}>
      <legend>{t('guest_ride.question')}</legend>
      <div className="guest-ride-options">
        <button type="button" aria-pressed={!value} onClick={() => onChange(null)}>
          {!value && <ChoiceMark />}
          {t('guest_ride.self')}
        </button>
        <button type="button" aria-pressed={!!value} onClick={() => { if (!value) onChange({ name: '', phone: '' }); }}>
          {value && <ChoiceMark />}
          {t('guest_ride.guest')}
        </button>
      </div>
      {value && <>
        {devicePickup && (
          <div className="guest-ride-note" role="status">
            <p>{t('guest_ride.pickup_is_yours', { address: devicePickup })}</p>
            <button type="button" onClick={onChangePickup}>{t('guest_ride.change_pickup')}</button>
          </div>
        )}
        <FormField id={GUEST_RIDE_IDS.name} label={t('guest_ride.name')}
          error={problem === 'invalid_name' ? t('guest_ride.invalid_name') : null}>
          {(control) => (
            <input {...control} className="input-base" autoComplete="off" value={value.name}
              onChange={(event) => onChange({ ...value, name: event.target.value })} />
          )}
        </FormField>
        <FormField id={GUEST_RIDE_IDS.phone} label={t('guest_ride.phone')} hint={t('guest_ride.phone_hint')}
          error={problem === 'invalid_phone' ? t('guest_ride.invalid_phone') : null}>
          {(control) => (
            <input {...control} className="input-base" type="tel" autoComplete="off" value={value.phone}
              onChange={(event) => onChange({ ...value, phone: event.target.value })} />
          )}
        </FormField>
        {payer && <p className="guest-ride-payer">{payer}</p>}
      </>}
    </fieldset>
  );
}

/** Guest rides are on, but another option of the booking leaves the ride for the requester. */
export function GuestRideUnavailable() {
  const { t } = useTranslation('web');
  return (
    <section id={GUEST_RIDE_IDS.block} tabIndex={-1} className="guest-ride-form" aria-label={t('guest_ride.question')}>
      <p className="guest-ride-question">{t('guest_ride.question')}</p>
      <p className="guest-ride-note" role="status">{t('guest_ride.not_available_now')}</p>
    </section>
  );
}
