// ============================================================
// The package on the driver's offer card (TG-9 point 10).
//
// OfferPackageSummary asks get_offer_package (00721) for the package of a
// delivery the driver was offered and shows what it is, how heavy, how big and
// the sender's description. When the server has nothing to say (function
// missing, offer gone) the card shows nothing extra.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { screenText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { OfferPackageSummary } from '@/components/offer/OfferPackageSummary';

const RIDE = 'e1000000-0000-0000-0000-000000000001';
let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
});

function rpcCalls() {
  return backend.requests.filter((r) => r.path === '/rest/v1/rpc/get_offer_package');
}

describe('the package on the offer card', () => {
  it('shows what it is, how heavy, how big and the description', async () => {
    backend.onPath('/rest/v1/rpc/get_offer_package', () => json([{
      package_description: 'Caja de libros',
      package_category: 'paquete_pequeno',
      estimated_weight_kg: 3.5,
      package_length_cm: 40,
      package_width_cm: 30,
      package_height_cm: 20,
      client_accompanies: true,
    }]));

    await renderScreen(OfferPackageSummary, { rideId: RIDE });

    const facts = [
      tr('delivery.cat_paquete_pequeno', { ns: 'driver' }),
      tr('delivery.weight_kg', { ns: 'driver', weight: '3,5' }),
      tr('delivery.measures_cm', { ns: 'driver', length: 40, width: 30, height: 20 }),
    ].join(' · ');
    await waitFor(() => expect(screenText()).toContain(facts));
    expect(screenText()).toContain('Caja de libros');
    expect(screenText()).toContain(tr('delivery.client_accompanies', { ns: 'driver' }));
    expect(rpcCalls()).toHaveLength(1);
    expect(rpcCalls()[0]!.body).toEqual({ p_ride_id: RIDE });
  });

  it('shows only the description when that is all the sender gave', async () => {
    backend.onPath('/rest/v1/rpc/get_offer_package', () => json([{
      package_description: 'Pastel', package_category: null, estimated_weight_kg: null,
      package_length_cm: null, package_width_cm: null, package_height_cm: null, client_accompanies: false,
    }]));

    await renderScreen(OfferPackageSummary, { rideId: RIDE });

    await waitFor(() => expect(screenText()).toBe('Pastel'));
  });

  it('shows nothing when the server has no package for this driver', async () => {
    backend.onPath('/rest/v1/rpc/get_offer_package', () => json([]));

    await renderScreen(OfferPackageSummary, { rideId: RIDE });

    await waitFor(() => expect(rpcCalls()).toHaveLength(1));
    expect(screenText()).toBe('');
  });

  it('shows nothing, without breaking, while the function is missing', async () => {
    backend.onPath('/rest/v1/rpc/get_offer_package', () =>
      json({ code: 'PGRST202', message: 'Could not find the function public.get_offer_package' }, { status: 404 }));

    await renderScreen(OfferPackageSummary, { rideId: RIDE });

    await waitFor(() => expect(rpcCalls()).toHaveLength(1));
    expect(screenText()).toBe('');
  });
});
