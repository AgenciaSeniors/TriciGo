/**
 * The wait rate on the driver's trip screen reads pricing_rules.derived_from, a column 00780 (TG-4)
 * adds. Before 00780 that read failed and the rate never showed (Codex review of #1551, TG4-B10):
 * the bands are read again without the column.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Text } from 'react-native';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { walletService } from '@tricigo/api';
import { useWaitRules } from '@/hooks/useWaitRules';

const BAND = { id: '00000000-0000-4000-8000-0000000000b1', per_wait_minute_rate_cup: 90, time_window_start: null, time_window_end: null, day_of_week: null };

function Rules() {
  const rules = useWaitRules('moto_standard');
  return <Text>{rules.bands ? `rates:${rules.bands.map((b) => b.rate).join(',')}` : 'rates:none'}</Text>;
}

let backend: FakeSupabase;

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(walletService, 'getConfigValue').mockResolvedValue('20' as never);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, [{ free_wait_minutes: 5, per_wait_minute_rate_cup: 60 }]));
});

describe('useWaitRules and the pricing_rules schema', () => {
  it('reads the bands before 00780, without derived_from', async () => {
    backend.onPath('/rest/v1/pricing_rules', (req) =>
      decodeURIComponent(req.path).includes('derived_from')
        ? json({ code: '42703', message: 'column pricing_rules.derived_from does not exist', details: null, hint: null }, { status: 400 })
        : restRowsResponse(req, [BAND]));
    await renderScreen(Rules);
    await waitFor(() => expect(screenText()).toContain('rates:90'), 3000);
  });

  it('reads them with derived_from after 00780', async () => {
    const paths: string[] = [];
    backend.onPath('/rest/v1/pricing_rules', (req) => {
      paths.push(decodeURIComponent(req.path));
      return restRowsResponse(req, [{ ...BAND, derived_from: null }]);
    });
    await renderScreen(Rules);
    await waitFor(() => expect(screenText()).toContain('rates:90'), 3000);
    expect(paths.every((p) => p.includes('derived_from'))).toBe(true);
  });

  it('a read that fails for another reason still leaves the bands unknown', async () => {
    backend.onPath('/rest/v1/pricing_rules', () =>
      json({ code: '57014', message: 'canceling statement due to statement timeout', details: null, hint: null }, { status: 500 }));
    await renderScreen(Rules);
    await waitFor(() => expect(screenText()).toContain('rates:none'), 3000);
  });
});
