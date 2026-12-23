// ============================================================
// TG-126 review round 1 (B11, B12): a saved place keeps the public place the
// rider chose (its name and its street) in `address`, the nickname apart, and
// the owner sees the details for the driver.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { clearPoiCaches, resolveFixedPlaces } from '@tricigo/utils';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import SavedLocationsPage from '@/app/profile/saved-locations/page';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001' };
const A = { place_name: 'Capitolio Nacional', address: 'La Habana Vieja, La Habana', latitude: 23.1352, longitude: -82.3597 };
const A_FULL = 'Capitolio Nacional, Prado e/ Dragones y San José, La Habana Vieja, La Habana';
let backend: FakeSupabase;
let saved: unknown[] = [];

beforeEach(async () => {
  clearPoiCaches();
  localStorage.clear();
  saved = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', (req) => {
    const body = req.body as { p_lat: number };
    return json(body.p_lat.toFixed(4) === A.latitude.toFixed(4)
      ? [{ main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'La Habana Vieja' }]
      : []);
  });
  backend.onPath('/rest/v1/customer_profiles', (req) => {
    if (req.method === 'PATCH') {
      saved = (req.body as { saved_locations: unknown[] }).saved_locations;
      return restRowsResponse(req, [{ id: 'cp1', user_id: RIDER.id, saved_locations: saved }]);
    }
    return restRowsResponse(req, [{ id: 'cp1', user_id: RIDER.id, saved_locations: saved }]);
  });
  backend.onFunction('search-places-google', () => json({ source: 'live', data: [{ ...A, matchedCategory: 'tourism', source: 'google' }] }));
  await backend.signIn(RIDER);
});

const patches = () => backend.requests.filter((r) => r.method === 'PATCH' && r.path.startsWith('/rest/v1/customer_profiles'));
const labelField = () => getField(tr('web.location_placeholder', { ns: 'common' })) as HTMLInputElement;
const addressField = () => getField(tr('web.address', { ns: 'common' })) as HTMLInputElement;
const detailsField = () => document.getElementById('saved-location-details') as HTMLTextAreaElement;

