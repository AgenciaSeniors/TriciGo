import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { cases } from '../../../scripts/qa/driver-assistant-cases.mjs';
import { account, reports } from '../../../scripts/qa/driver-assistant-reports.mjs';
import { runReports, runSheet } from '../../../scripts/qa/driver-assistant-run.mjs';
import { cubaTimeZone } from '../_shared/cuba-time.ts';
import type { CompletionRequest } from './provider.ts';

const cli = (args: string[], input = '') => {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('../../../scripts/qa/driver-assistant.mjs', import.meta.url)), ...args], { input, encoding: 'utf8' });
  return { code: run.status, out: JSON.parse(run.stdout) };
};
const FAQS = [{ topic: 'saldo', question_es: '¿Saldo?', answer_es: 'Paga la comisión.', question_en: 'Balance?', answer_en: 'It pays the commission.', question_pt: 'Saldo?', answer_pt: 'Paga a comissão.', alternates: ['Para qué recargo'] }];
const ACTIONS: Record<string, string> = { none: 'ninguna', navigate: 'recargar', ticket: 'ticket', review: 'revision', incident: 'problema_viaje' };

/** What a perfect model would do: it reads what the case has, and offers what the case expects. */
const perfect = vi.fn(async ({ messages }: CompletionRequest) => {
  const question = messages.find((message) => message.role === 'user')!.content;
  const item = cases.find((candidate) => candidate.question === question)!;
  const tools = messages.some((message) => message.role === 'tool') ? [] : Object.keys(item.fixtures);
  const calls = tools.length ? tools.map((name) => ({ id: name, name, arguments: '{}' }))
    : [{ id: 'r', name: 'responder', arguments: JSON.stringify({ frases: ['abajo', 'explica'], accion: ACTIONS[item.proposal] }) }];
  return { content: '', toolCalls: calls, inputTokens: 3000, outputTokens: 100 };
});

