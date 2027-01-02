'use client';

import { useState, type FormEvent } from 'react';
import { fleetService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { DriverFleet } from '@tricigo/types';
import {
  fleetEditErrorTexts,
  fleetEditFormFromFleet,
  parseFleetEditForm,
  type FleetEditFormErrors,
  type FleetEditFormValues,
} from '@tricigo/utils/fleet/fleetEditForm';
import { FormButton, FormMessage } from '@/components/FormField';
import { Button } from '@/components/ui/Button';
import { Fields } from '@/components/ui/Field';
import styles from '@/components/ui/ui.module.css';
import { useOneAtATime } from '@/lib/useOneAtATime';
import { fleetFailure } from './failures';
import { FleetFields } from './FleetFields';

const ID = 'fleet-edit';
/** The field of each error, in the order of the form. */
const FIELDS: [keyof FleetEditFormErrors, string][] = [
  ['name', 'name'], ['city', 'city'], ['vehicleTypes', 'types'], ['vehicleCount', 'count'], ['hoursStart', 'start'], ['hoursEnd', 'end'], ['ridesPerDay', 'rides'],
];

/**
 * Corrects the data of the fleet. The fields start from it once: a later read
 * never writes over what the owner typed.
 */
export function FleetEdit({ fleet, onCancel, onFailed, onSaved }: {
  fleet: DriverFleet;
  onCancel: () => void;
  /** It is not known to be saved: with the answer lost the fleet can be changed already. */
  onFailed: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useTranslation('web');
  // What the owner is correcting: what changed after it is not written over without saying so.
  const [shown] = useState(fleet);
  const [form, setForm] = useState<FleetEditFormValues>(() => fleetEditFormFromFleet(shown));
  const [errors, setErrors] = useState<FleetEditFormErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const oneAtATime = useOneAtATime();

  const change = (part: Partial<FleetEditFormValues>) => {
    setForm((now) => ({ ...now, ...part }));
    setErrors((now) => ({ ...now, ...Object.fromEntries(Object.keys(part).map((key) => [key, undefined])) }));
    setFailure(null);
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    const parsed = parseFleetEditForm(form);
    if (!parsed.ok) {
      setErrors(parsed.errors);
      setFailure(t('fleet.add_driver_fix_fields'));
      const wrong = FIELDS.find(([key]) => parsed.errors[key]);
      if (wrong) document.getElementById(`${ID}-${wrong[1]}`)?.focus();
      return;
    }
    void oneAtATime(async () => {
      setErrors({});
      setFailure(null);
      setSaving(true);
      try {
        await fleetService.updateFleet(shown, parsed.patch);
        await onSaved();
      } catch (err) {
        console.error('Fleet not saved:', err);
        setFailure(t(fleetFailure(err, 'fleet.edit_failed').textKey));
        onFailed();
      } finally {
        setSaving(false);
      }
    });
  };

  return (
    <form noValidate onSubmit={save} aria-label={t('fleet.edit_fleet')}>
      <FleetFields id={ID} value={form} errors={fleetEditErrorTexts(errors, t)} readOnly={saving} autoFocus onChange={change} />
      <div className={styles.pageEnd}>
        <Fields>
          {failure && <FormMessage tone="error">{failure}</FormMessage>}
          <FormButton type="submit" busy={saving}>{t('fleet.edit_save')}</FormButton>
          <Button wide disabled={saving} onClick={onCancel}>{t('common:cancel')}</Button>
        </Fields>
      </div>
    </form>
  );
}
