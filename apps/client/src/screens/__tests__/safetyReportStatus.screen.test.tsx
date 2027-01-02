import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { colors } from '@tricigo/theme';
import { getByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { setThemeMode, themeStore } from '@/stores/theme.store';
import SafetyScreen from '../../../app/profile/safety';
import { contrast, sameColour } from './colour';

// Seen on the emulator (P28): «Resuelto» was orange, 3.3:1 on white, and «Abierto» grey, so the closed
// report was the one that called.
const STATUSES = ['open', 'investigating', 'resolved', 'dismissed'] as const;
const label = (status: string) => tr(`safety.report_status_${status}`);
const initial = themeStore.getState().mode;
afterEach(() => setThemeMode(initial));

describe.each(['light', 'dark'] as const)('the status of a safety report in the %s theme', (mode) => {
  beforeEach(async () => {
    setThemeMode(mode);
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (request) => emptyRestResponse(request));
    backend.onPath('/rest/v1/incident_reports', () => json(STATUSES.map((status) => ({
      id: status, type: 'vehicle_issue', status, created_at: '2026-12-01T12:00:00Z',
    }))));
    useAuthStore.setState({ user: { id: '22222222-2222-4222-8222-222222222222', role: 'customer', full_name: 'QA' } as never, isAuthenticated: true, isLoading: false });
    await renderScreen(SafetyScreen);
    await waitFor(() => getByText(label('resolved')));
  });

  it('can be read on its card, and none is orange', () => {
    for (const status of STATUSES) {
      const el = getByText(label(status));
      let card: HTMLElement = el;
      while (['', 'transparent', 'rgba(0, 0, 0, 0)'].includes(getComputedStyle(card).backgroundColor)) card = card.parentElement!;
      const { color } = getComputedStyle(el);
      expect(contrast(color, getComputedStyle(card).backgroundColor), status).toBeGreaterThanOrEqual(4.5);
      expect(sameColour(color, colors.brand.orange), status).toBe(false);
    }
  });

  it('calls for the one still open, and the resolved one is green', () => {
    const style = (status: string) => getComputedStyle(getByText(label(status)));
    const title = getComputedStyle(getByText(tr('safety.my_reports')));
    for (const status of ['open', 'investigating']) {
      expect(sameColour(style(status).color, title.color), status).toBe(true);
      expect(getByText(label(status)).style.fontWeight, status).toBe('700');
    }
    expect(sameColour(style('resolved').color, mode === 'dark' ? colors.success.DEFAULT : colors.success.dark)).toBe(true);
    expect(getByText(label('resolved')).style.fontWeight).toBe('');
  });
});
