'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { getSupabaseClient, customerService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { enrichWithCrossStreets, reverseGeocode, heldFixedSlot, kindAfterEdit, savedPlaceLabel, usablePosition } from '@tricigo/utils';
import type { LocationPreset } from '@tricigo/utils';
import { completeLine, presetLabel, saysItsBlock } from '@/lib/pickedLocation';
import { AddressAutocomplete } from '@/components/AddressAutocomplete';
import { useShownAddress } from '@/lib/useShownAddress';
import { useConfirmDialog } from '@/components/ConfirmDialog';
import { FormButton, FormMessage } from '@/components/FormField';

function MapLoading() {
  const { t } = useTranslation();
  return (
    <div style={{ width: '100%', height: 280, borderRadius: '1rem', background: 'var(--bg-page)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <p style={{ color: 'var(--text-tertiary)', fontSize: '0.85rem' }}>{t('web.loading_map')}</p>
    </div>
  );
}

const SavedLocationsMap = dynamic(() => import('./SavedLocationsMap'), {
  ssr: false,
  loading: () => <MapLoading />,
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

export default function SavedLocationsPage() {
  const { t } = useTranslation();
  const { shownAddress } = useShownAddress();
  const placeNames = {
    home: t('common:profile.location_kind_home', { defaultValue: 'Casa' }),
    work: t('common:profile.location_kind_work', { defaultValue: 'Trabajo' }),
  };
  const [userId, setUserId] = useState<string | null>(null);
  const [user, setUser] = useState<any>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [locations, setLocations] = useState<SavedLocation[]>([]);
  const [loading, setLoading] = useState(true);
  // TG-135 B1: the list as last saved, and the writes in a row. A delete or a
  // save waits for the one before it and is computed on the list it left, the
  // place found by identity (never an index or a list read before an await).
  // Before, the second of two quick deletes wrote back the place the first removed.
  const locationsRef = useRef<SavedLocation[]>([]);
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

  /** A new place for the form: saved as its name and address, completed by its street line. */
  function pickFormPlace(place: LocationPreset) {
    const gen = ++formGenRef.current;
    const base = presetLabel(place);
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
  const [scrollTo, setScrollTo] = useState<'list' | 'form' | null>(null);

  // After saving, the view went to the list: it stayed at the bottom of the page,
  // where the form had been. Opening the form scrolls to it the same way.
  useEffect(() => {
    if (!scrollTo) return;
    const target = scrollTo === 'list' ? messageRef.current ?? listRef.current : formRef.current;
    target?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    setScrollTo(null);
  }, [scrollTo]);

  useEffect(() => {
    getSupabaseClient().auth.getSession().then(({ data: { session } }) => {
      setUserId(session?.user?.id ?? null);
      setUser(session?.user ?? null);
      setAuthLoading(false);
    });
  }, []);

  const loadLocations = useCallback(async () => {
    if (!userId) return;
    try {
      const profile = await customerService.ensureProfile(userId);
      setProfileId(profile.id);
      locationsRef.current = profile.saved_locations ?? [];
      setLocations(locationsRef.current);
    } catch (err) {
      console.error('Error loading saved locations:', err);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (userId) loadLocations();
  }, [userId, loadLocations]);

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
      locationsRef.current = next;
      setLocations(next);
      return next;
    });
    writesRef.current = run;
    return run;
  }

  // TG-135 R1: one condition for the button, its hint and handleSave. An
  // edited address keeps its text but loses its point (dropFormPlace(true)):
  // Save stayed enabled, said nothing and sent nothing.
  const saveMissing = !formLabel.trim()
    ? t('web.location_missing_name', { defaultValue: 'Escribe un nombre para guardar.' })
    : !formAddress.trim()
      ? t('web.location_missing_address', { defaultValue: 'Elige una dirección para guardar.' })
      : addressEditing || !usablePosition(formLat, formLng)
        ? t('web.location_pick_address_again', { defaultValue: 'Elige la dirección en los resultados para guardar.' })
        : null;

  async function handleSave() {
    // A place without a point (an edited text not picked again) is never saved.
    if (!profileId || saveMissing || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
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
        setMessage({ tone: 'error', text: t('web.location_edit_gone', { defaultValue: 'Esta ubicación ya se eliminó. No se guardaron los cambios.' }) });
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
      setMessage({ tone: 'success', text: t('web.location_saved', { defaultValue: 'Ubicación guardada.' }) });
      setScrollTo('list');
    } catch (err) {
      console.error('Error saving location:', err);
      setMessage({ tone: 'error', text: t('web.save_location_error', { defaultValue: 'Error al guardar ubicación. Intenta de nuevo.' }) });
    }
  }

  async function handleDelete(loc: SavedLocation) {
    const pid = profileId;
    if (!pid) return;
    const key = keyOf(loc);
    const ok = await confirm({
      title: t('web.delete_location_confirm', { defaultValue: '¿Eliminar ubicación?' }),
      message: savedPlaceLabel(loc, placeNames),
      confirmLabel: t('delete', { defaultValue: 'Eliminar' }),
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
      setMessage({ tone: 'success', text: t('web.location_deleted', { defaultValue: 'Ubicación eliminada.' }) });
    } catch (err) {
      console.error('Error deleting location:', err);
      setMessage({ tone: 'error', text: t('web.delete_location_error', { defaultValue: 'Error al eliminar ubicación.' }) });
    }
  }

  function handleEdit(loc: SavedLocation) {
    ++formGenRef.current;
    formLineRef.current = Promise.resolve(null);
    setAddressEditing(false);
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
   * its address reach the form together.
   */
  const mapClickGenRef = useRef(-1);
  function handleMapClick(lat: number, lng: number) {
    const gen = ++formGenRef.current;
    mapClickGenRef.current = gen;
    formLineRef.current = Promise.resolve(null);
    const fallback = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    void reverseGeocode(lat, lng)
      .catch(() => null)
      .then((found) => {
        if (gen !== formGenRef.current) return;
        setAddressEditing(false);
        setFormLat(lat);
        setFormLng(lng);
        setFormAddress(found || fallback);
      });
  }

  /** Leaving the map mode ends the lookup of a click still in flight (B11). */
  function toggleSelectMode() {
    // Only a click still waiting for its address: a search pick keeps its line.
    if (selectMode && mapClickGenRef.current === formGenRef.current) ++formGenRef.current;
    setSelectMode(!selectMode);
  }

  function handleLocationClick(loc: SavedLocation) {
    setSelected(selected === loc ? null : loc);
  }

  if (authLoading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '60vh' }}>
        <p style={{ color: 'var(--text-tertiary)' }}>{t('loading', { defaultValue: 'Cargando...' })}</p>
      </div>
    );
  }

  if (!userId) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', gap: '1rem' }}>
        <p style={{ color: 'var(--text-secondary)' }}>{t('web.login_required_locations', { defaultValue: 'Inicia sesión para ver tus ubicaciones' })}</p>
        <Link href="/login" style={{ color: 'var(--primary-text)', fontWeight: 600, textDecoration: 'none' }}>
          {t('web.login', { defaultValue: 'Iniciar sesión' })}
        </Link>
      </div>
    );
  }

  const EditIcon = () => (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--text-tertiary)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
  );

  const DeleteIcon = () => (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--text-tertiary)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" />
    </svg>
  );

  const getIcon = (loc: SavedLocation) => {
    const lower = loc.label.toLowerCase();
    const kind = loc.kind ?? (lower === 'casa' || lower === 'home' ? 'home' : lower === 'trabajo' || lower === 'work' ? 'work' : 'other');
    if (kind === 'home') {
      return (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z" />
          <polyline points="9 22 9 12 15 12 15 22" />
        </svg>
      );
    }
    if (kind === 'work') {
      return (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2" y="7" width="20" height="14" rx="2" ry="2" />
          <path d="M16 21V5a2 2 0 00-2-2h-4a2 2 0 00-2 2v16" />
        </svg>
      );
    }
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#f6ad55" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
      </svg>
    );
  };

  return (
    <main style={{ maxWidth: 480, margin: '0 auto', padding: '2rem 1rem', background: 'var(--bg-card)', minHeight: '100vh' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: '1.5rem' }}>
        <Link href="/profile" aria-label={t('back', { defaultValue: 'Volver' })} style={{ color: 'var(--text-primary)', textDecoration: 'none', marginRight: '1rem' }}>
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </Link>
        <h1 style={{ fontSize: '1.25rem', fontWeight: 700, margin: 0 }}>{t('web.saved_locations', { defaultValue: 'Ubicaciones guardadas' })}</h1>
      </div>
      {dialog}

      {/* Map */}
      {!loading && (
        <div style={{ marginBottom: '1.5rem' }}>
          <SavedLocationsMap
            locations={locations}
            selectedIndex={selected ? locations.indexOf(selected) : null}
            selectMode={selectMode}
            onMapClick={selectMode ? handleMapClick : undefined}
          />
          {selectMode && (
            <p style={{ fontSize: '0.8rem', color: 'var(--primary-text)', fontWeight: 500, textAlign: 'center', margin: '0.5rem 0 0' }}>
              {t('web.tap_map_to_select', { defaultValue: 'Toca el mapa para seleccionar la ubicación' })}
            </p>
          )}
        </div>
      )}

      {message && <div ref={messageRef} style={{ marginBottom: '1rem', scrollMarginTop: '1rem' }}><FormMessage tone={message.tone}>{message.text}</FormMessage></div>}
      {loading ? (
        <p style={{ color: 'var(--text-tertiary)', textAlign: 'center', padding: '2rem 0' }}>{t('web.loading_locations', { defaultValue: 'Cargando ubicaciones...' })}</p>
      ) : locations.length === 0 && !showForm ? (
        <div style={{
          background: 'var(--bg-card)',
          borderRadius: '1rem',
          border: '1px solid var(--border-light)',
          padding: '2rem 1.25rem',
          textAlign: 'center',
          marginBottom: '1.5rem',
        }}>
          <p style={{ fontSize: '0.9rem', color: 'var(--text-tertiary)', margin: '0 0 0.5rem' }}>
            {t('web.no_saved_locations', { defaultValue: 'No tienes ubicaciones guardadas aún.' })}
          </p>
        </div>
      ) : (
        <div ref={listRef} style={{
          background: 'var(--bg-card)',
          borderRadius: '1rem',
          border: '1px solid var(--border-light)',
          overflow: 'hidden',
          marginBottom: '1.5rem',
          scrollMarginTop: '1rem',
        }}>
          {locations.map((loc, index) => (
            <div
              key={index}
              onClick={() => handleLocationClick(loc)}
              style={{
                display: 'flex',
                alignItems: 'center',
                padding: '1rem 1.25rem',
                borderBottom: index < locations.length - 1 ? '1px solid var(--border-light)' : 'none',
                cursor: 'pointer',
                background: selected === loc ? 'rgba(255,77,0,0.05)' : 'transparent',
                transition: 'background 0.15s ease',
              }}
            >
              <div style={{
                width: 44,
                height: 44,
                borderRadius: '50%',
                background: selected === loc ? 'rgba(255,77,0,0.1)' : 'var(--bg-page)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginRight: '1rem',
                color: 'var(--primary-text)',
                flexShrink: 0,
                transition: 'background 0.15s ease',
              }}>
                {getIcon(loc)}
              </div>
              <div style={{ flex: 1 }}>
                <p style={{ margin: 0, fontSize: '0.95rem', fontWeight: 600, color: 'var(--text-primary)' }}>{savedPlaceLabel(loc, placeNames)}</p>
                <p style={{ margin: '0.2rem 0 0', fontSize: '0.8rem', color: 'var(--text-tertiary)' }}>
                  {shownAddress(loc.address) || t('web.no_address', { defaultValue: 'Sin dirección' })}
                </p>
                {/* B12: the owner sees the details the driver gets. */}
                {loc.details?.trim() && (
                  <p style={{ margin: '0.2rem 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                    {t('web.location_details', { defaultValue: 'Detalles para el conductor' })}: {loc.details.trim()}
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-label={t('web.edit_location_named', { defaultValue: 'Editar {{name}}', name: savedPlaceLabel(loc, placeNames) })}
                onClick={(e) => { e.stopPropagation(); handleEdit(loc); }}
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '0.5rem', minWidth: 44, minHeight: 44 }}
              >
                <EditIcon />
              </button>
              <button
                type="button"
                aria-label={t('web.delete_location_named', { defaultValue: 'Eliminar {{name}}', name: savedPlaceLabel(loc, placeNames) })}
                onClick={(e) => { e.stopPropagation(); void handleDelete(loc); }}
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '0.5rem', minWidth: 44, minHeight: 44 }}
              >
                <DeleteIcon />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Add / Edit Form */}
      {showForm && (
        <div ref={formRef} style={{
          background: 'var(--bg-card)',
          borderRadius: '1rem',
          border: '1px solid var(--border-light)',
          padding: '1.5rem',
          marginBottom: '1.5rem',
          scrollMarginTop: '1rem',
        }}>
          <h3 style={{ fontSize: '1rem', fontWeight: 700, margin: '0 0 1rem' }}>
            {editing ? t('web.edit_location', { defaultValue: 'Editar ubicación' }) : t('web.new_location', { defaultValue: 'Nueva ubicación' })}
          </h3>

          <div style={{ marginBottom: '1rem' }}>
            <label htmlFor="saved-location-name" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 500, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>{t('web.name', { defaultValue: 'Nombre' })}</label>
            <input
              id="saved-location-name"
              type="text" value={formLabel} onChange={(e) => setFormLabel(e.target.value)}
              placeholder={t('web.location_placeholder', { defaultValue: 'Casa, Trabajo, Gym...' })}
              style={{
                width: '100%', padding: '0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border)',
                fontSize: '0.95rem', background: 'var(--bg-page)', color: 'var(--text-primary)', boxSizing: 'border-box',
              }}
            />
          </div>

          {/* Fixed slot — Casa / Trabajo get a permanent row at the top of the search (parity with mobile) */}
          <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem' }}>
            {(['home', 'work', 'other'] as const).map((k) => {
              const active = formKind === k;
              const label = k === 'home'
                ? t('web.location_kind_home', { defaultValue: 'Casa' })
                : k === 'work'
                  ? t('web.location_kind_work', { defaultValue: 'Trabajo' })
                  : t('web.location_kind_other', { defaultValue: 'Otro' });
              return (
                <button
                  key={k}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setChosenKind(k);
                    setFormKind(k);
                    if (k !== 'other' && !formLabel.trim()) setFormLabel(label);
                  }}
                  style={{
                    flex: 1, padding: '0.5rem', borderRadius: '0.5rem', cursor: 'pointer', fontSize: '0.85rem', fontWeight: 600,
                    border: `1px solid ${active ? 'var(--primary)' : 'var(--border)'}`,
                    background: active ? 'rgba(255,77,0,0.08)' : 'var(--bg-page)',
                    color: active ? 'var(--primary-text)' : 'var(--text-secondary)',
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <AddressAutocomplete
              label={t('web.address', { defaultValue: 'Dirección' })}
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
          </div>

          {/* Details for the driver, saved with the place (00578) */}
          <div style={{ marginBottom: '1rem' }}>
            <label htmlFor="saved-location-details" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 500, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
              {t('web.location_details', { defaultValue: 'Detalles para el conductor' })}
            </label>
            <textarea
              id="saved-location-details"
              value={formDetails}
              maxLength={200}
              rows={2}
              onChange={(e) => setFormDetails(e.target.value)}
              placeholder={t('web.location_details_placeholder', { defaultValue: 'Ej: #302 apto 4, edificio azul, tocar el timbre' })}
              style={{
                width: '100%', padding: '0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border)', resize: 'vertical',
                fontSize: '0.95rem', background: 'var(--bg-page)', color: 'var(--text-primary)', boxSizing: 'border-box', fontFamily: 'inherit',
              }}
            />
          </div>

          {/* Pick from map button */}
          <button
            onClick={toggleSelectMode}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              width: '100%',
              padding: '0.65rem',
              background: selectMode ? 'rgba(255,77,0,0.08)' : 'transparent',
              color: 'var(--primary-text)',
              border: `1px solid ${selectMode ? 'var(--primary)' : 'var(--border)'}`,
              borderRadius: '0.5rem',
              fontSize: '0.85rem',
              fontWeight: 600,
              cursor: 'pointer',
              marginBottom: '1rem',
              transition: 'all 0.15s ease',
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z" />
              <circle cx="12" cy="10" r="3" />
            </svg>
            {selectMode
              ? t('web.selecting_on_map', { defaultValue: 'Seleccionando en el mapa...' })
              : t('web.pick_from_map', { defaultValue: 'Elegir en el mapa' })}
          </button>

          {/* Show selected coords if from map */}
          {formLat !== 0 && formLng !== 0 && formAddress && (
            <div style={{
              padding: '0.65rem 0.75rem',
              background: 'rgba(56,161,105,0.08)',
              borderRadius: '0.5rem',
              marginBottom: '1rem',
              fontSize: '0.8rem',
              color: 'var(--text-secondary)',
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
            }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#38a169" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="20 6 9 17 4 12" />
              </svg>
              {shownAddress(formAddress)}
            </div>
          )}

          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-start' }}>
            <button
              type="button"
              onClick={closeForm}
              style={{
                flex: 1, minHeight: 44, padding: '0.75rem', background: 'transparent', color: 'var(--text-secondary)',
                border: '1px solid var(--border)', borderRadius: '0.5rem', fontSize: '0.9rem', fontWeight: 600, cursor: 'pointer',
              }}
            >
              {t('cancel', { defaultValue: 'Cancelar' })}
            </button>
            <div style={{ flex: 1 }}>
              <FormButton
                id="saved-location-save"
                onClick={() => { void handleSave(); }}
                disabled={saveMissing !== null || saving}
                missing={saveMissing}
                busy={saving}
                style={{ borderRadius: '0.5rem', fontSize: '0.9rem', padding: '0.75rem' }}
              >
                {t('save', { defaultValue: 'Guardar' })}
              </FormButton>
            </div>
          </div>
        </div>
      )}

      {/* Add Location Button */}
      {!showForm && (
        <button
          onClick={handleAddNew}
          style={{
            display: 'block', width: '100%', padding: '0.875rem',
            background: 'transparent', color: 'var(--primary-text)', border: '1px solid var(--primary)',
            borderRadius: '0.75rem', fontSize: '0.95rem', fontWeight: 600, cursor: 'pointer',
          }}
        >
          {t('web.add_location', { defaultValue: '+ Agregar ubicación' })}
        </button>
      )}
    </main>
  );
}
