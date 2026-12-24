import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { cases } from '../../../scripts/qa/driver-assistant-cases.mjs';
import { runSheet } from '../../../scripts/qa/driver-assistant-run.mjs';
import type { CompletionRequest } from './provider.ts';

const cli = (args: string[], input = '') => {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('../../../scripts/qa/driver-assistant.mjs', import.meta.url)), ...args], { input, encoding: 'utf8' });
  return { code: run.status, out: JSON.parse(run.stdout) };
};
const FAQS = [{ topic: 'saldo', question_es: '¿Saldo?', answer_es: 'Paga la comisión.', question_en: 'Balance?', answer_en: 'It pays the commission.', question_pt: 'Saldo?', answer_pt: 'Paga a comissão.' }];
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
