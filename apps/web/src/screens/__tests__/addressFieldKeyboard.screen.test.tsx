import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { AddressAutocomplete } from '@/components/AddressAutocomplete';
import { getButton, getField, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

// TG-18, 2026-12-23: with the box empty, the arrows did not reach a saved place
// or a recent address, and leaving the field with Tab left its list open over
// the next buttons ("Cancelar", "Marcar en el mapa").
const onSelect = vi.fn();
const HOME = { label: 'Casa', kind: 'home', address: 'Calle 23 #100, La Habana', latitude: 23.14, longitude: -82.38, details: 'Timbre 2' };
const HOTEL = { address: 'Hotel Nacional, La Habana', latitude: 23.143, longitude: -82.381 };

beforeEach(async () => {
  onSelect.mockReset();
  localStorage.setItem('tricigo_recent_addresses', JSON.stringify([
    { address: 'Calle Obispo #55, La Habana', place_name: 'Obispo', latitude: 23.139, longitude: -82.352 },
  ]));
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  await renderScreen(() => <>
    <AddressAutocomplete placeholder="Destino" mapboxToken="" onSelect={onSelect} savedLocations={[HOME]} predictions={[HOTEL]} />
    <button type="button">Cancelar</button>
  </>);
});
afterEach(() => localStorage.removeItem('tricigo_recent_addresses'));

const field = () => getField('Destino') as HTMLInputElement;
const key = (name: string) => act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); });
const focusField = () => act(async () => { field().focus(); });
const activeRow = () => document.getElementById(field().getAttribute('aria-activedescendant') ?? '')?.textContent ?? null;

describe('address field with an empty box', () => {
  it('walks the suggestion, the saved place and the recent address with the arrows', async () => {
    await focusField();
    const walked: (string | null)[] = [];
    for (let i = 0; i < 4; i++) { await key('ArrowDown'); walked.push(activeRow()); }
    expect(walked[0]).toContain('Hotel Nacional');
    expect(walked[1]).toContain('Casa');
    expect(walked[2]).toContain('Obispo');
    expect(walked[3]).toBe(walked[0]);
    expect(document.querySelectorAll('[role="option"][aria-selected="true"]')).toHaveLength(1);
  });

  it('picks the row the arrows point at, with its details for the driver', async () => {
    await focusField();
    await key('ArrowDown'); await key('ArrowDown'); await key('Enter');
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]![0]).toMatchObject({ pickSource: 'saved', latitude: HOME.latitude, details: 'Timbre 2' });
  });

  it('picks nothing on Enter before an arrow', async () => {
    await focusField();
    await key('Enter');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('closes the list when Tab leaves the field, and keeps it while the focus is on a shortcut', async () => {
    await focusField();
    const shortcut = getButton(tr('web.cat_hotels', { ns: 'web' }));
    await act(async () => { shortcut.focus(); });
    expect(screenText()).toContain(tr('web.search_categories', { ns: 'web' }));
    await act(async () => { getButton('Cancelar').focus(); });
    expect(screenText()).not.toContain(tr('web.search_categories', { ns: 'web' }));
  });

  it('still picks a row with a tap', async () => {
    await focusField();
    const row = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes('Obispo'));
    await press(row!);
    expect(onSelect.mock.calls[0]![0]).toMatchObject({ pickSource: 'recent' });
  });
});