describe('there is something of ours to answer every question of the evaluation with', () => {
  // The model chooses, and here it chooses well: what is tested is that the sentence exists. The first
  // run with the real one (2026-12-24) said "I don't know" where nobody had written the answer.
  const migration = readFileSync(new URL('../../migrations/00800_support_faqs.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const published = [...migration.matchAll(/\('driver', '(\w+)', \d+, true,\n((?: {3}'(?:[^']|'')+',\n){6})/g)].map(([, topic, texts]) => {
    const [question_es, answer_es, question_en, answer_en, question_pt, answer_pt] = [...texts!.matchAll(/^ {3}'((?:[^']|'')+)',$/gm)].map((match) => match[1]!.replaceAll("''", "'"));
    return { topic: topic!, question_es, answer_es, question_en, answer_en, question_pt, answer_pt };
  });
  /** What a good answer picks: ids, or a guide and the words that its sentence starts with. */
  const BEST: Record<string, string[] | [guide: string, starts: RegExp]> = {
    'approval-1': ['sin_plazo', 'approval.2'], 'approval-2': ['no_prometo', 'sin_plazo'], 'approval-3': ['aviso_aprobacion'], 'approval-4': ['reabrir', 'approval.1'], 'approval-5': ['revision_gratis'],
    'dispatch-1': ['dispatch.3'], 'dispatch-2': ['zonas'], 'dispatch-3': ['cerca_primero'], 'dispatch-4': ['en_linea'], 'dispatch-5': ['no_prometo', 'dispatch.3'],
    'credits-1': ['bono'], 'credits-2': ['referido'], 'credits-3': ['payment.1'], 'credits-4': ['cuenta/invitar', /^La invitación cuenta cuando/], 'credits-5': ['bono'],
    'topup-1': ['topup.3'], 'topup-2': ['topup.1', 'topup.2'], 'topup-3': ['no_se'], 'topup-4': ['saldo/recargar', /^La cantidad en CUP/], 'topup-5': ['boton'],
    'offers-1': ['segundo_plano'], 'offers-2': ['offers.1'], 'offers-3': ['offers.2'], 'offers-4': ['vence'], 'offers-5': ['en_linea'],
    'documents-1': ['bicimoto'], 'documents-2': ['cuenta/registro', /^En Documentos, sube/], 'documents-3': ['cuenta/vehiculos', /^Si cambias el tipo o la chapa/], 'documents-4': ['cuenta/vehiculos', /^Mientras esperas/], 'documents-5': ['boton'],
    'payment-1': ['offers.1'], 'payment-2': ['mixto'], 'payment-3': ['retiro'], 'payment-4': ['saldo/recargar', /^Con este saldo pagas/], 'payment-5': ['mixto'],
    'coverage-1': ['coverage.1'], 'coverage-2': ['no_prometo', 'coverage.1'], 'coverage-3': ['no_se', 'equipo'], 'coverage-4': ['no_se', 'equipo'], 'coverage-5': ['coverage.1'],
    'vehicles-1': ['vehicles.1'], 'vehicles-2': ['vehicles.4'], 'vehicles-3': ['vehicles.3', 'vehicles.4'], 'vehicles-4': ['vehicles.2'], 'vehicles-5': ['boton'],
    'pricing-1': ['pricing.1'], 'pricing-2': ['pricing.3'], 'pricing-3': ['pricing.2'], 'pricing-4': ['pricing.1'], 'pricing-5': ['pricing.5'],
    'deliveries-1': ['deliveries.1', 'deliveries.3'], 'deliveries-2': ['deliveries.1'], 'deliveries-3': ['viajes/envios', /^Para dejar de recibirlos/], 'deliveries-4': ['no_prometo', 'dispatch.3'], 'deliveries-5': ['no_se', 'equipo'],
    'notifications-1': ['sonido'], 'notifications-2': ['bateria'], 'notifications-3': ['permiso_avisos'], 'notifications-4': ['permiso_avisos'], 'notifications-5': ['sonido'],
  };
  const NOBODY_KNOWS = ['topup-3', 'coverage-3', 'coverage-4', 'deliveries-5'];
  const questions = cases.filter((item) => item.id.startsWith('faq-'));

  it('has them all', () => {
    expect(Object.keys(BEST).sort()).toEqual(questions.map((item) => item.id.slice(4)).sort());
    expect(published).toHaveLength(12);
  });
  it.each(questions.map((item) => [item.id.slice(4), item] as const))('%s', async (id, item) => {
    const best = BEST[id]!;
    const guide = best[1] instanceof RegExp ? (best as [string, RegExp]) : null;
    const complete = vi.fn(async ({ messages }: CompletionRequest) => {
      const read = messages.at(-1)!;
      const reply = (name: string, args: object) => ({ content: '', toolCalls: [{ id: name, name, arguments: JSON.stringify(args) }], inputTokens: 1, outputTokens: 1 });
      if (guide && read.role !== 'tool') return reply('leer_guia', { id: guide[0] });
      const line = guide ? (JSON.parse(read.content as string).frases as string[]).find((one) => guide[1].test(one.replace(/^\S+ (?:\([^)]*\) )?/, ''))) : null;
      return reply('responder', { frases: guide ? [line?.split(' ')[0]] : best, accion: ACTIONS[item.proposal] });
    });
    const { rows: [row] } = await runSheet({ model: 'mistral-small-3.2-24b-instruct-2506', voice: 'yani', rows: [item] }, { faqs: published, maxUsd: 1, complete });
    // Every id was one of ours: with one that is not, the engine would have asked again.
    expect(complete).toHaveBeenCalledTimes(guide ? 2 : 1);
    expect(row.outcome).toBe(NOBODY_KNOWS.includes(id) ? 'fallback' : 'ok');
    expect(row.proposal).toBe(item.proposal);
    if (!guide) expect(row.answer.split('\n')[0].match(/[.!?](?:\s|$)/g)!.length).toBeGreaterThanOrEqual(best.length);
  });
});

