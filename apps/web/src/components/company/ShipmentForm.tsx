'use client';

// The first step of a shipment of a business (TG-446): from which place, for whom and what.

import { useId, useState, type ChangeEvent, type FormEvent } from 'react';
import type { BusinessPickup } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { PACKAGE_CATEGORIES } from '@tricigo/types';
import { DELIVERY_MAX_DESCRIPTION, DELIVERY_MAX_INSTRUCTIONS, DELIVERY_MAX_RECIPIENT_NAME, PACKAGE_CATEGORY_LABELS } from '@tricigo/utils';
import { reasonLang } from '@/components/DeliveryVehiclePicker';
import { Button } from '@/components/ui/Button';
import { Fields, FieldPair, SelectField, TextArea, TextField } from '@/components/ui/Field';
import { Card, Group } from '@/components/ui/Group';
import styles from '@/components/ui/ui.module.css';
import { useShownAddress } from '@/lib/useShownAddress';
import { parcelErrors, type ParcelFields } from './parcelDetails';

export function ShipmentForm({ places, fields, onChange, onContinue }: {
  places: readonly BusinessPickup[];
  fields: ParcelFields;
  onChange: (fields: ParcelFields) => void;
  onContinue: () => void;
}) {
  const { t, i18n } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const id = useId();
  const lang = reasonLang(i18n.language);
  const [checked, setChecked] = useState(false);
  const errors = checked ? parcelErrors(fields) : [];
  const messages: Partial<Record<keyof ParcelFields, string>> = {
    pickupId: t('business_shipment.invalid_pickup'),
    recipientName: t('business_shipment.invalid_recipient'),
    recipientPhone: t('business_shipment.invalid_mobile'),
    description: t('business_shipment.invalid_description'),
    instructions: t('business_shipment.invalid_instructions'),
    weightKg: t('business_shipment.invalid_weight'),
    lengthCm: t('business_shipment.invalid_size'),
    widthCm: t('business_shipment.invalid_size'),
    heightCm: t('business_shipment.invalid_size'),
  };
  const control = (key: keyof ParcelFields, label: string) => ({
    id: `${id}-${key}`,
    label,
    value: fields[key],
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => onChange({ ...fields, [key]: e.target.value }),
    error: errors.includes(key) ? messages[key] : undefined,
  });

  const proceed = (event: FormEvent) => {
    event.preventDefault();
    setChecked(true);
    const [first] = parcelErrors(fields);
    if (first) document.getElementById(`${id}-${first}`)?.focus();
    else onContinue();
  };
  const pickup = places.find((place) => place.id === fields.pickupId);

  return (
    <form noValidate autoComplete="off" onSubmit={proceed}>
      <Group title={t('business_shipment.pickup')}>
        <Card padded>
          <Fields>
            <SelectField {...control('pickupId', t('business_shipment.pickup_place'))} required hint={pickup && shownAddress(pickup.address)}>
              <option value="">{t('business_shipment.select')}</option>
              {places.map((place) => <option key={place.id} value={place.id}>{place.name}</option>)}
            </SelectField>
          </Fields>
        </Card>
      </Group>
      <Group title={t('business_shipment.receiver')}>
        <Card padded>
          <Fields>
            <TextField {...control('recipientName', t('business_shipment.recipient'))} required maxLength={DELIVERY_MAX_RECIPIENT_NAME} />
            <TextField {...control('recipientPhone', t('business_shipment.mobile'))} required type="tel" hint={t('business_shipment.sms')} />
          </Fields>
        </Card>
      </Group>
      <Group title={t('business_shipment.parcel')} note={t('business_shipment.rounding')}>
        <Card padded>
          <Fields>
            <TextArea {...control('description', t('business_shipment.description'))} required rows={2} maxLength={DELIVERY_MAX_DESCRIPTION} />
            <SelectField {...control('category', t('business_shipment.category'))}>
              <option value="">{t('business_shipment.no_category')}</option>
              {PACKAGE_CATEGORIES.map((one) => <option key={one} value={one}>{PACKAGE_CATEGORY_LABELS[one][lang]}</option>)}
            </SelectField>
            <TextArea {...control('instructions', t('business_shipment.instructions'))} rows={2} maxLength={DELIVERY_MAX_INSTRUCTIONS} />
            <p className={styles.text}>{t('business_shipment.sizes')}</p>
            <FieldPair>
              <TextField {...control('weightKg', t('business_shipment.weight'))} inputMode="decimal" />
              <TextField {...control('lengthCm', t('business_shipment.length'))} inputMode="decimal" />
              <TextField {...control('widthCm', t('business_shipment.width'))} inputMode="decimal" />
              <TextField {...control('heightCm', t('business_shipment.height'))} inputMode="decimal" />
            </FieldPair>
          </Fields>
        </Card>
      </Group>
      <div className={styles.pageEnd}><Button type="submit" look="primary" wide>{t('business_shipment.to_destination')}</Button></div>
    </form>
  );
}