async function typeDetails(text: string) {
  const { act } = await import('react');
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    setter.call(detailsField(), text);
    detailsField().dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('saved places (TG-126 review round 1)', { timeout: 30_000 }, () => {
  it.each([
    ['Casa', undefined, 'home'],
    ['Trabajo', undefined, 'work'],
    ['Home', undefined, 'home'],
    ['Work', undefined, 'work'],
    ['Casa de prueba', 'home', 'home'],
    ['Local', 'work', 'work'],
    ['Casa', 'other', 'others'],
  ] as const)('keeps the shortcut on a details-only edit of %s (%s)', async (label, kind, slot) => {
    const place = { label, address: A_FULL, latitude: A.latitude, longitude: A.longitude, ...(kind ? { kind } : {}) };
    saved = [place];
    await renderScreen(SavedLocationsPage);
    await waitFor(() => expect(screenText()).toContain(A_FULL), 8000);
    const edit = [...document.querySelectorAll('button')].find(b => b.querySelector('svg') && b.parentElement?.textContent?.includes(A_FULL));
    await press(edit as HTMLElement);
    await flush();
    await typeDetails('Puerta azul');
    await press(getButton(tr('save', { ns: 'common' })));
    await waitFor(() => expect(patches()).toHaveLength(1), 8000);
    expect(saved).toEqual([expect.objectContaining({ ...place, details: 'Puerta azul' })]);
    const slots = resolveFixedPlaces(saved as (typeof place)[]);
    expect(slots[slot]).toEqual(slot === 'others' ? saved : saved[0]);
  });

  it('B11: saving Capitolio as Museo keeps the public place, its street and its point, the nickname apart', async () => {
    await renderScreen(SavedLocationsPage);
    await press(await waitFor(() => getButton(tr('web.add_location', { ns: 'common' })), 8000));
    await typeInto(labelField(), 'Museo');
    await typeInto(addressField(), 'Capitolio');
    await press(await waitFor(() => getByText('Capitolio Nacional'), 8000));
    await typeDetails('Puerta azul');
    // Saved right away: the save waits for the street (at most 3 s).
    await press(getButton(tr('save', { ns: 'common' })));
    await waitFor(() => expect(patches()).toHaveLength(1), 8000);
    expect(saved).toEqual([expect.objectContaining({ label: 'Museo', address: A_FULL, latitude: A.latitude, longitude: A.longitude, details: 'Puerta azul' })]);

    // B12: the owner sees the details under their label.
    await waitFor(() => expect(screenText()).toContain('Puerta azul'), 8000);
    expect(screenText()).toContain(tr('web.location_details', { ns: 'common' }));
  });

  it('B11: reload and edit without touching the place keeps it as saved', async () => {
    saved = [{ label: 'Museo', address: A_FULL, latitude: A.latitude, longitude: A.longitude, kind: 'other', details: 'Puerta azul' }];
    await renderScreen(SavedLocationsPage);
    await waitFor(() => expect(screenText()).toContain('Museo'), 8000);
    const edit = [...document.querySelectorAll('button')].find((b) => b.querySelector('svg') && b.parentElement?.textContent?.includes('Museo'));
    await press(edit as HTMLElement);
    await flush();
    expect(addressField().value).toContain('Capitolio Nacional');
    await press(getButton(tr('save', { ns: 'common' })));
    await waitFor(() => expect(patches()).toHaveLength(1), 8000);
    expect(saved).toEqual([expect.objectContaining({ label: 'Museo', address: A_FULL, latitude: A.latitude, longitude: A.longitude, details: 'Puerta azul' })]);
  });

  it('an edited address without a new pick is not saved', async () => {
    await renderScreen(SavedLocationsPage);
    await press(await waitFor(() => getButton(tr('web.add_location', { ns: 'common' })), 8000));
    await typeInto(labelField(), 'Museo');
    await typeInto(addressField(), 'Capitolio');
    await press(await waitFor(() => getByText('Capitolio Nacional'), 8000));
    await typeInto(addressField(), 'Teatro');
    await press(getButton(tr('save', { ns: 'common' })));
    await new Promise((r) => setTimeout(r, 300));
    expect(patches()).toHaveLength(0);
  });

  it('R1: editing the address of a saved place disables Save until a result is picked again', async () => {
    saved = [{ label: 'Museo', address: A_FULL, latitude: A.latitude, longitude: A.longitude, kind: 'other' }];
    await renderScreen(SavedLocationsPage);
    await press(await waitFor(() => getButton(tr('web.edit_location_named', { ns: 'common', name: 'Museo' })), 8000));
    expect((getButton(tr('save', { ns: 'common' })) as HTMLButtonElement).disabled).toBe(false);
    await typeInto(addressField(), 'Capitolio');
    const save = getButton(tr('save', { ns: 'common' })) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    const hint = (save.getAttribute('aria-describedby') ?? '').split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    expect(hint).toBe(tr('web.location_pick_address_again', { ns: 'common' }));
    await press(save);
    await new Promise((r) => setTimeout(r, 300));
    expect(patches()).toHaveLength(0);

    await press(await waitFor(() => getByText('Capitolio Nacional'), 8000));
    await waitFor(() => expect((getButton(tr('save', { ns: 'common' })) as HTMLButtonElement).disabled).toBe(false), 8000);
    await press(getButton(tr('save', { ns: 'common' })));
    await waitFor(() => expect(patches()).toHaveLength(1), 8000);
    expect(saved).toEqual([expect.objectContaining({ label: 'Museo', latitude: A.latitude, longitude: A.longitude })]);
  });
});

describe('legacy shortcut choices (TG-242)', () => {
  const place = { label: 'Casa', address: A_FULL, latitude: A.latitude, longitude: A.longitude };
  const edit = async () => {
    await renderScreen(SavedLocationsPage);
    await waitFor(() => expect(screenText()).toContain(A_FULL));
    const button = [...document.querySelectorAll('button')].find(b => b.querySelector('svg') && b.parentElement?.textContent?.includes(A_FULL));
    await press(button as HTMLElement);
    await flush();
  };

  it.each(['Casa', 'Oficina'])('does not promote a duplicate renamed to %s', async label => {
    const home = { ...place, address: 'Primera', kind: 'home' };
    saved = [home, place];
    await edit();
    if (label !== place.label) await typeInto(labelField(), label);
    await typeDetails('Entrada');
    await press(getButton(tr('save', { ns: 'common' })));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(saved[0]).toEqual(home);
    expect(saved[1]).toEqual({ ...place, label, details: 'Entrada', ...(label === 'Casa' ? {} : { kind: 'other' }) });
  });

  it('an explicit Other choice survives a failed save and retry', async () => {
    saved = [place];
    await edit();
    expect(getButton('Casa').getAttribute('aria-pressed')).toBe('true');
    await press(getButton('Otro'));
    backend.onPath('/rest/v1/customer_profiles', () => json({ message: 'offline' }, { status: 503 }));
    await press(getButton(tr('save', { ns: 'common' })));
    await flush();
    expect(getButton('Otro').getAttribute('aria-pressed')).toBe('true');
    backend.onPath('/rest/v1/customer_profiles', req => restRowsResponse(req, [{ id: 'cp1', user_id: RIDER.id }]));
    await press(getButton(tr('save', { ns: 'common' })));
    await waitFor(() => expect(patches()).toHaveLength(2));
    expect(patches()[1]?.body).toMatchObject({ saved_locations: [{ ...place, kind: 'other' }] });
  });
});
