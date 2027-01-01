'use client';

import { useTranslation } from '@tricigo/i18n/web';
import type { FleetMemberFormValues } from '@tricigo/utils/fleet/fleetMemberForm';
import type { FleetRequestRowErrorTexts } from '@tricigo/utils/fleet/fleetRequestForm';
import { TextField } from '@/components/ui/Field';

/** What the owner says of a driver: in the request, and when one is added later. */
export function DriverFields({ id, value, errors, readOnly, autoFocus, onChange }: {
  /** Before the name of each field: `${id}-name`, `${id}-phone`… */
  id: string;
  value: FleetMemberFormValues;
  errors?: FleetRequestRowErrorTexts;
  readOnly?: boolean;
  autoFocus?: boolean;
  onChange: (field: keyof FleetMemberFormValues, text: string) => void;
}) {
  const { t } = useTranslation('web');
  const field = (name: keyof FleetMemberFormValues) => ({
    id: `${id}-${name}`,
    // The data of somebody else: nothing here is of who is writing.
    autoComplete: 'off',
    readOnly,
    value: value[name],
    onChange: (e: { target: { value: string } }) => onChange(name, e.target.value),
  });
  return (
    <>
      <TextField {...field('name')} label={t('fleet.add_driver_name')} type="text" autoFocus={autoFocus} error={errors?.name} />
      <TextField {...field('phone')} label={t('fleet.add_driver_phone')} type="tel" placeholder={t('fleet.phone_placeholder')} error={errors?.phone} />
      <TextField {...field('email')} label={t('fleet.add_driver_email')} type="email" autoCapitalize="none" error={errors?.email} />
      <TextField {...field('license')} label={t('fleet.add_driver_license')} type="text" />
      <TextField {...field('idNumber')} label={t('fleet.add_driver_id_number')} type="text" inputMode="numeric" />
    </>
  );
}
