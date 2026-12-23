// useDeliveryVehicles decides which delivery vehicles the rider can pick
// (TG-9 point 2). It used to start from an empty list, so every vehicle was
// greyed out while get_cargo_vehicle_caps loaded, and for the rest of the
// session if that one read failed: a rider on a bad connection could not send
// anything, and the note said no vehicle could carry the package.
import { beforeEach, describe, expect, it } from 'vitest';
import { Text } from 'react-native';
import { flush, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import type { PackageSpecs } from '@tricigo/utils';
import { useDeliveryVehicles } from '../useDeliveryVehicles';

const WAIT_MS = 2000;
// Stable across renders, like the useMemo the home screen passes.
const SPECS: PackageSpecs = { weightKg: 15, category: 'comida' };

function Probe() {
  const { options, loading } = useDeliveryVehicles(SPECS, false);
  const line = options.map((o) => `${o.type}:${o.compatibility.reason ?? 'ok'}`).join(' ');
  return <Text>{`${loading ? 'loading' : 'loaded'} ${line}`}</Text>;
}

function capsRow(vehicle_type: string, max_weight_kg: number) {
  return {
    vehicle_type,
    max_weight_kg,
    max_length_cm: 100,
    max_width_cm: 100,
    max_height_cm: 100,
    accepted_categories: ['comida', 'documentos', 'paquete_pequeno'],
    available_count: 4,
  };
}

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
});

describe('useDeliveryVehicles', () => {
  it('leaves every vehicle selectable when the capabilities cannot be read', async () => {
    backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () =>
      json({ code: 'XX000', message: 'upstream connect error' }, { status: 503 }),
    );
    await renderScreen(Probe);
    await waitFor(() => expect(screenText()).toContain('loaded'), WAIT_MS);
    expect(screenText()).toContain('moto:ok triciclo:ok auto:ok confort:ok');
  });

  it('leaves every vehicle selectable while the capabilities load', async () => {
    let release: (r: Response) => void = () => {};
    backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () => new Promise<Response>((r) => { release = r; }));
    await renderScreen(Probe);
    await flush();
    expect(screenText()).toBe('loading moto:ok triciclo:ok auto:ok confort:ok');
    release(json([]));
    await waitFor(() => expect(screenText()).toContain('loaded'), WAIT_MS);
  });

  it('blocks what the loaded capabilities rule out, and types with no cargo vehicles', async () => {
    backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () =>
      json([capsRow('moto', 10), capsRow('triciclo', 200), capsRow('auto', 300)]),
    );
    await renderScreen(Probe);
    await waitFor(() => expect(screenText()).toContain('loaded'), WAIT_MS);
    expect(screenText()).toBe(
      'loaded moto:exceeds_weight triciclo:ok auto:ok confort:no_vehicles_available',
    );
  });
});
