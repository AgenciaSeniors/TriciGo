// TG-155 review (R1): the quests period keeps the year, read as a civil day with no zone shift.
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { questService } from '@tricigo/api/services/quest';
import type { Quest } from '@tricigo/types';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/quests',
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'super_admin', loading: false }) }));

import QuestsPage from '@/app/quests/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const quest = (id: string, title: string, start: string, end: string) => ({
  id, title_es: title, title_en: title, description_es: '', description_en: '', quest_type: 'trip_count',
  target_value: 10, reward_cup: 100, start_date: start, end_date: end, is_active: true, created_at: `${start}T00:00:00Z`,
}) as unknown as Quest;

beforeEach(async () => {
  vi.restoreAllMocks();
  const backend = installFakeSupabase(); backend.onPath('/rest/v1/', emptyRestResponse);
  await backend.signIn({ id: '99999999-9999-4999-8999-999999999999' });
});

describe('quests period', () => {
  it('shows the year, so two periods a year apart and one across the year are told apart', async () => {
    vi.spyOn(questService, 'getAllQuests').mockResolvedValue([
      quest('q1', 'Enero viejo', '2025-01-01', '2025-01-15'),
      quest('q2', 'Enero nuevo', '2026-01-01', '2026-01-15'),
      quest('q3', 'Fin de año', '2025-12-28', '2026-01-04'),
    ]);
    await renderScreen(() => <AdminToastProvider><QuestsPage /></AdminToastProvider>);
    await waitFor(() => expect(screenText()).toContain('Fin de año'));
    const text = screenText();
    expect(text).toContain('01 ene 2025 → 15 ene 2025');
    expect(text).toContain('01 ene 2026 → 15 ene 2026');
    expect(text).toContain('28 dic 2025 → 04 ene 2026');
  });
});
