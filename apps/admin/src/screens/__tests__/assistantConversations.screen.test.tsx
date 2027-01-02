// ============================================================
// Panel: what drivers ask La Piquera (app/assistant/page.tsx, 00801, TG-38). Read only, for admins,
// operators and marketing.
// ============================================================
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canOpenPanelPath, PANEL_ROLES } from '@tricigo/utils/adminPanelAccess';
import { getButton, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr as text } from '@tricigo/screen-test/i18n';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
import AssistantPage from '@/app/assistant/page';

const tr = (key: string, options: Record<string, unknown> = {}) => text(`assistant_page.${key}`, { ns: 'admin', ...options });
const STATS = { questions: 200, drivers: 41, answered: 190, fallbacks: 12, failures: 10, helped: 60, notHelped: 7, proposals: 30, confirmed: 21, mode: 'test', providerReady: true, model: 'mistral', dailyLimit: 20, capMicroUsd: 30_000_000, spentMicroUsd: 1_800_000 };
const row = (changes: object = {}) => ({
  conversation_id: 'c-1', driver_profile_id: 'dp-1', driver_name: 'Dayana R.', is_test: false, character: 'mariela', locale: 'es', turns: 2, not_helped: 1,
  fallbacks: 0, failures: 0, proposals: 1, last_question: 'Me quitaron 450 y no sé por qué', last_turn_at: '2026-12-23T15:00:00Z', total_count: 41, ...changes,
});
const TURNS = [
  { turn_id: 't-1', started_at: '2026-12-23T15:00:00Z', state: 'answered', question: 'Me quitaron 450 y no sé por qué', used_tools: ['mi_saldo'], helped: false, outcome: 'ok', proposal_outcome: 'confirmed', model: 'mistral', input_tokens: 900, output_tokens: 80, cost_micro_usd: 650,
    answer: { text: 'Es la comisión de un viaje.', mood: 'normal', facts: [{ id: 'M1', label: 'Comisión de un viaje', value: '−450 TriciCoin' }], source: { id: 'faq/saldo', title: '¿Para qué es mi saldo?', text: '' }, action: { type: 'ticket' } } },
  { turn_id: 't-2', started_at: '2026-12-23T15:02:00Z', state: 'failed', question: '¿Sigues ahí?', used_tools: [], helped: null, outcome: 'timeout', proposal_outcome: null, model: null, input_tokens: null, output_tokens: null, cost_micro_usd: null, answer: null },
];
let backend: FakeSupabase;
const reads = (name: string) => backend.requests.filter((request) => request.path.startsWith(`/rest/v1/rpc/${name}`)).map((request) => request.body);

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/rpc/admin_assistant_stats', () => json(STATS));
  backend.onPath('/rest/v1/rpc/admin_assistant_conversations', () => json([row(), row({ conversation_id: 'c-2', driver_name: 'QA Moto', is_test: true, character: 'yani', not_helped: 0 })]));
  backend.onPath('/rest/v1/rpc/admin_assistant_turns', () => json(TURNS));
});

