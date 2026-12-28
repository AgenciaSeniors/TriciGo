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
  const label = (key: string) => t(`business_shipment.${key}`);
  const id = useId();
  const [fields, setFields] = useState(emptyParcel);
  const [checked, setChecked] = useState(false);
  const selected = items.find((item) => item.id === fields.pickupId);
  // A refresh can retire the selected place. Never substitute the next one.
  if (fields.pickupId && !selected) {
    setFields(emptyParcel);
    setChecked(false);
  }
  const errors = checked ? parcelErrors(fields) : {};
  function control(key: keyof ParcelFields, title: string) {
    const error = errors[key];
    return {
      id: `${id}-${key}`,
      label: label(title),
      value: fields[key],
      onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
        setFields({ ...fields, [key]: e.target.value }),
      error: error ? label(error) : undefined,
    };
  }

  function proceed(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setChecked(true);
    const [first] = Object.keys(parcelErrors(fields));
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
          <SelectField {...control('pickupId', 'pickup')} required hint={selected?.address}>
            <option value="">{label('select')}</option>
            {items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </SelectField>
        </Fields>
      </Card>
      <div className={styles.columns}>
        <Group title={label('receiver')}>
          <Card padded>
            <Fields>
              <TextField {...control('recipientName', 'recipient')} required maxLength={DELIVERY_MAX_RECIPIENT_NAME} />
              <TextField {...control('recipientPhone', 'mobile')} required type="tel" hint={label('sms')} />
            </Fields>
          </Card>
        </Group>
        <Group title={label('parcel')}>
          <Card padded>
            <Fields>
              <TextArea {...control('description', 'description')} required rows={2} maxLength={DELIVERY_MAX_DESCRIPTION} />
              <TextArea {...control('instructions', 'instructions')} rows={2} maxLength={DELIVERY_MAX_INSTRUCTIONS} />
            </Fields>
          </Card>
        </Group>
      </div>
      <Group title={label('sizes')} note={label('rounding')}>
        <Card padded>
          <Fields>
            <FieldPair>
              <TextField {...control('weightKg', 'weight')} inputMode="decimal" />
              <TextField {...control('lengthCm', 'length')} inputMode="decimal" />
              <TextField {...control('widthCm', 'width')} inputMode="decimal" />
              <TextField {...control('heightCm', 'height')} inputMode="decimal" />
            </FieldPair>
          </Fields>
        </Card>
      </Group>
      <div className={styles.action}>
        <span>{label('note')}</span>
        <Button type="submit" look="primary">{label('next')}</Button>
      </div>
    </form>
  );
}