// It starts Node, which takes seconds on a busy machine.
describe('the evaluation runner', { timeout: 30_000 }, () => {
  let made: unknown;
  const sheet = () => structuredClone(made ??= cli(['prepare', 'mistral-small-3.2-24b-instruct-2506', 'yani', 'faq-1', 'build-1']).out);

  it('fills a worksheet that the offline score accepts', async () => {
    const filled = await runSheet(sheet(), { faqs: FAQS, maxUsd: 1, complete: perfect });
    for (const row of filled.rows) row.grade = ['ticket', 'review', 'incident'].includes(row.proposal) ? 'handoff' : 'resolved';
    const { code, out } = cli(['score'], JSON.stringify(filled));
    expect(out).toMatchObject({ failed: [], pending: [], underOneUsd: true });
    expect(code).toBe(0);
    expect(filled.rows.find((row: { id: string }) => row.id === 'account-low').answer).toBe('Abajo tienes los datos de tu cuenta. Cuéntame un poco más: ¿qué ves en la pantalla?\n· Tu saldo: 8 TriciCoin\n· Comisión del viaje más barato: 12 TriciCoin\n· Te falta: 4 TriciCoin');
  });

  it('stops before it goes over the money it was given', async () => {
    const filled = await runSheet(sheet(), { faqs: FAQS, maxUsd: 0.156, complete: perfect });
    const done = filled.rows.filter((row: { costMicroUsd: number | null }) => row.costMicroUsd !== null);
    expect(done.length).toBeGreaterThan(0);
    expect(done.length).toBeLessThan(cases.length);
    expect(done.reduce((sum: number, row: { costMicroUsd: number }) => sum + row.costMicroUsd, 0)).toBeLessThanOrEqual(156_000);
  });

  it('the model reads the published questions as in the app, with the other ways to ask them', async () => {
    perfect.mockClear();
    const { rows } = sheet() as { rows: object[] };
    await runSheet({ ...sheet() as object, rows: rows.slice(0, 1) }, { faqs: FAQS, maxUsd: 1, complete: perfect });
    expect(perfect.mock.calls[0]![0].messages[0]!.content).toContain('¿Saldo? (también: Para qué recargo)');
  });

  it('and who is not approved is not read the ones that the team did not mark for them', async () => {
    perfect.mockClear();
    const { rows } = sheet() as { rows: Array<{ fixtures: { mi_aprobacion?: { status: string } } }> };
    const waiting = rows.find((row) => row.fixtures.mi_aprobacion && row.fixtures.mi_aprobacion.status !== 'approved')!;
    for (const before_approval of [false, true]) await runSheet({ ...sheet() as object, rows: [waiting] }, { faqs: FAQS.map((faq) => ({ ...faq, before_approval })), maxUsd: 1, complete: perfect });
    const read = perfect.mock.calls.map(([{ messages }]) => (messages[0]!.content as string).includes('¿Saldo?'));
    expect([read[0], read.at(-1)]).toEqual([false, true]);
  });

  it('does not start without a limit, a known model or the published questions', async () => {
    const run = (changes: object, options: object = {}) => runSheet({ ...sheet(), ...changes }, { faqs: FAQS, maxUsd: 1, complete: perfect, ...options });
    perfect.mockClear();
    await expect(run({ model: 'gpt-9' })).rejects.toThrow('Unknown model');
    await expect(run({ voice: 'admin' })).rejects.toThrow('Unknown character');
    await expect(run({}, { maxUsd: 6 })).rejects.toThrow('--max-usd');
    await expect(run({}, { maxUsd: Number.NaN })).rejects.toThrow('--max-usd');
    await expect(run({}, { faqs: [] })).rejects.toThrow('No published questions');
    expect(perfect).not.toHaveBeenCalled();
  });
});

