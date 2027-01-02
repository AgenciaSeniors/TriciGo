import { describe, expect, it, vi } from 'vitest';
import { getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { AddressSearchInput } from '@/components/AddressSearchInput';

const point = { latitude: 23.134, longitude: -82.38 };
const block = 'Infanta e/ Reina y Zanja';

async function search(query: string) {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onPath('/rest/v1/rpc/suggest_cross_streets', () =>
    json(['Reina', 'Carlos III', 'Zanja'].map(cross_street => ({ cross_street }))),
  );
  const resolve = vi.fn(() => json([{ address: block, ...point }]));
  backend.onPath('/rest/v1/rpc/find_intersection_point', resolve);
  const onSelect = vi.fn();
  await renderScreen(AddressSearchInput, { onSelect, autoExpand: true, savedLocations: [], recentAddresses: [] });
  await typeInto(getField('Buscar dirección...'), query);
  return { onSelect, resolve };
}

describe('Rider cross-street completions', () => {
  it.each(['Infanta e/', 'Infanta e/ '])('offers a later first crossing for "%s" without selecting a point', async query => {
    const { onSelect, resolve } = await search(query);
    await waitFor(() => getByText('Infanta e/ Reina'));
    expect(screenText()).toContain('Infanta e/ Zanja');
    await press(getByText('Infanta e/ Zanja'));
    await waitFor(() => getByText('Infanta e/ Zanja y Reina'));
    expect(resolve).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('resolves the chosen second crossing and requests pin confirmation', async () => {
    const { onSelect, resolve } = await search('Infanta e/ Reina y ');
    await waitFor(() => getByText('Infanta e/ Reina y Carlos III'));
    expect(screenText()).not.toContain('Infanta e/ Reina y Reina');
    expect(screenText()).toContain(block);
    await press(getByText(block));
    await waitFor(() => expect(onSelect).toHaveBeenCalled());
    expect(resolve).toHaveBeenCalledWith(expect.objectContaining({
      body: expect.objectContaining({ p_main: 'Infanta', p_cross1: 'Reina', p_cross2: 'Zanja' }),
    }));
    expect(onSelect.mock.calls[0]).toEqual([block, point, expect.objectContaining({ confirmPin: true })]);
  });
});
