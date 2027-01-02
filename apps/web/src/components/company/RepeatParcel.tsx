'use client';

import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import {
  deliveryFormProblems, normalizeRecipientPhone, DELIVERY_MAX_DESCRIPTION, DELIVERY_MAX_RECIPIENT_NAME,
} from '@tricigo/utils';
import { useShownAddress } from '@/lib/useShownAddress';
import { Button } from '../ui/Button';
import { Fields, FieldPair, TextArea, TextField } from '../ui/Field';
import { Card, Figures, Group } from '../ui/Group';

type Parcel = {
  businessId: string;
  pickupId: string;
  recipientName: string;
  recipientPhone: string;
  description: string;
  weightKg: number | null;
  lengthCm: number | null;
  widthCm: number | null;
  heightCm: number | null;
};
type Selection = { reference: string; requestId: string };
export type HistoryContext = { businessId: string; operatorId: string; contextId: string };

export interface RepeatFlow {
  /** The parent requests just this parcel and issues a fresh requestId on every selection. */
  onSelect: (reference: string) => void;
  selection: Selection | null;
  source: (HistoryContext & Selection & { parcel: Parcel }) | 'failed' | null;
  onBack: () => void;
  /** Start a new destination step. No order, intent or previous quote is carried forward. */
  onDraft: (parcel: Parcel & { instructions: null }) => void;
}

function validMeasurements(parcel: Parcel) {
  const text = (n: number | null) => n === null ? '' : String(n);
  const problems = deliveryFormProblems({
    ...parcel, weightKg: text(parcel.weightKg), lengthCm: text(parcel.lengthCm),
    widthCm: text(parcel.widthCm), heightCm: text(parcel.heightCm),
  });
  return !problems.some(p => p.field === 'weight' || p.field === 'measures')
    && [parcel.lengthCm, parcel.widthCm, parcel.heightCm].every(n => n === null || (Number.isInteger(n) && n <= 2147483647));
}

export function RepeatParcel({ context, flow, branch }: {
  context: HistoryContext;
  flow: RepeatFlow;
  branch?: { id: string; name: string };
}) {
  const { t } = useTranslation('web');
  const { selection, source, onBack, onDraft } = flow;
  const valid = branch?.id && selection?.requestId && source && source !== 'failed'
    && selection.reference === source.reference && selection.requestId === source.requestId
    && context.operatorId === source.operatorId && context.contextId === source.contextId
    && context.businessId === source.businessId && source.parcel.businessId === context.businessId
    && source.parcel.pickupId === branch.id && validMeasurements(source.parcel);
  if (!valid) {
    return (
      <Card padded>
        <p role="status">{source === null && branch ? t('shipment_history.loading') : t('repeat_parcel.unavailable')}</p>
        <Button onClick={onBack}>{t('repeat_parcel.back')}</Button>
      </Card>
    );
  }
  return <Review key={JSON.stringify([selection.requestId, selection.reference, branch.id])} branch={branch.name} parcel={source.parcel} onBack={onBack} onDraft={onDraft} />;
}

function Review({ parcel, branch, onDraft, onBack }: Pick<RepeatFlow, 'onDraft' | 'onBack'> & {
  parcel: Parcel; branch: string;
}) {
  const { t, i18n } = useTranslation('web');
  const { shownName } = useShownAddress();
  const id = useId();
  const [recipient, setRecipient] = useState(parcel.recipientName);
  const [phone, setPhone] = useState(parcel.recipientPhone);
  const [description, setDescription] = useState(parcel.description);
  const [checked, setChecked] = useState(false);
  const [sent, setSent] = useState(false);
  const recipientName = recipient.trim();
  const recipientPhone = normalizeRecipientPhone(phone);
  const badName = !/\p{L}/u.test(recipientName) || /\p{Cc}/u.test(recipient) || recipientName.length > DELIVERY_MAX_RECIPIENT_NAME;
  const badPhone = !/^\+53[56]\d{7}$/.test(recipientPhone);
  const badDescription = !/[\p{L}\p{N}]/u.test(description) || /\p{Cc}/u.test(description.replaceAll('\n', ''))
    || description.trim().length > DELIVERY_MAX_DESCRIPTION;

  function proceed(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sent) return;
    setChecked(true);
    if (badName || badPhone || badDescription) {
      document.getElementById(id + (badName ? '-name' : badPhone ? '-phone' : '-description'))?.focus();
      return;
    }
    setSent(true);
    onDraft({
      businessId: parcel.businessId, pickupId: parcel.pickupId,
      recipientName, recipientPhone, description: description.trim(), instructions: null,
      weightKg: parcel.weightKg, lengthCm: parcel.lengthCm, widthCm: parcel.widthCm, heightCm: parcel.heightCm,
    });
  }

  const number = new Intl.NumberFormat(i18n.language);
  const measure = (label: string, value: number | null) => value === null ? [] : [{ label, value: number.format(value) }];
  return (
    <Group title={t('repeat_parcel.title')}>
      <form autoComplete="off" noValidate onSubmit={proceed}>
        <Fields>
          <Figures>{[
            { label: t('shipment_history.branch'), value: shownName(branch) },
            ...measure(t('repeat_parcel.weight'), parcel.weightKg), ...measure(t('repeat_parcel.length'), parcel.lengthCm),
            ...measure(t('repeat_parcel.width'), parcel.widthCm), ...measure(t('repeat_parcel.height'), parcel.heightCm),
          ]}</Figures>
          <Card padded>
            <Fields>
              <p>{t('repeat_parcel.notice')}</p>
              <TextField id={id + '-name'} label={t('repeat_parcel.recipient')} value={recipient} required disabled={sent}
                onChange={e => setRecipient(e.target.value)} error={checked && badName ? t('repeat_parcel.invalid_name') : undefined} />
              <TextField id={id + '-phone'} type="tel" label={t('repeat_parcel.phone')} value={phone} required disabled={sent}
                onChange={e => setPhone(e.target.value)} error={checked && badPhone ? t('repeat_parcel.invalid_phone') : undefined} />
              <TextArea id={id + '-description'} label={t('repeat_parcel.description')} value={description} required disabled={sent}
                onChange={e => setDescription(e.target.value)} error={checked && badDescription ? t('repeat_parcel.invalid_description') : undefined} />
              <FieldPair>
                <Button onClick={onBack}>{t('repeat_parcel.back')}</Button>
                <Button type="submit" look="primary" busy={sent}>{t('repeat_parcel.next')}</Button>
              </FieldPair>
            </Fields>
          </Card>
        </Fields>
      </form>
    </Group>
  );
}
