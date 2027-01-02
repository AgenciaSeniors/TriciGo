'use client';

// An address with its point, for a business (TG-444, TG-446): picked from the
// search or on the map, never a text alone. Its state is a hook, so a form of
// several steps keeps it while the field is not on the page.

import { useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useTranslation } from '@tricigo/i18n/web';
import { enrichWithCrossStreets, haversineDistance, reverseGeocode, type GeoPoint, type LocationPreset } from '@tricigo/utils';
import { AddressAutocomplete } from '@/components/AddressAutocomplete';
import { MapLoading } from '@/components/MapStatus';
import { Button } from '@/components/ui/Button';
import { Icon } from '@/components/ui/Icon';
import styles from '@/components/ui/ui.module.css';
import { ADDRESS_MAX_LENGTH, COMPLETION_WAIT_MS, completeLine, presetLabel, saysItsBlock } from '@/lib/pickedLocation';
import { useShownAddress } from '@/lib/useShownAddress';

const PointMap = dynamic(() => import('@/app/profile/saved-locations/SavedLocationsMap'), {
  ssr: false,
  loading: () => <MapLoading className="saved-places-map" style={{ height: 280 }} />,
});

/** A tap this close to the address moves the door, not the address. */
const SAME_ADDRESS_M = 150;

export interface AddressPoint { address: string; lat: number; lng: number }

export function useAddressPoint(initial: AddressPoint | null, onChange: () => void) {
  const [point, setPoint] = useState(initial);
  /** The text of the address was edited and has no point. */
  const [typing, setTyping] = useState(false);
  const [onMap, setOnMap] = useState(false);
  /** Where the map was tapped, when the point came from it: its pin there. */
  const [tapped, setTapped] = useState<GeoPoint | null>(null);

  /** Which choice is the last one: the street of an older one arrives late and is dropped. */
  const choice = useRef(0);
  /** The address of the last choice, once its street is known. */
  const address = useRef<Promise<string | null>>(Promise.resolve(null));
  const choose = (next: AddressPoint | null, line: Promise<string | null> = Promise.resolve(null)) => {
    const mine = ++choice.current;
    setPoint(next);
    onChange();
    address.current = line.then((full) => {
      if (full && mine === choice.current) setPoint((now) => now && { ...now, address: full });
      return full;
    });
  };

  return {
    point,
    typing,
    onMap,
    tapped,
    pick: (preset: LocationPreset) => {
      const { latitude: lat, longitude: lng } = preset;
      setTyping(false);
      setOnMap(false);
      setTapped(null);
      choose({ address: presetLabel(preset), lat, lng }, saysItsBlock(preset)
        ? undefined
        : completeLine(lat, lng).then((line) => line && presetLabel(preset, line)));
    },
    tap: (lat: number, lng: number) => {
      setTyping(false);
      setTapped({ latitude: lat, longitude: lng });
      if (point && !typing && haversineDistance({ latitude: point.lat, longitude: point.lng }, { latitude: lat, longitude: lng }) <= SAME_ADDRESS_M) {
        const line = address.current;
        choose({ ...point, lat, lng }, line);
        return;
      }
      choose({ address: `${lat.toFixed(5)}, ${lng.toFixed(5)}`, lat, lng }, reverseGeocode(lat, lng).catch(() => null));
    },
    edit: () => { setTyping(true); choose(null); },
    clear: () => { setTyping(false); choose(null); },
    toggleMap: () => { setOnMap(!onMap); setTapped(null); },
    /**
     * The point with its street. With no answer in time it keeps its point, and the server gives a ride the
     * corner of it. Null: another one was chosen meanwhile, and nobody pressed for that one.
     */
    settle: async (): Promise<AddressPoint | null> => {
      const mine = choice.current;
      const full = await Promise.race([address.current, new Promise<null>((late) => { setTimeout(late, COMPLETION_WAIT_MS, null); })]);
      return point && mine === choice.current ? { ...point, address: (full ?? point.address).trim().slice(0, ADDRESS_MAX_LENGTH) } : null;
    },
  };
}

export function AddressPointField({ at, label, placeholder, pinName, mapName, near, recents }: {
  at: ReturnType<typeof useAddressPoint>;
  label: string;
  placeholder: string;
  /** What the pin of the map is called. */
  pinName: string;
  mapName: string;
  /** The search looks around here first, and the map opens here. The same object while it is the same place. */
  near?: GeoPoint;
  /** See AddressAutocomplete. */
  recents?: boolean;
}) {
  const { t } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const { point, typing, onMap, tapped } = at;

  // The same list while its point is the same: a new one draws the pin and moves the map again.
  const pins = useMemo(() => (point && !tapped
    ? [{ label: pinName, address: point.address, latitude: point.lat, longitude: point.lng, kind: 'other' }]
    : []), [point, tapped, pinName]);

  return (
    <>
      <div className={styles.address}>
        <AddressAutocomplete
          label={label}
          placeholder={placeholder}
          value={typing ? undefined : shownAddress(point?.address ?? '')}
          mapboxToken={process.env.NEXT_PUBLIC_MAPBOX_TOKEN || ''}
          enrichAddress={enrichWithCrossStreets}
          proximity={near}
          recents={recents}
          onSelect={(r) => at.pick({ label: r.displayName ?? r.place_name ?? r.address, address: r.address, latitude: r.latitude, longitude: r.longitude })}
          onEdit={at.edit}
          onClear={at.clear}
        />
        {point && <p className={styles.picked}><Icon name="check" size={18} /><span>{shownAddress(point.address)}</span></p>}
      </div>
      <div>
        <PointMap
          name={mapName}
          center={near}
          locations={pins}
          selectMode={onMap}
          chosenPoint={point && tapped}
          onMapClick={onMap ? at.tap : undefined}
        />
        {onMap && <p role="status" className={styles.groupNote}>{t('business_places.map_hint')}</p>}
      </div>
      <Button wide aria-pressed={onMap} onClick={at.toggleMap}>
        <Icon name="pin" size={18} />{t(onMap ? 'business_places.picking' : 'business_places.pick')}
      </Button>
    </>
  );
}
