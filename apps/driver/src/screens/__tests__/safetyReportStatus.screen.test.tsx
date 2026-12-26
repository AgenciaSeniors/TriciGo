import { describe, expect, it, vi } from 'vitest';
import { colors } from '@tricigo/theme';
import { getByText, queryAllByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import SafetyScreen from '../../../app/profile/safety';
import { allClasses, backgroundBehind, compileNativewind, contrast, hex, over, parseColor, textColor } from './support/nativewindColors';

vi.mock('react-native', async (importOriginal) =>
  (await import('./support/nativewindColors')).classNameRecorder(await importOriginal<Record<string, unknown>>()));

// Seen on the emulator (P28): «Resuelto» was orange, 3.3:1 on white, and «Abierto» grey, so the closed
// report was the one that called. The card is white in both schemes.
const STATUSES = ['open', 'investigating', 'resolved', 'dismissed'] as const;
const label = (status: string) => tr(`safety.report_status_${status}`);

async function open(statuses: readonly string[]) {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (request) => emptyRestResponse(request));
  backend.onPath('/rest/v1/incident_reports', () => json(statuses.map((status) => ({
    id: status, type: 'vehicle_issue', status, created_at: '2026-12-01T12:00:00Z',
  }))));
  useAuthStore.setState({ user: { id: '22222222-2222-4222-8222-222222222222', role: 'driver', full_name: 'QA' } as never, isAuthenticated: true, isLoading: false });
  await renderScreen(SafetyScreen);
}

describe.each(['light', 'dark'] as const)('the safety reports of the driver (%s scheme)', (scheme) => {
  async function paint(el: HTMLElement) {
    const nw = await compileNativewind(allClasses(document.body));
    const bg = backgroundBehind(el, nw, scheme, parseColor('#ffffff')!);
    const ink = textColor(el, nw, scheme)!;
    const fg = over(ink.color, bg);
    return { colour: hex(fg), ratio: contrast(fg, bg) };
  }

  it('each status can be read, none is orange, and the one still open calls', async () => {
    await open(STATUSES);
    await waitFor(() => getByText(label('resolved')));
    for (const status of STATUSES) {
      const { colour, ratio } = await paint(getByText(label(status)));
      expect(ratio, `${status} ${colour}`).toBeGreaterThanOrEqual(4.5);
      expect(colour, status).not.toBe(colors.brand.orange.toUpperCase());
    }
    for (const status of ['open', 'investigating']) expect(getByText(label(status)).style.fontWeight, status).toBe('700');
    expect((await paint(getByText(label('resolved')))).colour).toBe(colors.success.dark);
    expect(getByText(label('resolved')).style.fontWeight).toBe('');
  });

  it('what is in the card can be read too: its title, the reports, their days, and that there are none', async () => {
    await open(['open']);
    await waitFor(() => getByText(label('open')));
    for (const text of [tr('safety.my_reports'), tr('safety.report_type_vehicle_issue'), /2026/]) {
      const { colour, ratio } = await paint(getByText(text));
      expect(ratio, `${text} ${colour}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('and so can the words of an empty list', async () => {
    await open([]);
    await waitFor(() => expect(queryAllByText(tr('safety.no_reports'))).toHaveLength(1));
    expect((await paint(getByText(tr('safety.no_reports')))).ratio).toBeGreaterThanOrEqual(4.5);
  });
});
