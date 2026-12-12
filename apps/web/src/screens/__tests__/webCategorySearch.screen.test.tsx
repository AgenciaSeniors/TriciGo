import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { clearPoiCaches } from '@tricigo/utils';
import { AddressAutocomplete } from '@/components/AddressAutocomplete';

let backend: FakeSupabase;
const blood = { place_name: 'Banco de Sangre Provincial', address: 'Calle 19 #707', latitude: 23.132, longitude: -82.39, matchedCategory: 'hospital', source: 'google' };
beforeEach(async () => {
  localStorage.clear();
  clearPoiCaches();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onPath('/rest/v1/rpc/search_streets', () => json([{ name: 'Blanco', address: 'Blanco e/ Virtudes y Animas', latitude: 23.14, longitude: -82.36 }]));
  backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([
    { name: 'Banco Metropolitano', address: 'Obispo 257', latitude: 23.1381, longitude: -82.354, category: 'bank', tricigo_category: 'bank' },
  ]));
  backend.onFunction('search-places-google', () => json({ source: 'live', data: [blood,
    { place_name: 'Banco Metropolitano', address: 'Obispo 257', latitude: 23.138, longitude: -82.354, matchedCategory: 'point_of_interest', source: 'google' },
  ] }));
  await backend.signIn({ id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001' });
});

const render = () => renderScreen(AddressAutocomplete, { onSelect: vi.fn(), placeholder: 'Buscar', mapboxToken: '', predictions: [{ address: 'Banco de Sangre del Cerro', latitude: 23.11, longitude: -82.38 }], savedLocations: [{ label: 'Banco de Sangre guardado', address: 'Cerro', latitude: 23.11, longitude: -82.38 }] });

describe('web category search (TG-105)', () => {
  it('filters each source before dedupe and hides history for banco', async () => {
    await render();
    getField('Buscar').focus();
    await flush();
    await waitFor(() => getByText('Banco de Sangre guardado'));
    await typeInto(getField('Buscar'), 'banco');
    await waitFor(() => getByText('Banco Metropolitano'), 8000);
    expect(screenText()).not.toContain('Banco de Sangre');
    expect(screenText()).not.toContain('Blanco');
    expect(screenText().match(/Banco Metropolitano/g)).toHaveLength(1);
  }, 20000);

  it('keeps name searches and clears old blood banks immediately for banco, including cached searches', async () => {
    await render();
    const field = getField('Buscar');
    await typeInto(field, 'banco');
    await waitFor(() => getByText('Banco Metropolitano'), 8000);
    await typeInto(field, 'banco de sangre');
    await waitFor(() => getByText('Banco de Sangre Provincial'), 8000);
    await typeInto(field, 'banco');
    expect(screenText()).not.toContain('Banco de Sangre');
    await waitFor(() => getByText('Banco Metropolitano'), 8000);
    expect(screenText()).not.toContain('Banco de Sangre');
  }, 20000);

  it('leaves the category list empty when no source knows a bank', async () => {
    backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([]));
    backend.onFunction('search-places-google', () => json({ source: 'live', data: [blood] }));
    await render();
    await typeInto(getField('Buscar'), 'banco');
    await waitFor(() => expect(screenText()).toContain('No se encontraron direcciones'), 8000);
    expect(screenText()).not.toContain('Banco de Sangre');
    expect(screenText()).not.toContain('Blanco');
  }, 20000);
});

it('offers the same eight shortcuts in order and searches the Spanish bank term', async () => {
  await renderScreen(AddressAutocomplete, { onSelect: vi.fn(), placeholder: 'Buscar', mapboxToken: '' });
  expect(screenText()).not.toContain('Buscar cerca');
  expect(document.querySelector('[aria-label="Bancos"]')).toBeNull();
  getField('Buscar').focus();
  await flush();
  const labels = ['Hospitales', 'Farmacias', 'Restaurantes', 'Hoteles', 'Parques', 'Terminales', 'Bancos', 'Cafeterías'];
  const buttons = labels.map((label) => getButton(label));
  expect(buttons.map((b) => b.textContent?.trim())).toEqual(labels.map((label) => expect.stringContaining(label)));
  for (let i = 1; i < buttons.length; i++) expect(buttons[i - 1]!.compareDocumentPosition(buttons[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const bankShortcut = getButton('Bancos');
  expect(bankShortcut.style.minHeight).toBe('44px');
  expect(bankShortcut.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))).toBe(false);
  expect(document.activeElement).toBe(getField('Buscar'));
  await press(bankShortcut);
  await flush();
  expect((getField('Buscar') as HTMLInputElement).value).toBe('banco');
  await waitFor(() => getByText('Banco Metropolitano'), 8000);
  expect(screenText()).not.toContain('Banco de Sangre');
  expect(getByText('Banco Metropolitano').closest('[role="listbox"]')).not.toBeNull();
}, 20000);

it('places shortcuts after predictions, saved locations and recents, and closes on outside click', async () => {
  localStorage.setItem('tricigo_recent_addresses', JSON.stringify([
    { place_name: 'Hotel reciente', address: 'Calle 23 #100', latitude: 23.14, longitude: -82.39 },
  ]));
  await render();
  expect(screenText()).not.toContain('Buscar cerca');
  getField('Buscar').focus();
  await flush();
  const firstShortcut = getButton('Hospitales');
  for (const label of ['Banco de Sangre del Cerro', 'Banco de Sangre guardado', 'Hotel reciente']) {
    expect(getByText(label).compareDocumentPosition(firstShortcut) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  expect(firstShortcut.closest('[role="listbox"]')).toBeNull();
  expect(firstShortcut.closest('[role="group"]')).not.toBeNull();
  document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  await flush();
  expect(screenText()).not.toContain('Buscar cerca');
});
