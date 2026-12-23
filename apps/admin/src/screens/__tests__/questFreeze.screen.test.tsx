// TG-142 D09 (Eduardo, 2026-12-20): nothing pays reward_cup, so the panel creates and reactivates
// no quest. It can still turn one off, and the amounts read in whole CUP, as the driver app shows.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getButton, press, queryAllButtons, renderScreen, screenText, waitFor,
} from '@tricigo/screen-test/dom';
import {
  installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import Quests from '@/app/quests/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const PATH = '/rest/v1/driver_quests';
const text = (key: string, options: Record<string, unknown> = {}) => tr(`quests.${key}`, { ns: 'admin', ...options });

type Quest = Record<string, unknown> & { id: string; is_active: boolean };
const quest = (id: string, is_active: boolean): Quest => ({
  id, title_es: `Reto ${id}`, title_en: id, description_es: '', description_en: '', quest_type: 'trip_count',
  target_value: 5, reward_cup: 5000, is_active, start_date: '2026-01-01', end_date: '2099-12-31',
  created_at: '2026-12-01T00:00:00Z',
});

let backend: FakeSupabase;
let rows: Quest[];
let answerPatch: (req: FakeRequest) => Response;

const writes = () => backend.requests.filter((r) => r.method !== 'GET' && r.method !== 'HEAD');
const reads = () => backend.requests.filter((r) => r.method === 'GET' && r.path.startsWith(PATH));
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const rowOf = (title: string) =>
  Array.from(document.querySelectorAll('tbody tr')).find((r) => r.textContent!.includes(title))!;
const rowButtons = (title: string) => Array.from(rowOf(title).querySelectorAll('button')).map((b) => b.textContent);

beforeEach(() => {
  backend = installFakeSupabase();
  rows = [quest('A', true), quest('B', true), quest('C', false)];
  answerPatch = (req) => {
    const id = new URL(req.path, 'https://screen-test.invalid').searchParams.get('id')!.replace('eq.', '');
    const hit = rows.filter((r) => r.id === id);
    hit.forEach((r) => Object.assign(r, req.body));
    return json(hit.map((r) => ({ id: r.id })));
  };
  backend.onPath(PATH, (req) => (req.method === 'PATCH' ? answerPatch(req) : restRowsResponse(req, rows)));
});

async function open() {
  await renderScreen(() => <AdminToastProvider><Quests /></AdminToastProvider>);
}

describe('quests while nothing pays the reward', () => {
  it('says why, and offers no way to create one, also with an empty list', async () => {
    await open();
    await waitFor(() => expect(screenText()).toContain('Reto A'));
    expect(document.querySelector('[role="note"]')!.textContent).toContain(text('frozen_body'));
    rows = [];
    await press(getButton('Inactivas'));
    expect(screenText()).toContain('Reto C');
    for (const label of [/nueva misi[oó]n/i, /crear/i]) expect(queryAllButtons(label)).toHaveLength(0);
  });

  it('an empty list does not invite to create the first one', async () => {
    rows = [];
    await open();
    await waitFor(() => expect(screenText()).toContain(text('empty_title')));
    expect(screenText()).toContain(text('empty_body'));
    for (const label of [/nueva misi[oó]n/i, /crear/i]) expect(queryAllButtons(label)).toHaveLength(0);
    expect(document.querySelectorAll('input, textarea, select')).toHaveLength(0);
  });

  it('an active quest can be turned off and an inactive one cannot be turned on', async () => {
    await open();
    await waitFor(() => expect(screenText()).toContain('Reto C'));
    expect(rowButtons('Reto A')).toEqual([text('action_deactivate')]);
    expect(rowButtons('Reto C')).toEqual([]);
    expect(queryAllButtons(/activar/i).every((b) => b.textContent === text('action_deactivate'))).toBe(true);
  });

  it('turning one off asks first, because it cannot be undone here, and leaves the others alone', async () => {
    await open();
    await waitFor(() => expect(screenText()).toContain('Reto A'));
    await press(rowOf('Reto A').querySelector('button')!);
    expect(writes()).toEqual([]);
    expect(dialog()!.textContent).toContain(text('deactivate_confirm', { title: 'Reto A' }));
    await press(getButton(text('deactivate_submit')));

    await waitFor(() => expect(screenText()).toContain(text('toast_deactivated')));
    expect(writes().map((r) => [r.method, r.path, r.body])).toEqual([
      ['PATCH', `${PATH}?id=eq.A&select=id`, { is_active: false }],
    ]);
    expect(rowButtons('Reto A')).toEqual([]);
    expect(rowOf('Reto A').textContent).toContain(text('state_inactive'));
    expect(rowButtons('Reto B')).toEqual([text('action_deactivate')]);
  });

  it('a rejected change keeps the quest on and can be retried', async () => {
    const accept = answerPatch;
    answerPatch = () => json({ code: 'XX000', message: 'No se pudo' }, { status: 500 });
    await open();
    await waitFor(() => expect(screenText()).toContain('Reto A'));
    await press(rowOf('Reto A').querySelector('button')!);
    await press(getButton(text('deactivate_submit')));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(screenText()).not.toContain(text('toast_deactivated'));
    expect(rowButtons('Reto A')).toEqual([text('action_deactivate')]);

    answerPatch = accept;
    await press(rowOf('Reto A').querySelector('button')!);
    await press(getButton(text('deactivate_submit')));
    await waitFor(() => expect(screenText()).toContain(text('toast_deactivated')));
  });

  it('a quest somebody deleted meanwhile is not announced as turned off: the list is read again', async () => {
    await open();
    await waitFor(() => expect(screenText()).toContain('Reto A'));
    const before = reads().length;
    rows = rows.filter((r) => r.id !== 'A');
    await press(rowOf('Reto A').querySelector('button')!);
    await press(getButton(text('deactivate_submit')));
    await waitFor(() => expect(screenText()).toContain(text('toast_gone')));
    expect(screenText()).not.toContain(text('toast_deactivated'));
    await waitFor(() => expect(reads().length).toBe(before + 1));
    expect(screenText()).not.toContain('Reto A');
  });

  it('shows the reward in whole CUP, the amount the driver app shows', async () => {
    await open();
    await waitFor(() => expect(screenText()).toContain('Reto A'));
    expect(rowOf('Reto A').textContent).toMatch(/5[.,\s\u00a0]?000 CUP/);
    expect(screenText()).not.toMatch(/centavo/i);
  });
});
