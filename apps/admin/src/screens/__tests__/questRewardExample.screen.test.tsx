// ============================================================
// Misiones: the example of the prize is an amount somebody would give (TG-470).
//
// The field said 50000, left from when its label said «centavos CUP». The form saves
// whole CUP, so the example suggested a prize of 50,000 CUP. This types the example
// and follows it to the row the form writes and to the list that shows it.
// ============================================================
import { beforeEach, expect, it, vi } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import QuestsPage from '@/app/quests/page';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/quests' }));

let backend: FakeSupabase;
let saved: Record<string, unknown>[];
/** The input under a label of the form. */
const field = (name: string) => {
  const label = [...document.querySelectorAll('label')].find((l) => l.textContent === name);
  if (!label) throw new Error(`no field ${name}: ${screenText()}`);
  return label.querySelector('input')!;
};

beforeEach(() => {
  saved = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/driver_quests', (req: FakeRequest) => {
    if (req.method !== 'POST') return json(saved);
    saved.push({ id: `quest-${saved.length}`, created_at: '2026-12-01T00:00:00Z', ...(req.body as object) });
    return json(null, { status: 201 });
  });
});

it('the example is 500, and typing it saves and shows a prize of 500 CUP', async () => {
  await renderScreen(() => <AdminToastProvider><QuestsPage /></AdminToastProvider>);
  await waitFor(() => expect(screenText()).toContain('Sin misiones'));
  // The empty list offers the same button again.
  await press(queryAllButtons('Nueva misión')[0]!);
  const reward = field('Recompensa (CUP)');
  expect(reward.value).toBe('');
  expect(reward.placeholder).toBe('500');

  await typeInto(field('Título (ES)'), 'Reto de prueba');
  await typeInto(field('Objetivo'), '20');
  await typeInto(reward, reward.placeholder);
  await typeInto(field('Inicio'), '2026-12-01');
  await typeInto(field('Fin'), '2099-01-01');
  await press(getButton('Crear misión'));
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]!.reward_cup).toBe(500);
  await waitFor(() => expect(document.querySelector('tbody tr')?.textContent).toMatch(/Reto de prueba.*500 CUP/));
});
