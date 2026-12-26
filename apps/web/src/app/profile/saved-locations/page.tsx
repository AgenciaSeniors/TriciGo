'use client';

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { customerService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { enrichWithCrossStreets, reverseGeocode, heldFixedSlot, kindAfterEdit, savedPlaceLabel, usablePosition } from '@tricigo/utils';
import type { GeoPoint, LocationPreset } from '@tricigo/utils';
import { AddressAutocomplete } from '@/components/AddressAutocomplete';
import { MapLoading } from '@/components/MapStatus';
import { useConfirmDialog } from '@/components/ConfirmDialog';
import { FormButton, FormMessage } from '@/components/FormField';
import { WebEmptyState } from '@/components/WebEmptyState';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { AccountPage } from '@/components/ui/AccountPage';
import { Button, IconButton } from '@/components/ui/Button';
import { Choices } from '@/components/ui/Choice';
import { Fields, TextArea, TextField } from '@/components/ui/Field';
import { Card, List, Row } from '@/components/ui/Group';
import { Icon } from '@/components/ui/Icon';
import styles from '@/components/ui/ui.module.css';
import { completeLine, presetLabel, saysItsBlock } from '@/lib/pickedLocation';
import { useRead } from '@/lib/useRead';
import { useSessionUserId } from '@/lib/useSessionUserId';
import { useShownAddress } from '@/lib/useShownAddress';

const SavedLocationsMap = dynamic(() => import('./SavedLocationsMap'), {
  ssr: false,
  loading: () => <MapLoading className="saved-places-map" style={{ height: 280 }} />,
});

interface SavedLocation {
  label: string;
  address: string;
  latitude: number;
  longitude: number;
  /** Fixed slot (Casa / Trabajo) — parity with the mobile client (00578). */
  kind?: 'home' | 'work' | 'other';
  /** Details for the driver, prefilled into rides to this place. */
  details?: string | null;
}

const KINDS = ['home', 'work', 'other'] as const;
const KIND_ICONS = { home: 'home', work: 'briefcase', other: 'pin' } as const;
const NONE: SavedLocation[] = [];
/**
 * How long a map point waits for its address. The parts of the lookup give up
 * on their own before that (geo.ts), unless a response is cut half way.
 */
const ADDRESS_WAIT_MS = 15_000;

async function readLocations(userId: string): Promise<{ profileId: string; locations: SavedLocation[] }> {
  const profile = await customerService.ensureProfile(userId);
  return { profileId: profile.id, locations: profile.saved_locations ?? [] };
}

export default function SavedLocationsPage() {
  const { userId } = useSessionUserId();
  // Another account starts with nothing of this one: not its places, nor a form half filled.
  return <SavedLocations key={userId ?? ''} userId={userId} />;
}

function SavedLocations({ userId }: { userId: string | null }) {
  const { t } = useTranslation();
  const { shownAddress } = useShownAddress();
  const placeNames = {
    home: t('common:profile.location_kind_home'),
    work: t('common:profile.location_kind_work'),
  };
  const places = useRead(userId, readLocations);
  const profileId = places.data?.profileId ?? null;
  const locations = places.data?.locations ?? NONE;
  // TG-135 B1: the list as last saved, and the writes in a row. A delete or a
  // save waits for the one before it and is computed on the list it left, the
  // place found by identity (never an index or a list read before an await).
  // Before, the second of two quick deletes wrote back the place the first removed.
  const locationsRef = useRef(locations);
  locationsRef.current = locations;
  const writesRef = useRef<Promise<unknown>>(Promise.resolve());
  // TG-135 B1 r3: a stable in-memory key per saved place. A save replaces the
  // object and carries its key over, so a delete or an edit asked for the old
  // object still finds the place. Never stored.
  const keysRef = useRef(new WeakMap<SavedLocation, number>());
  const nextKeyRef = useRef(0);
  function keyOf(loc: SavedLocation): number {
    let key = keysRef.current.get(loc);
    if (key === undefined) {
      key = ++nextKeyRef.current;
      keysRef.current.set(loc, key);
    }
    return key;
  }
  // One save at a time: Guardar is off and a repeated submit does nothing
  // until the write settles, saved or failed.
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);

  // Form state
  const [showForm, setShowForm] = useState(false);
  const [formLabel, setFormLabel] = useState('');
  const [formAddress, setFormAddress] = useState('');
  // An inferred shortcut is not an explicit choice of the highlighted chip.
  const [chosenKind, setChosenKind] = useState<NonNullable<SavedLocation['kind']> | null>(null);
  const [formKind, setFormKind] = useState<'home' | 'work' | 'other'>('other');
  const [formDetails, setFormDetails] = useState('');
  const [formLat, setFormLat] = useState(0);
  const [formLng, setFormLng] = useState(0);
  // The saved place being edited (its object in the list), null for a new one.
  const [editing, setEditing] = useState<SavedLocation | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<SavedLocation | null>(null);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  // TG-126 review round 1 (B11): the place picked in the form, and the street
  // line of its point. `formAddress` is what gets saved: the public name and
  // its street, never the nickname. A new pick, an edit, the map or a cancel
  // ends the lookup of the previous one.
  const formGenRef = useRef(0);
  // The text to save once the pending lookup ends (null: the form's text as it is).
  const formLineRef = useRef<Promise<string | null>>(Promise.resolve(null));
  const formAddressRef = useRef(formAddress);
  formAddressRef.current = formAddress;
  const [addressEditing, setAddressEditing] = useState(false);
  // The map click whose address is on its way: the form still has the place before it. Its pin
  // goes with it, whatever ends the lookup.
  const [lookup, setLookup] = useState<{ gen: number; point: GeoPoint } | null>(null);
  const findingAddress = lookup?.gen === formGenRef.current;
  // The place of the form, when it was chosen on the map: it keeps its pin there.
  const [mapPoint, setMapPoint] = useState<GeoPoint | null>(null);

  /** A new place for the form: saved as its name and address, completed by its street line. */
  function pickFormPlace(place: LocationPreset) {
    const gen = ++formGenRef.current;
    const base = presetLabel(place);
    setMapPoint(null);
    setFormAddress(base);
    setFormLat(place.latitude);
    setFormLng(place.longitude);
    setAddressEditing(false);
    if (saysItsBlock(place)) { formLineRef.current = Promise.resolve(null); return; }
    const pending = completeLine(place.latitude, place.longitude);
    formLineRef.current = pending.then((line) => {
      const full = presetLabel(place, line);
      if (gen === formGenRef.current && line) setFormAddress(full);
      return full;
    });
  }

  /** The form has no place: its point and pending lookup go (an edit, a clear, a cancel). */
  function dropFormPlace(keepText = false) {
    ++formGenRef.current;
    setLookup(null);
    setMapPoint(null);
    formLineRef.current = Promise.resolve(null);
    if (!keepText) setFormAddress('');
    setFormLat(0);
    setFormLng(0);
  }

  // Errors and confirmations on the page, not in alert() / confirm() (TG-135, F65).
  const { confirm, dialog } = useConfirmDialog();
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const messageRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const pickedRef = useRef<HTMLParagraphElement>(null);
  const [scrollTo, setScrollTo] = useState<'list' | 'form' | 'map' | 'picked' | null>(null);

  // After saving, the view went to the list: it stayed at the bottom of the page,
  // where the form had been. Opening the form scrolls to it the same way. On a
  // phone the map is above the list, out of sight of the form: choosing on it goes
  // up to it, and the point comes back to its address.
  // Without `behavior`, which would animate for everybody: globals.css decides (TG-421).
  useEffect(() => {
    if (!scrollTo) return;
    if (scrollTo === 'picked') {
      // Not under somebody who already went on with another field. Asked now, with the page drawn:
      // when the address arrives there is still time for a tap.
      const focused = document.activeElement;
      if (mapRef.current?.contains(focused) || focused?.contains(mapRef.current)) {
        pickedRef.current?.focus({ preventScroll: true });
        (pickedRef.current ?? formRef.current)?.scrollIntoView?.({ block: 'center' });
      }
    } else {
      const target = { list: messageRef.current ?? listRef.current, form: formRef.current, map: mapRef.current }[scrollTo];
      target?.scrollIntoView?.({ block: 'start' });
    }
    setScrollTo(null);
  }, [scrollTo]);

  /**
   * Writes the list one change at a time. `change` gets the list as the
   * previous write left it and returns the new one, or null to write nothing.
   * Resolves with the list it saved (null: nothing written); throws if the
   * PATCH failed, and the list stays as it was.
   */
  function writeLocations(
    pid: string,
    change: (current: SavedLocation[]) => SavedLocation[] | null,
  ): Promise<SavedLocation[] | null> {
    const run = writesRef.current.catch(() => undefined).then(async () => {
      const next = change(locationsRef.current);
      if (!next) return null;
      await customerService.updateProfile(pid, { saved_locations: next });
      // The next write may start before the page is drawn again.
      locationsRef.current = next;
      places.change((now) => ({ ...now, locations: next }));
      return next;
    });
    writesRef.current = run;
    return run;
  }

  // TG-135 R1: one condition for the button, its hint and handleSave. An
  // edited address keeps its text but loses its point (dropFormPlace(true)):
  // Save stayed enabled, said nothing and sent nothing.
  const saveMissing = !formLabel.trim()
    ? t('web.location_missing_name')
    : findingAddress
      ? t('web:track.stop_picker_resolving')
      : !formAddress.trim()
        ? t('web.location_missing_address')
        : addressEditing || !usablePosition(formLat, formLng)
          ? t('web.location_pick_address_again')
          : null;

  async function handleSave() {
    // A place without a point (an edited text not picked again) is never saved.
    if (!profileId || saveMissing || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    // What is on its way to the server no longer changes: the map stops asking for a point.
    setSelectMode(false);
    try {
      await saveForm(profileId);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function saveForm(pid: string) {
    // B11: the street line of a new pick, waited for at most 3 s from the pick.
    const gen = formGenRef.current;
    const composed = await formLineRef.current;
    if (gen !== formGenRef.current) return;
    const details = formDetails.replace(/\s+/g, ' ').trim().slice(0, 200);
    const kind = editing
      ? kindAfterEdit(editing, heldFixedSlot(locations, locations.indexOf(editing)), chosenKind, formLabel.trim())
      : formKind;
    const newLoc: SavedLocation = {
      ...editing,
      label: formLabel.trim(),
      address: (composed ?? formAddressRef.current).trim(),
      latitude: formLat,
      longitude: formLng,
      kind,
      details: details || null,
    };

    const target = editing;
    const targetKey = target ? keyOf(target) : null;
    let gone = false;
    try {
      await writeLocations(pid, (current) => {
        if (targetKey === null) return [...current, newLoc];
        // The place was deleted while the form was open: it does not come back.
        if (!current.some((loc) => keyOf(loc) === targetKey)) { gone = true; return null; }
        keysRef.current.set(newLoc, targetKey);
        return current.map((loc) => (keyOf(loc) === targetKey ? newLoc : loc));
      });
      if (gone) {
        setMessage({ tone: 'error', text: t('web.location_edit_gone') });
        setScrollTo('list');
        return;
      }
      if (selected && targetKey !== null && keyOf(selected) === targetKey) setSelected(null);
      setShowForm(false);
      setSelectMode(false);
      setEditing(null);
      setFormLabel('');
      dropFormPlace();
      setFormKind('other');
      setChosenKind(null);
      setFormDetails('');
      setMessage({ tone: 'success', text: t('web.location_saved') });
      setScrollTo('list');
    } catch (err) {
      console.error('Error saving location:', err);
      setMessage({ tone: 'error', text: t('web.save_location_error') });
    }
  }

  async function handleDelete(loc: SavedLocation) {
    const pid = profileId;
    if (!pid) return;
    const key = keyOf(loc);
    const ok = await confirm({
      title: t('web.delete_location_confirm'),
      message: savedPlaceLabel(loc, placeNames),
      confirmLabel: t('delete'),
      destructive: true,
    });
    if (!ok) return;
    try {
      // Computed on the list the previous write left, the place found by its key:
      // a save of the same place in between replaced the object, not the place.
      const done = await writeLocations(pid, (current) =>
        current.some((l) => keyOf(l) === key) ? current.filter((l) => keyOf(l) !== key) : null);
      if (!done) return;
      setSelected((s) => (s && keyOf(s) === key ? null : s));
      // Deleting the place being edited closes its form: saving it would bring it back.
      if (editingRef.current && keyOf(editingRef.current) === key) closeForm();
      setMessage({ tone: 'success', text: t('web.location_deleted') });
    } catch (err) {
      console.error('Error deleting location:', err);
      setMessage({ tone: 'error', text: t('web.delete_location_error') });
    }
  }

  function handleEdit(loc: SavedLocation) {
    ++formGenRef.current;
    formLineRef.current = Promise.resolve(null);
    setAddressEditing(false);
    setMapPoint(null);
    setEditing(loc);
    setFormLabel(loc.label);
    setFormAddress(loc.address);
    setChosenKind(null);
    setFormKind(loc.kind ?? heldFixedSlot(locations, locations.indexOf(loc)) ?? 'other');
    setFormDetails(loc.details ?? '');
    setFormLat(loc.latitude);
    setFormLng(loc.longitude);
    setShowForm(true);
    setSelectMode(false);
    setMessage(null);
    setScrollTo('form');
  }

  function closeForm() {
    setShowForm(false);
    setSelectMode(false);
    setEditing(null);
    setFormLabel('');
    dropFormPlace();
    setAddressEditing(false);
    setFormKind('other');
    setChosenKind(null);
    setFormDetails('');
  }

  function handleAddNew() {
    setEditing(null);
    setFormLabel('');
    dropFormPlace();
    setAddressEditing(false);
    setFormKind('other');
    setChosenKind(null);
    setFormDetails('');
    setShowForm(true);
    setSelectMode(false);
    setMessage(null);
    setScrollTo('form');
  }

  /**
   * A map point is a new pick. Review round 2 (B11): the generation is taken
   * when the rider clicks, not when the address arrives, so a newer pick, an
   * edit, a cancel or leaving the map mode drops this answer. The point and
   * its address reach the form together, and end the map mode.
   */
  function handleMapClick(lat: number, lng: number) {
    const gen = ++formGenRef.current;
    const point = { latitude: lat, longitude: lng };
    setLookup({ gen, point });
    formLineRef.current = Promise.resolve(null);
    const fallback = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    let timer: ReturnType<typeof setTimeout>;
    const tooLong = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ADDRESS_WAIT_MS); });
    void Promise.race([reverseGeocode(lat, lng).catch(() => null), tooLong])
      .then((found) => {
        clearTimeout(timer);
        if (gen !== formGenRef.current) return;
        setAddressEditing(false);
        setFormLat(lat);
        setFormLng(lng);
        setFormAddress(found || fallback);
        setMapPoint(point);
        setLookup(null);
        setSelectMode(false);
        setScrollTo('picked');
      });
  }

  /** Leaving the map mode ends the lookup of a click still in flight (B11). */
  function toggleSelectMode() {
    if (!selectMode) {
      // The map takes the focus from here, now or when it has loaded.
      mapRef.current?.focus({ preventScroll: true });
      setScrollTo('map');
    } else if (findingAddress) {
      // Only a click still waiting for its address: a search pick keeps its line.
      ++formGenRef.current;
    }
    setSelectMode(!selectMode);
  }

  return (
    <AccountPage title={t('web.saved_locations')}>
      {dialog}
      {places.failed ? (
        <WebErrorState title={t('web:account.locations_load_error')} onRetry={places.reload} retrying={places.busy} />
      ) : !places.data ? (
        <div className={styles.stack}>
          <MapLoading />
          <WebSkeletonRows count={3} />
        </div>
      ) : (
        <div className={styles.stack}>
          {/* Without a place to show or to pick, a map says nothing. */}
          {(locations.length > 0 || showForm) && (
            <div ref={mapRef} tabIndex={-1}>
              <SavedLocationsMap
                locations={locations}
                selectedIndex={selected ? locations.indexOf(selected) : null}
                selectMode={selectMode}
                chosenPoint={findingAddress ? lookup.point : mapPoint}
                onMapClick={selectMode ? handleMapClick : undefined}
              />
              {selectMode && (
                <p role="status" className={styles.groupNote}>
                  {findingAddress ? t('web:track.stop_picker_resolving') : (
                    <>{t('web.tap_map_to_select')}<span className="sr-only">. {t('web:map.pick_with_keys')}</span></>
                  )}
                </p>
              )}
            </div>
          )}

          {message && <div ref={messageRef}><FormMessage tone={message.tone}>{message.text}</FormMessage></div>}

          {locations.length > 0 ? (
            <div ref={listRef}>
              <List>
                {locations.map((loc, index) => {
                  const name = savedPlaceLabel(loc, placeNames);
                  const details = loc.details?.trim();
                  return (
                    <Row
                      key={index}
                      icon={KIND_ICONS[loc.kind ?? heldFixedSlot(locations, index) ?? 'other']}
                      title={name}
                      detail={
                        <>
                          <span className={styles.line}>{shownAddress(loc.address) || t('web.no_address')}</span>
                          {/* B12: the owner sees the details the driver gets. */}
                          {details && <span className={styles.line}>{t('web.location_details')}: {details}</span>}
                        </>
                      }
                      // Shows it on the map above.
                      pressed={selected === loc}
                      onPress={() => setSelected(selected === loc ? null : loc)}
                      end={
                        <span className={styles.rowButtons}>
                          <IconButton icon="pencil" label={t('web.edit_location_named', { name })} onClick={() => handleEdit(loc)} />
                          <IconButton icon="trash" label={t('web.delete_location_named', { name })} onClick={() => { void handleDelete(loc); }} />
                        </span>
                      }
                    />
                  );
                })}
              </List>
            </div>
          ) : !showForm && (
            <WebEmptyState
              icon="pin"
              title={t('web.no_saved_locations')}
              description={t('profile.no_saved_locations_desc')}
              action={{ label: t('web.add_location'), onClick: handleAddNew }}
            />
          )}

          {showForm && (
            <div ref={formRef}>
              <Card padded>
                <Fields>
                  <h2 className={styles.formTitle}>{t(editing ? 'web.edit_location' : 'web.new_location')}</h2>
                  <TextField
                    id="saved-location-name"
                    label={t('web.name')}
                    type="text"
                    autoComplete="off"
                    value={formLabel}
                    onChange={(e) => setFormLabel(e.target.value)}
                    placeholder={t('web.location_placeholder')}
                  />
                  {/* Fixed slot: Casa and Trabajo get a permanent row at the top of the search, as in the app. */}
                  <Choices
                    label={t('web:account.location_kind')}
                    options={KINDS.map((kind) => ({ value: kind, label: t(`web.location_kind_${kind}`), icon: KIND_ICONS[kind] }))}
                    value={formKind}
                    onChange={(kind) => {
                      setChosenKind(kind);
                      setFormKind(kind);
                      if (kind !== 'other' && !formLabel.trim()) setFormLabel(t(`web.location_kind_${kind}`));
                    }}
                  />
                  <div className={styles.address}>
                    <AddressAutocomplete
                      label={t('web.address')}
                      placeholder={t('web.address_placeholder')}
                      value={addressEditing ? undefined : shownAddress(formAddress)}
                      mapboxToken={process.env.NEXT_PUBLIC_MAPBOX_TOKEN || ''}
                      enrichAddress={enrichWithCrossStreets}
                      onSelect={(r) => {
                        const name = r.displayName ?? r.place_name;
                        pickFormPlace({ label: name || r.address, address: r.address, latitude: r.latitude, longitude: r.longitude });
                        // The place's own name is offered as the label only when there is none.
                        if (!formLabel.trim() && name) setFormLabel(name.slice(0, 100));
                        setSelectMode(false);
                      }}
                      onEdit={() => { setAddressEditing(true); dropFormPlace(true); }}
                      onClear={() => { setAddressEditing(false); dropFormPlace(); }}
                    />
                    {/* The place that will be saved: the field alone does not say whether its text has a point. */}
                    {!addressEditing && formAddress && usablePosition(formLat, formLng) && (
                      <p ref={pickedRef} tabIndex={-1} className={styles.picked}><Icon name="check" size={18} /><span>{shownAddress(formAddress)}</span></p>
                    )}
                  </div>
                  <Button wide aria-pressed={selectMode} disabled={saving} onClick={toggleSelectMode}>
                    <Icon name="pin" size={18} />
                    {t(selectMode ? 'web.selecting_on_map' : 'web.pick_from_map')}
                  </Button>
                  {/* Details for the driver, saved with the place (00578) */}
                  <TextArea
                    id="saved-location-details"
                    label={t('web.location_details')}
                    value={formDetails}
                    maxLength={200}
                    rows={2}
                    onChange={(e) => setFormDetails(e.target.value)}
                    placeholder={t('web.location_details_placeholder')}
                  />
                  <FormButton
                    id="saved-location-save"
                    onClick={() => { void handleSave(); }}
                    disabled={saveMissing !== null}
                    missing={saveMissing}
                    busy={saving}
                  >
                    {t('save')}
                  </FormButton>
                  <Button wide onClick={closeForm}>{t('cancel')}</Button>
                </Fields>
              </Card>
            </div>
          )}

          {!showForm && locations.length > 0 && (
            <Button wide onClick={handleAddNew}><Icon name="plus" size={18} />{t('web.add_location')}</Button>
          )}
        </div>
      )}
    </AccountPage>
  );
}
