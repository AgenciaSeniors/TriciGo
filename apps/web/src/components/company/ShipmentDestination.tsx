'use client';

// The second step of a shipment of a business (TG-446): where it goes, as a point with its address, and
// what the driver has to know there. The address belongs to a customer of the shop: this browser does not
// keep it among its recent places, and nothing else of the parcel goes into the search.

import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import type { BusinessPickup } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { searchOriginInCuba } from '@tricigo/utils';
import { FieldError } from '@/components/FormField';
import { Button } from '@/components/ui/Button';
import { Fields, TextArea } from '@/components/ui/Field';
import { Card } from '@/components/ui/Group';
import styles from '@/components/ui/ui.module.css';
import { useShownAddress } from '@/lib/useShownAddress';
import { AddressPointField, type AddressPoint, type useAddressPoint } from './AddressPoint';
import { badNotes, NOTES_MAX, type ParcelFields } from './parcelDetails';

export function ShipmentDestination({ pickup, before, at, fields, onChange, onBack, onContinue }: {
  pickup: BusinessPickup;
  /** Where the shipment that is asked for again went. */
  before: { address: string; point: AddressPoint | null } | null;
  at: ReturnType<typeof useAddressPoint>;
  fields: ParcelFields;
  onChange: (fields: ParcelFields) => void;
  onBack: () => void;
  onContinue: (point: AddressPoint) => void;
}) {
  const { t } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const id = useId();
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const going = useRef(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  const near = useMemo(() => ({ latitude: pickup.lat, longitude: pickup.lng }), [pickup.lat, pickup.lng]);

  const wrongPoint = !at.point
    ? t('business_shipment.invalid_address')
    : !searchOriginInCuba({ latitude: at.point.lat, longitude: at.point.lng })
      ? t('business_shipment.error.outside')
      : null;
  const wrongNotes = badNotes(fields);

  const proceed = async (event: FormEvent) => {
    event.preventDefault();
    setChecked(true);
    if (going.current) return;
    if (wrongPoint || wrongNotes) {
      const first = wrongPoint ? document.querySelector<HTMLElement>(`[data-point="${id}"] input`) : document.getElementById(`${id}-notes`);
      first?.focus();
      return;
    }
    going.current = true;
    setBusy(true);
    const point = await at.settle();
    // They went back to the parcel meanwhile.
    if (!here.current) return;
    going.current = false;
    setBusy(false);
    if (point) onContinue(point);
  };

  return (
    <form noValidate autoComplete="off" onSubmit={(event) => { void proceed(event); }}>
      <Card padded>
        <Fields>
          {before && at.point === before.point && (
            <p className={styles.text}>{before.point ? t('business_shipments.repeated_point') : t('business_shipments.repeated_address', { address: shownAddress(before.address) })}</p>
          )}
          <div data-point={id} style={{ display: 'contents' }}>
            <AddressPointField
              at={at}
              label={t('business_shipment.address')}
              placeholder={t('business_places.address_placeholder')}
              pinName={t('business_shipment.destination')}
              mapName={t('business_shipment.map')}
              near={near}
              recents={false}
            />
          </div>
          {checked && wrongPoint && <FieldError>{wrongPoint}</FieldError>}
          <TextArea
            id={`${id}-notes`}
            label={t('business_shipment.notes')}
            rows={2}
            maxLength={NOTES_MAX}
            value={fields.dropoffNotes}
            onChange={(e) => onChange({ ...fields, dropoffNotes: e.target.value })}
            error={checked && wrongNotes ? t('business_shipment.invalid_notes') : undefined}
          />
          <Button type="submit" look="primary" wide busy={busy}>{t('business_shipment.to_price')}</Button>
          <Button wide onClick={onBack}>{t('business_shipment.back')}</Button>
        </Fields>
      </Card>
    </form>
  );
}
