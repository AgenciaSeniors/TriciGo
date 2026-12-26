'use client';

// A place of a business: its name, its address with a point, and what the
// driver has to know (TG-444). The address is picked from the search or on the
// map, as a saved place is: a text without a point is never saved.

import { useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import type { BusinessPickup } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { enrichWithCrossStreets, haversineDistance, reverseGeocode, searchOriginInCuba, type GeoPoint, type LocationPreset } from '@tricigo/utils';
import { AddressAutocomplete } from '@/components/AddressAutocomplete';
import { FormButton, FormMessage } from '@/components/FormField';
import { MapLoading } from '@/components/MapStatus';
import { Button } from '@/components/ui/Button';
import { Fields, TextArea, TextField } from '@/components/ui/Field';
import { Card } from '@/components/ui/Group';
import { Icon } from '@/components/ui/Icon';
import styles from '@/components/ui/ui.module.css';
import { COMPLETION_WAIT_MS, completeLine, presetLabel, saysItsBlock } from '@/lib/pickedLocation';
import { useShownAddress } from '@/lib/useShownAddress';
import type { PersonFormError } from './PersonForm';

const PlaceMap = dynamic(() => import('@/app/profile/saved-locations/SavedLocationsMap'), {
  ssr: false,
  loading: () => <MapLoading className="saved-places-map" style={{ height: 280 }} />,
});

/** A tap this close to the address moves the door, not the address. */
const SAME_ADDRESS_M = 150;

interface Point { address: string; lat: number; lng: number }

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
  const { shownAddress } = useShownAddress();
  const [name, setName] = useState(place?.name ?? '');
  const [instructions, setInstructions] = useState(place?.instructions ?? '');
  const [point, setPoint] = useState<Point | null>(place && { address: place.address, lat: place.lat, lng: place.lng });
  /** The text of the address was edited and has no point. */
  const [typing, setTyping] = useState(false);
  const [onMap, setOnMap] = useState(false);
  /** Where the map was tapped, when the point came from it: its pin there. */
  const [tapped, setTapped] = useState<GeoPoint | null>(null);
  const [saving, setSaving] = useState(false);
  const sending = useRef(false);
  const [error, setError] = useState<PersonFormError | null>(null);

  /** Which choice is the last one: the street of an older one arrives late and is dropped. */
  const choice = useRef(0);
  /** The address of the last choice, once its street is known. */
  const address = useRef<Promise<string | null>>(Promise.resolve(null));
  const choose = (next: Point | null, line: Promise<string | null> = Promise.resolve(null)) => {
    const mine = ++choice.current;
    setPoint(next);
    setError(null);
    address.current = line.then((full) => {
      if (full && mine === choice.current) setPoint((now) => now && { ...now, address: full });
      return full;
    });
  };

  const pick = (preset: LocationPreset) => {
    const { latitude: lat, longitude: lng } = preset;
    setTyping(false);
    setOnMap(false);
    setTapped(null);
    choose({ address: presetLabel(preset), lat, lng }, saysItsBlock(preset)
      ? undefined
      : completeLine(lat, lng).then((line) => line && presetLabel(preset, line)));
  };

  const tap = (lat: number, lng: number) => {
    setTyping(false);
    setTapped({ latitude: lat, longitude: lng });
    if (point && !typing && haversineDistance({ latitude: point.lat, longitude: point.lng }, { latitude: lat, longitude: lng }) <= SAME_ADDRESS_M) {
      const line = address.current;
      choose({ ...point, lat, lng }, line);
      return;
    }
    choose({ address: `${lat.toFixed(5)}, ${lng.toFixed(5)}`, lat, lng }, reverseGeocode(lat, lng).catch(() => null));
  };

  // The same list while its point is the same: a new one draws the pin and moves the map again.
  const pins = useMemo(() => (point && !tapped
    ? [{ label: place?.name ?? t('business_places.title'), address: point.address, latitude: point.lat, longitude: point.lng, kind: 'other' }]
    : []), [point, tapped, place, t]);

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
      const mine = choice.current;
      // With no answer in time the place keeps its point, and the server gives a ride the corner of it.
      const full = await Promise.race([address.current, new Promise<null>((late) => { setTimeout(late, COMPLETION_WAIT_MS, null); })]);
      // Another point was chosen while the street of this one was on its way: nobody pressed for that one.
      if (mine !== choice.current) return;
      await save({
        name: name.replace(/\s+/g, ' ').trim(),
        address: (full ?? point.address).trim().slice(0, 500),
        lat: point.lat,
        lng: point.lng,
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
        <div className={styles.address}>
          <AddressAutocomplete
            label={t('business_places.address')}
            placeholder={t('business_places.address_placeholder')}
            value={typing ? undefined : shownAddress(point?.address ?? '')}
            mapboxToken={process.env.NEXT_PUBLIC_MAPBOX_TOKEN || ''}
            enrichAddress={enrichWithCrossStreets}
            onSelect={(r) => pick({ label: r.displayName ?? r.place_name ?? r.address, address: r.address, latitude: r.latitude, longitude: r.longitude })}
            onEdit={() => { setTyping(true); choose(null); }}
            onClear={() => { setTyping(false); choose(null); }}
          />
          {point && <p className={styles.picked}><Icon name="check" size={18} /><span>{shownAddress(point.address)}</span></p>}
        </div>
        <div>
          <PlaceMap
            name={t('business_places.map')}
            locations={pins}
            selectMode={onMap}
            chosenPoint={point && tapped}
            onMapClick={onMap ? tap : undefined}
          />
          {onMap && <p role="status" className={styles.groupNote}>{t('business_places.map_hint')}</p>}
        </div>
        <Button wide aria-pressed={onMap} onClick={() => { setOnMap(!onMap); setTapped(null); }}>
          <Icon name="pin" size={18} />{t(onMap ? 'business_places.picking' : 'business_places.pick')}
        </Button>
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
