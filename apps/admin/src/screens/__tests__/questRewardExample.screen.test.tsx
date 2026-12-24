// ============================================================
// Misiones: a prize is an amount set in CUP, and it stays in CUP (TG-470).
//
// TG-470 writes what a wallet moved in TriciCoin. A quest's prize is a setting
// (driver_quests.reward_cup, whole CUP), so it keeps its unit. The form whose example
// said 50000 went with TG-142: nothing pays a prize, so the panel creates no quest.
// ============================================================
import { expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import QuestsPage from '@/app/quests/page';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/quests' }));

it('a prize of 500 reads 500 CUP, never TriciCoin, and no field suggests an amount', async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/driver_quests', () => json([{
    id: 'quest-1', title_es: 'Reto de prueba', title_en: 'Test quest', description_es: '', description_en: '',
    quest_type: 'trip_count', target_value: 20, reward_cup: 500, is_active: true,
    start_date: '2026-12-01', end_date: '2099-01-01', created_at: '2026-12-01T00:00:00Z',
  }]));
  await renderScreen(() => <AdminToastProvider><QuestsPage /></AdminToastProvider>);
  const cells = () => [...document.querySelectorAll('tbody tr td')].map((td) => td.textContent);
  await waitFor(() => expect(cells()).toEqual(expect.arrayContaining(['Reto de prueba', '20', '500 CUP'])));
  expect(screenText()).not.toContain('TriciCoin');
  expect(document.querySelectorAll('input')).toHaveLength(0);
});