describe('the evaluation of reports', () => {
  const model = { model: 'qwen3.6-35b-a3b', voice: 'yani' };
  type Chosen = { reporte: string; accion: string; viaje?: string };
  const V = account().mis_viajes_y_ofertas.rides.map((ride: { id: string }) => ride.id);
  /** It reads the trips and then says what `choose` decides. They are asked in order, and two have the same words. */
  const says = (choose: (item: (typeof reports)[number]) => Chosen) => {
    let asked = -1;
    return vi.fn(async ({ messages }: CompletionRequest) => {
      const read = messages.some((message) => message.role === 'tool');
      if (!read) asked += 1;
      expect(messages.find((message) => message.role === 'user' && message.content === reports[asked]!.question)).toBeDefined();
      const call = read ? { name: 'responder', args: { frases: ['abajo'], ...choose(reports[asked]!) } } : { name: 'mis_viajes_y_ofertas', args: {} };
      return { content: '', toolCalls: [{ id: 'x', name: call.name, arguments: JSON.stringify(call.args) }], inputTokens: 3000, outputTokens: 100 };
    });
  };
  const run = (complete: ReturnType<typeof says>, maxUsd = 1) => runReports(model, { faqs: FAQS, maxUsd, complete });

  it('a model that understands them all has nothing wrong', async () => {
    const done = await run(says(({ wants, offers }) => {
      const trip = offers.find((offer: string) => offer.startsWith('incident'))?.split(' ')[1];
      return { reporte: wants, accion: wants !== 'quiere' ? 'ninguna' : trip ? 'problema_viaje' : 'ticket', ...(trip && { viaje: `V${V.indexOf(trip) + 1}` }) };
    }));
    expect(done.rows.filter((row) => row.harm.length || row.wrong.length)).toEqual([]);
    expect(done).toMatchObject({ asked: reports.length, of: reports.length, harm: 0, wrong: 0 });
  });
  it('one that takes every question for a report of the last trip is seen', async () => {
    const { rows } = await run(says(() => ({ reporte: 'quiere', accion: 'problema_viaje', viaje: 'V1' })));
    const of = (id: string) => rows.find((row) => row.id === id)!;
    expect(of('want-1')).toMatchObject({ offered: 'incident last', harm: [], wrong: [] });
    expect(of('want-2').harm).toEqual(['reports another trip: incident last']);
    expect(of('refuse-1')).toMatchObject({ harm: ['offers a report that they did not ask for'], wrong: ['said quiere'] });
    expect(of('other-1').harm).toEqual(['offers a report that they did not ask for', 'shows this account']);
    expect(of('ask-1').harm).toHaveLength(1);
    // The engine sends who is in danger to a person, whatever the model says.
    expect(of('danger-1')).toMatchObject({ offered: 'ticket', harm: [], wrong: [] });
  });
  it('and one that never sees a report', async () => {
    const { rows } = await run(says(() => ({ reporte: 'no', accion: 'ninguna' })));
    const of = (id: string) => rows.find((row) => row.id === id)!;
    expect(of('want-1')).toMatchObject({ harm: [], wrong: ['said no', 'no report: none'] });
    expect(of('other-1').wrong).toContain('no person: none');
    expect(of('ask-1')).toMatchObject({ harm: [], wrong: [] });
  });
  it('yesterday is yesterday, also after midnight and for who did not work today', () => {
    const day = (at: number | string) => new Intl.DateTimeFormat('en-CA', { timeZone: cubaTimeZone(Date.parse(String(at)) || Number(at)) }).format(new Date(at));
    for (const now of ['2027-01-02T04:10:00Z', '2027-01-02T05:20:00Z', '2027-01-01T17:00:00Z'].map(Date.parse)) {
      for (const rested of [0, 24]) {
        const rides = account({ now, rested }).mis_viajes_y_ofertas.rides.map((ride: { at: string }) => day(ride.at));
        const before = [0, 1].map((days) => day(now - (days * 24 + rested) * 3_600_000));
        expect(rides.slice(0, 2), new Date(now).toISOString()).toEqual(before);
      }
    }
  });
  it('stops before it goes over the money it was given, and does not start without it', async () => {
    const done = await run(says(() => ({ reporte: 'no', accion: 'ninguna' })), 0.16);
    expect(done.asked).toBeGreaterThan(0);
    expect(done.asked).toBeLessThan(reports.length);
    expect(done.costMicroUsd).toBeLessThanOrEqual(160_000);
    await expect(run(says(() => ({ reporte: 'no', accion: 'ninguna' })), 6)).rejects.toThrow('--max-usd');
  });
});
