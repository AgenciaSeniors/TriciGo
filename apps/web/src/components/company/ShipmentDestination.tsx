'use client';

import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { useShownAddress } from '@/lib/useShownAddress';
import { Button } from '../ui/Button';
import { Fields, TextArea, TextField } from '../ui/Field';
import { Card, Group } from '../ui/Group';
import ui from '../ui/ui.module.css';
import styles from './ShipmentDestination.module.css';

// Structural input from the parcel step. The parent tags each snapshot
// with the context in which it was produced, including a new ID on return.
type Context = { contextId: string; operatorId: string; businessId: string };
type Parcel = {
  businessId: string;
  pickupId: string;
  recipientName: string;
  recipientPhone: string;
  description: string;
  instructions: string | null;
  weightKg: number | null;
  lengthCm: number | null;
  widthCm: number | null;
  heightCm: number | null;
};
type Pickup = { id: string; name: string; address: string };
type Draft = Context & { parcel: Parcel };

interface Props {
  context: Context;
  business: { id: string; name: string };
  places: (Context & { items: readonly Pickup[] }) | null;
  draft: Draft;
  busy?: boolean;
  onBack: () => void;
  /** Continue to point selection. Only dropoffAddress is a public map query. */
  onContinue: (values: Draft & { dropoffAddress: string; dropoffNotes: string | null }) => void;
}

export function ShipmentDestination({ context, business, draft, places, onBack, busy, onContinue }: Props) {
  const { t } = useTranslation('web');
  const matches = (snapshot: Context) => snapshot.contextId === context.contextId
    && snapshot.operatorId === context.operatorId && snapshot.businessId === context.businessId;
  const pickup = context.contextId && context.operatorId && context.businessId
    && business.id === context.businessId && draft.parcel.businessId === business.id
    && matches(draft) && places && matches(places)
    && places.items.find(place => place.id === draft.parcel.pickupId);
  if (!pickup) {
    return (
      <Card padded>
        <p role="status">{t('shipment_destination.unavailable')}</p>
        <Button disabled={busy} onClick={onBack}>{t('shipment_destination.edit')}</Button>
      </Card>
    );
  }
  return (
    <div className={styles.step}>
      <h2 className={ui.companyName}>{business.name}</h2>
      <DestinationForm
        key={JSON.stringify([context.contextId, context.businessId, context.operatorId, pickup.id])}
        pickup={pickup} draft={draft} onBack={onBack} onContinue={onContinue} busy={busy}
      />
    </div>
  );
}

function DestinationForm({ pickup, draft, busy, onBack, onContinue }: Pick<Props, 'draft' | 'busy' | 'onBack' | 'onContinue'> & {
  pickup: Pickup;
}) {
  const { t, i18n } = useTranslation('web');
  const id = useId();
  const { shownAddress, shownName } = useShownAddress();
  // Preserve the user's exact keystrokes. Only stored pickup data is formatted.
  const [destinationInput, setDestinationInput] = useState('');
  const [notes, setNotes] = useState('');
  const [checked, setChecked] = useState(false);
  const { parcel } = draft;
  const dropoffAddress = destinationInput.trim();
  const dropoffNotes = notes.trim() || null;
  // Match the destination constraints in 00848. Keep line breaks only in the note.
  const badAddress = !/[\p{L}\p{N}]/u.test(dropoffAddress)
    || /\p{Cc}/u.test(destinationInput) || Array.from(dropoffAddress).length > 500;
  const badNotes = /\p{Cc}/u.test(notes.replaceAll('\n', '')) || Array.from(dropoffNotes ?? '').length > 200;
  const number = new Intl.NumberFormat(i18n.language, { useGrouping: false });
  const details = [
    [t('shipment_destination.pickup'), shownName(pickup.name) + '\n' + shownAddress(pickup.address)],
    [t('shipment_destination.recipient'), parcel.recipientName + '\n' + parcel.recipientPhone],
    [t('shipment_destination.parcel'), parcel.description],
    [t('shipment_destination.care'), parcel.instructions],
    [t('shipment_destination.weight'), parcel.weightKg === null ? null : number.format(parcel.weightKg)],
    [t('shipment_destination.length'), parcel.lengthCm === null ? null : number.format(parcel.lengthCm)],
    [t('shipment_destination.width'), parcel.widthCm === null ? null : number.format(parcel.widthCm)],
    [t('shipment_destination.height'), parcel.heightCm === null ? null : number.format(parcel.heightCm)],
  ];

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setChecked(true);
    if (badAddress || badNotes) {
      document.getElementById(id + (badAddress ? '-address' : '-notes'))?.focus();
      return;
    }
    onContinue({ ...draft, dropoffAddress, dropoffNotes });
  }

  return (
    <form className={styles.columns} onSubmit={submit} autoComplete="off" noValidate>
      <Group title={t('shipment_destination.review')}>
        <Card padded>
          <dl className={styles.details}>
            {details.map(([label, value]) => value !== null && (
              <div key={label}>
                <dt>{label}</dt>
                <dd dir="auto">{value}</dd>
              </div>
            ))}
          </dl>
          <Button onClick={onBack} disabled={busy}>{t('shipment_destination.edit')}</Button>
        </Card>
      </Group>
      <Group title={t('shipment_destination.title')}>
        <Card padded>
          <Fields>
            <TextField
              id={id + '-address'} label={t('shipment_destination.address')}
              value={destinationInput} onChange={e => setDestinationInput(e.target.value)} required disabled={busy}
              error={checked && badAddress ? t('shipment_destination.invalid_address') : undefined}
            />
            <TextArea
              id={id + '-notes'} label={t('shipment_destination.notes')}
              value={notes} onChange={e => setNotes(e.target.value)} disabled={busy}
              error={checked && badNotes ? t('shipment_destination.invalid_notes') : undefined}
            />
            <p className={styles.note}>{t('shipment_destination.info')}</p>
            <Button type="submit" wide look="primary" busy={busy}>{t('shipment_destination.next')}</Button>
          </Fields>
        </Card>
      </Group>
    </form>
  );
}
