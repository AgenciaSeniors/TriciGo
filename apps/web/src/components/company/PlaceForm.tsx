'use client';

// A place of a business: its name, its address with a point, and what the
// driver has to know (TG-444). The address is picked from the search or on the
// map, as a saved place is: a text without a point is never saved.

import { useRef, useState } from 'react';
import type { BusinessPickup } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { searchOriginInCuba } from '@tricigo/utils';
import { FormButton, FormMessage } from '@/components/FormField';
import { Button } from '@/components/ui/Button';
import { Fields, TextArea, TextField } from '@/components/ui/Field';
import { Card } from '@/components/ui/Group';
import styles from '@/components/ui/ui.module.css';
import { AddressPointField, useAddressPoint } from './AddressPoint';
import type { PersonFormError } from './PersonForm';

export function PlaceForm({ id, place, save, errorOf, onCancel }: {
  id: string;
  /** The one to change, or null for a new one. */
  place: BusinessPickup | null;
  /** The form leaves the page when it ends well: whoever shows it takes it away. */
  save: (place: Omit<BusinessPickup, 'id'>) => Promise<void>;
  errorOf: (err: unknown) => PersonFormError;
  onCancel: () => void;
}) {
  const { t } = useTranslation('web');
  const [name, setName] = useState(place?.name ?? '');
  const [instructions, setInstructions] = useState(place?.instructions ?? '');
  const [saving, setSaving] = useState(false);
  const sending = useRef(false);
  const [error, setError] = useState<PersonFormError | null>(null);

  const at = useAddressPoint(place && { address: place.address, lat: place.lat, lng: place.lng }, () => setError(null));
  const { point } = at;

  const missing = !name.trim()
    ? t('business_places.missing_name')
    : !point
      ? t('business_places.missing_address')
      : !searchOriginInCuba({ latitude: point.lat, longitude: point.lng })
        ? t('business_places.error.outside')
        : null;

  const submit = async () => {
    if (missing || !point || sending.current) return;
    sending.current = true;
    setSaving(true);
    setError(null);
    try {
      const settled = await at.settle();
      if (!settled) return;
      await save({
        name: name.replace(/\s+/g, ' ').trim(),
        ...settled,
        instructions: instructions.replace(/\s+/g, ' ').trim() || null,
      });
    } catch (err) {
      setError(errorOf(err));
    } finally {
      sending.current = false;
      setSaving(false);
    }
  };

  return (
    <Card padded>
      <Fields>
        <h3 className={styles.formTitle}>{t(place ? 'business_places.edit_title' : 'business_places.new_title')}</h3>
        <TextField
          id={`${id}-name`}
          label={t('business_places.name')}
          type="text"
          autoComplete="off"
          maxLength={60}
          value={name}
          onChange={(e) => { setName(e.target.value); setError(null); }}
          placeholder={t('business_places.name_placeholder')}
          error={error?.field ? error.text : null}
        />
        <AddressPointField
          at={at}
          label={t('business_places.address')}
          placeholder={t('business_places.address_placeholder')}
          pinName={place?.name ?? t('business_places.title')}
          mapName={t('business_places.map')}
        />
        <TextArea
          id={`${id}-instructions`}
          label={t('business_places.instructions')}
          rows={2}
          maxLength={200}
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          placeholder={t('business_places.instructions_placeholder')}
        />
        {error && !error.field && <FormMessage tone="error">{error.text}</FormMessage>}
        <FormButton id={`${id}-save`} onClick={() => { void submit(); }} disabled={missing !== null} missing={missing} busy={saving}>
          {t(saving ? 'business_places.saving' : 'business_places.save')}
        </FormButton>
        <Button wide onClick={onCancel}>{t('corporate_cancel')}</Button>
      </Fields>
    </Card>
  );
}
