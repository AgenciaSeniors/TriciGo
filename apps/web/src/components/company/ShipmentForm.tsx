'use client';

import { useId, useState, type ChangeEvent, type FormEvent } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { DELIVERY_MAX_DESCRIPTION, DELIVERY_MAX_INSTRUCTIONS, DELIVERY_MAX_RECIPIENT_NAME } from '@tricigo/utils';
import { Button } from '../ui/Button';
import { Fields, FieldPair, SelectField, TextArea, TextField } from '../ui/Field';
import { Card, Group } from '../ui/Group';
import { emptyParcel, parcelDraft, parcelErrors, type ParcelFields } from './parcelDetails';
import ui from '../ui/ui.module.css';
import styles from './ShipmentForm.module.css';

type Place = { id: string; name: string; address: string };
type Props = {
  operatorId: string;
  business: { id: string; name: string };
  places: { operatorId: string; businessId: string; items: readonly Place[] } | null;
  /** Hand off to the local destination step. This does not submit an order. */
  onContinue: (draft: ReturnType<typeof parcelDraft>) => void;
};

/** The parent supplies the current operator's available places and owns async results. */
export function ShipmentForm({ operatorId, business, places, onContinue }: Props) {
  const { t } = useTranslation('web');
  const heading = useId();
  const items = places?.operatorId === operatorId && places.businessId === business.id ? places.items : null;
  return (
    <section aria-labelledby={heading} className={styles.business}>
      <h2 id={heading} className={ui.companyName}>{business.name}</h2>
      {items?.length ? (
        <Details key={JSON.stringify([operatorId, business.id])} businessId={business.id} items={items} onContinue={onContinue} />
      ) : (
        <Card padded>
          <p role="status">{items ? t('business_shipment.empty') : t('business_shipment.loading')}</p>
        </Card>
      )}
    </section>
  );
}

function Details({ businessId, items, onContinue }: {
  businessId: string; items: readonly Place[]; onContinue: Props['onContinue'];
}) {
  const { t } = useTranslation('web');
  const id = useId();
  const [fields, setFields] = useState(emptyParcel);
  const [checked, setChecked] = useState(false);
  const selected = items.find((item) => item.id === fields.pickupId);
  // A refresh can retire the selected place. Never substitute the next one.
  if (fields.pickupId && !selected) {
    setFields(emptyParcel);
    setChecked(false);
  }
  const errors = checked ? parcelErrors(fields) : [];
  const messages: Record<keyof ParcelFields, string> = {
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
  function control(key: keyof ParcelFields, title: string) {
    return {
      id: `${id}-${key}`,
      label: title,
      value: fields[key],
      onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
        setFields({ ...fields, [key]: e.target.value }),
      error: errors.includes(key) ? messages[key] : undefined,
    };
  }

  function proceed(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setChecked(true);
    const [first] = parcelErrors(fields);
    if (first) {
      document.getElementById(`${id}-${first}`)?.focus();
      return;
    }
    if (selected) onContinue(parcelDraft(businessId, fields));
  }

  return (
    <form noValidate autoComplete="off" onSubmit={proceed} className={styles.form}>
      <Card padded>
        <Fields>
          <SelectField {...control('pickupId', t('business_shipment.pickup'))} required hint={selected?.address}>
            <option value="">{t('business_shipment.select')}</option>
            {items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </SelectField>
        </Fields>
      </Card>
      <div className={styles.columns}>
        <Group title={t('business_shipment.receiver')}>
          <Card padded>
            <Fields>
              <TextField {...control('recipientName', t('business_shipment.recipient'))} required maxLength={DELIVERY_MAX_RECIPIENT_NAME} />
              <TextField {...control('recipientPhone', t('business_shipment.mobile'))} required type="tel" hint={t('business_shipment.sms')} />
            </Fields>
          </Card>
        </Group>
        <Group title={t('business_shipment.parcel')}>
          <Card padded>
            <Fields>
              <TextArea {...control('description', t('business_shipment.description'))} required rows={2} maxLength={DELIVERY_MAX_DESCRIPTION} />
              <TextArea {...control('instructions', t('business_shipment.instructions'))} rows={2} maxLength={DELIVERY_MAX_INSTRUCTIONS} />
            </Fields>
          </Card>
        </Group>
      </div>
      <Group title={t('business_shipment.sizes')} note={t('business_shipment.rounding')}>
        <Card padded>
          <Fields>
            <FieldPair>
              <TextField {...control('weightKg', t('business_shipment.weight'))} inputMode="decimal" />
              <TextField {...control('lengthCm', t('business_shipment.length'))} inputMode="decimal" />
              <TextField {...control('widthCm', t('business_shipment.width'))} inputMode="decimal" />
              <TextField {...control('heightCm', t('business_shipment.height'))} inputMode="decimal" />
            </FieldPair>
          </Fields>
        </Card>
      </Group>
      <div className={styles.action}>
        <span>{t('business_shipment.note')}</span>
        <Button type="submit" look="primary">{t('business_shipment.next')}</Button>
      </div>
    </form>
  );
}
