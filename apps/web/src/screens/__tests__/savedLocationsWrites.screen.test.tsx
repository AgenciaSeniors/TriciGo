// ============================================================
// TG-135 B1 round 3: saved places keep their identity across a save, and a
// save is never sent twice.
//
// - A delete confirmed after a save of the same place answered removed
//   nothing: the save replaced the object and the delete looked for the old one.
// - Two clicks on Guardar while a new place was saving stored it twice.
// - A failed save gives Guardar back, and the retry saves.
// ============================================================

import type { ReactNode } from 'react';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { clearPoiCaches } from '@tricigo/utils';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import SavedLocationsPage from '@/app/profile/saved-locations/page';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001' };
const A = { place_name: 'Capitolio Nacional', address: 'La Habana Vieja, La Habana', latitude: 23.1352, longitude: -82.3597 };
const GYM = { label: 'Gym', address: 'Calle L #200, Vedado', latitude: 23.141, longitude: -82.381, kind: 'other' };
const OFFICE = { label: 'Office', address: 'Calle 23 #500, Vedado', latitude: 23.142, longitude: -82.382, kind: 'other' };

let backend: FakeSupabase;
let stored: unknown[] = [];
/** The first PATCH waits for this; null answers it right away. */
let gate: Promise<void> | null = null;
let releaseFirst: () => void = () => {};
/** How many of the first PATCHes fail with a 500. */
let failFirst = 0;

beforeEach(async () => {
  clearPoiCaches();
  localStorage.clear();
  stored = [];
  gate = null;
  failFirst = 0;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onPath('/rest/v1/customer_profiles', async (req) => {
    if (req.method === 'PATCH') {
      if (gate) { const g = gate; gate = null; await g; }
      if (failFirst > 0) { failFirst -= 1; return json({ message: 'boom' }, { status: 500 }); }
      stored = (req.body as { saved_locations: unknown[] }).saved_locations;
    }
    return restRowsResponse(req, [{ id: 'cp1', user_id: RIDER.id, saved_locations: stored }]);
  });
  backend.onFunction('search-places-google', () => json({ source: 'live', data: [{ ...A, matchedCategory: 'tourism', source: 'google' }] }));
  await backend.signIn(RIDER);
});

function holdFirstPatch() {
  gate = new Promise<void>((resolve) => { releaseFirst = resolve; });
}

const patches = () => backend.requests.filter((r) => r.method === 'PATCH' && r.path.startsWith('/rest/v1/customer_profiles'));
const patchedNames = () => patches().map((r) => (r.body as { saved_locations: { label: string }[] }).saved_locations.map((l) => l.label));
const names = () => (stored as { label: string }[]).map((l) => l.label);
const labelField = () => getField(tr('web.location_placeholder', { ns: 'common' })) as HTMLInputElement;
const addressField = () => getField(tr('web.address', { ns: 'common' })) as HTMLInputElement;
const statusText = () => document.querySelector('[role="status"]')?.textContent;
const alertText = () => document.querySelector('[role="alert"]')?.textContent;

async function answerYes() {
  const dialog = await waitFor(() => {
    const el = document.querySelector<HTMLElement>('[role="alertdialog"]');
    if (!el) throw new Error('no dialog');
    return el;
  });
  const buttons = dialog.querySelectorAll<HTMLElement>('button');
  expect(buttons).toHaveLength(2);
  await press(buttons[1]!);
}

async function fillNewMuseo() {
  await press(await waitFor(() => getButton(tr('web.add_location', { ns: 'common' })), 8000));
  await typeInto(labelField(), 'Museo');
  await typeInto(addressField(), 'Capitolio');
  await press(await waitFor(() => getByText('Capitolio Nacional'), 8000));
}

describe('saved places: identity and one save at a time (TG-135 B1 r3)', { timeout: 30_000 }, () => {
  it('a delete of Gym confirmed after its save answered removes it', async () => {
    stored = [GYM, OFFICE];
    holdFirstPatch();
    await renderScreen(SavedLocationsPage);
    await waitFor(() => expect(screenText()).toContain('Office'), 8000);
    await press(getButton(tr('web.edit_location_named', { ns: 'common', name: 'Gym' })));
    await press(getButton(tr('save', { ns: 'common' })));
    await waitFor(() => expect(patches()).toHaveLength(1), 8000);
    // The delete is asked while the save is still in flight.
    await press(getButton(tr('web.delete_location_named', { ns: 'common', name: 'Gym' })));
    await act(async () => { releaseFirst(); });
    await waitFor(() => expect(statusText()).toBe(tr('web.location_saved', { ns: 'common' })), 8000);
    await answerYes();
    await waitFor(() => expect(patches()).toHaveLength(2), 8000);
    await waitFor(() => expect(statusText()).toBe(tr('web.location_deleted', { ns: 'common' })), 8000);
    expect(patchedNames()).toEqual([['Gym', 'Office'], ['Office']]);
    expect(names()).toEqual(['Office']);
    expect(screenText()).not.toContain('Gym');
  });

  it('two clicks on Guardar while a new place is saving store it once', async () => {
    holdFirstPatch();
    await renderScreen(SavedLocationsPage);
    await fillNewMuseo();
    const save = getButton(tr('save', { ns: 'common' }));
    await act(async () => { save.click(); save.click(); });
    await waitFor(() => expect(patches()).toHaveLength(1), 8000);
    // A third click while the PATCH is pending does nothing either.
    await act(async () => { getButton(tr('save', { ns: 'common' })).click(); });
    await act(async () => { releaseFirst(); });
    await waitFor(() => expect(statusText()).toBe(tr('web.location_saved', { ns: 'common' })), 8000);
    await new Promise((r) => setTimeout(r, 300));
    expect(patchedNames()).toEqual([['Museo']]);
    expect(names()).toEqual(['Museo']);
  });

  it('a failed save gives Guardar back, and the retry saves', async () => {
    failFirst = 1;
    await renderScreen(SavedLocationsPage);
    await fillNewMuseo();
    await press(getButton(tr('save', { ns: 'common' })));
    await waitFor(() => expect(alertText()).toBe(tr('web.save_location_error', { ns: 'common' })), 8000);
    const save = getButton(tr('save', { ns: 'common' }));
    expect(save.hasAttribute('disabled') || save.getAttribute('aria-disabled') === 'true').toBe(false);
    await press(save);
    await waitFor(() => expect(statusText()).toBe(tr('web.location_saved', { ns: 'common' })), 8000);
    expect(patches()).toHaveLength(2);
    expect(names()).toEqual(['Museo']);
  });
});
