// TG-178. Use the real campaign service so its typed 503 reaches the page.
import { beforeEach, expect, it, vi } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { exportToCsv } from '@/lib/exportCsv';
import SegmentsPage from '@/app/segments/page';

vi.mock('@/lib/exportCsv', () => ({ exportToCsv: vi.fn() }));

const counts = '/rest/v1/rpc/admin_segment_counts';
const users = '/rest/v1/rpc/admin_segment_users';
const admin = (key: string) => tr(key, { ns: 'admin' });
const unavailable = () => admin('segments.unavailable');
const missing = () => json({ code: 'PGRST202', message: 'missing function in schema cache' }, { status: 404 });
let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/cities', () => json([]));
});

it('explains that segments are unavailable when the count RPC is missing', async () => {
  backend.onPath(counts, missing);
  await renderScreen(SegmentsPage);
  await waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain(unavailable()), 2500);
  expect(screenText()).not.toContain('schema cache');
});

it('shows the same explanation when counts work but the list RPC is missing', async () => {
  backend.onPath(counts, () => json({ never_rode: 1 }));
  backend.onPath(users, missing);
  await renderScreen(SegmentsPage);
  await press(queryAllButtons(admin('segments.view_users'))[0]!);
  await waitFor(() => expect(screenText()).toContain(unavailable()), 2500);
  expect(screenText()).not.toContain('schema cache');

  backend.onPath(users, () => json([]));
  await press(getButton(admin('common.retry')));
  await waitFor(() => expect(screenText()).toContain(admin('segments.empty_title')), 2500);
  expect(screenText()).not.toContain(unavailable());
  expect(backend.requests.filter(req => req.path.startsWith(users))).toHaveLength(2);
});

it('keeps the original fallback for unrelated service outages', async () => {
  backend.onPath(counts, () => json({ code: 'unrelated', status: 503, message: 'internal detail' }, { status: 503 }));
  await renderScreen(SegmentsPage);
  await waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain('Error del servidor. Intenta más tarde.'), 2500);
  expect(screenText()).not.toContain('internal detail');
});

it('keeps the unavailable reason in the export notice without writing a file', async () => {
  backend.onPath(counts, () => json({ never_rode: 1 }));
  backend.onPath(users, () => json([{ id: 'fixture', full_name: 'Sample row', total_count: 1, rides_count: 0 }]));
  await renderScreen(() => <AdminToastProvider><SegmentsPage /></AdminToastProvider>);
  await press(queryAllButtons(admin('segments.view_users'))[0]!);
  await waitFor(() => expect(screenText()).toContain('Sample row'), 2500);
  backend.onPath(users, missing);
  await press(getButton(tr('segments.export_all', { ns: 'admin', n: 1 })));
  const notice = tr('segments.export_error', { ns: 'admin', message: unavailable() });
  await waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain(notice), 2500);
  expect(exportToCsv).not.toHaveBeenCalled();
});