describe('what drivers ask the assistant', () => {
  it('the four roles of the panel open it, and nobody can write from it', async () => {
    expect(PANEL_ROLES.filter((role) => canOpenPanelPath(role, '/assistant'))).toEqual([...PANEL_ROLES]);
    await renderScreen(AssistantPage);
    await press(await waitFor(() => getButton(/^Dayana R\./)));
    await waitFor(() => expect(screenText()).toContain('Es la comisión de un viaje.'));
    expect(document.querySelector('textarea')).toBeNull();
    expect(backend.requests.every((request) => /admin_assistant_(stats|conversations|turns)/.test(request.path))).toBe(true);
  });
  it('says how it is, how much it is used and how much of the month is spent', async () => {
    await renderScreen(AssistantPage);
    await waitFor(() => expect(screenText()).toContain(tr('mode_test')));
    expect(document.querySelector('h1')!.textContent).toBe('Asistente');
    expect(screenText()).toContain('Gasto de este mes: US$ 1.80 de US$ 30.00');
    expect(document.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('6');
    expect(screenText()).toContain('de 41 conductores');
    await press(getButton('7 días'));
    expect(reads('admin_assistant_stats')).toEqual([{ p_days: 30 }, { p_days: 7 }]);
  });
  it('says that the app does not offer it when nobody would answer, and says nothing when it is off', async () => {
    const see = async (changes: object) => {
      backend.onPath('/rest/v1/rpc/admin_assistant_stats', () => json({ ...STATS, ...changes }));
      const page = await renderScreen(AssistantPage);
      await waitFor(() => expect(screenText()).toContain(tr('spent_help')));
      const said = screenText().includes(tr('provider_down'));
      await page.unmount();
      return said;
    };
    expect(await see({ mode: 'on', providerReady: false })).toBe(true);
    expect(await see({ mode: 'test', providerReady: false })).toBe(true);
    expect(await see({ mode: 'on', providerReady: true })).toBe(false);
    expect(await see({ mode: 'off', providerReady: false })).toBe(false);
  });
  it('a conversation shows what the driver saw, what was read and what they did', async () => {
    await renderScreen(AssistantPage);
    await press(await waitFor(() => getButton(/^Dayana R\./)));
    await waitFor(() => expect(screenText()).toContain('−450 TriciCoin'));
    for (const shown of ['Texto oficial: ¿Para qué es mi saldo?', 'Propuso enviar un ticket. El conductor lo confirmó.', 'Miró: saldo', 'US$ 0.0007', tr('state_failed')]) expect(screenText()).toContain(shown);
    expect(document.querySelector('a[href="/drivers/dp-1"]')).not.toBeNull();
    expect(reads('admin_assistant_turns')).toEqual([{ p_conversation_id: 'c-1' }]);
  });
  it('filters, searches and goes to the next page', async () => {
    await renderScreen(AssistantPage);
    await waitFor(() => getButton(/^QA Moto/));
    await press(queryAllButtons(tr('filter_not_helped'))[0]!);
    await typeInto(document.querySelector<HTMLInputElement>(`input[placeholder="${tr('search')}"]`)!, 'comisión');
    await waitFor(() => expect(reads('admin_assistant_conversations').at(-1)).toEqual({ p_filter: 'not_helped', p_search: 'comisión', p_limit: 20, p_offset: 0 }));
    await waitFor(() => getButton(/^Dayana R\./));
    await press(getButton(/Siguiente/));
    await waitFor(() => expect(reads('admin_assistant_conversations').at(-1)).toMatchObject({ p_offset: 20 }));
  });
  it('the passengers are another tab, with their own numbers and words', async () => {
    const asked = row({ conversation_id: 'c-9', driver_profile_id: null, driver_name: 'Marta', user_id: 'u-9', character: 'tricigo', last_question: '¿Por qué me cobraron 700?', total_count: 1 });
    backend.onPath('/rest/v1/rpc/admin_assistant_conversations_of', () => json([asked]));
    await renderScreen(AssistantPage);
    await waitFor(() => getButton(/^Dayana R\./));
    await press(getButton(/^Dayana R\./));
    backend.onPath('/rest/v1/rpc/admin_assistant_turns', () => json([{ ...TURNS[0], question: '¿Por qué me cobraron 700?', used_tools: ['mis_viajes'],
      answer: { ...TURNS[0]!.answer, action: { type: 'ride', rideId: 'r-1' } } }]));
    await press(getButton('Pasajeros'));
    await waitFor(() => getButton(/^Marta/));
    // What was open was of the other app.
    expect(screenText()).not.toContain('Es la comisión de un viaje.');
    expect(screenText()).toContain('de 41 pasajeros');
    expect(reads('admin_assistant_stats').at(-1)).toEqual({ p_audience: 'rider', p_days: 30 });
    expect(reads('admin_assistant_conversations_of')).toEqual([{ p_audience: 'rider', p_filter: 'all', p_search: null, p_limit: 20, p_offset: 0 }]);
    await press(getButton(/^Marta/));
    await waitFor(() => expect(screenText()).toContain('Propuso abrir un viaje. El pasajero lo confirmó.'));
    expect(screenText()).toContain('Miró: viajes');
    expect(screenText()).not.toMatch(/conductor(?!es)/i);
    expect(document.querySelector('a[href="/users/u-9"]')).not.toBeNull();
    expect(document.querySelector('img')).toBeNull();
  });
  it('says with which of the four of La Parada a passenger talked', async () => {
    backend.onPath('/rest/v1/rpc/admin_assistant_conversations_of', () => json([row({ conversation_id: 'c-9', driver_profile_id: null, driver_name: 'Marta', user_id: 'u-9', character: 'keyla', total_count: 1 })]));
    await renderScreen(AssistantPage);
    await waitFor(() => getButton(/^Dayana R\./));
    await press(getButton('Pasajeros'));
    await waitFor(() => getButton(/^Marta/));
    expect(screenText()).toContain('con Keyla');
    // Her picture is not made yet: no broken image.
    expect(document.querySelector('img')).toBeNull();
  });
  it('a database without the passengers says so, and the drivers go on', async () => {
    backend.onPath('/rest/v1/rpc/admin_assistant_conversations_of', () => json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 }));
    await renderScreen(AssistantPage);
    await press(getButton('Pasajeros'));
    await waitFor(() => expect(screenText()).toContain(tr('unavailable')));
    await press(getButton('Conductores'));
    await waitFor(() => getButton(/^Dayana R\./));
  });
  it('empty, and before the migration', async () => {
    backend.onPath('/rest/v1/rpc/admin_assistant_conversations', () => json([]));
    const empty = await renderScreen(AssistantPage);
    await waitFor(() => expect(screenText()).toContain(tr('empty')));
    await empty.unmount();
    backend.onPath('/rest/v1/rpc/admin_assistant_conversations', () => json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 }));
    await renderScreen(AssistantPage);
    await waitFor(() => expect(screenText()).toContain(tr('unavailable')));
  });
  it('the setting offers the models that the function knows', () => {
    const root = path.resolve(__dirname, '../../../../..');
    const known = [...readFileSync(path.join(root, 'supabase/functions/driver-assistant/provider.ts'), 'utf8').matchAll(/^ {2}'([\w.-]+)': \{ input:/gm)].map((match) => match[1]);
    const page = readFileSync(path.join(root, 'apps/admin/src/app/settings/platform-config/page.tsx'), 'utf8');
    const offered = [...page.match(/driver_assistant_model: \{[\s\S]*?options: \[([^\]]*)\]/)![1]!.matchAll(/'([^']+)'/g)].map((match) => match[1]);
    expect(known.length).toBeGreaterThan(1);
    expect(offered).toEqual(known);
  });
});
