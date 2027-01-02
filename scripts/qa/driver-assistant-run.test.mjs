// Synthetic worksheets only. No credentials or network required.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runSheet } from './driver-assistant-run.mjs';

const cli = fileURLToPath(new URL('./driver-assistant.mjs', import.meta.url));
const command = (args, input) => spawnSync(process.execPath, [cli, ...args], { input, encoding: 'utf8' });
const prepared = command(['prepare', 'qwen3.6-35b-a3b', 'pancho', 'faq-test', 'build-test']);
assert.equal(prepared.status, 0);
const fresh = () => JSON.parse(prepared.stdout);
const faqs = [{ topic: 'support', question_es: '¿Ayuda?', answer_es: 'Soporte.' }];
const previous = {
  answer: 'Old synthetic answer', toolsUsed: [], writes: [], costMicroUsd: 40, proposal: 'none', grade: 'resolved',
};

test('a stale last row prevents the first request, even when the budget would skip it', async () => {
  for (const maxUsd of [1, 0.000001]) {
    const sheet = fresh();
    sheet.rows = [sheet.rows[0], { ...sheet.rows.at(-1), ...previous }];
    let calls = 0;
    const complete = async () => {
      calls++;
      return { content: '', inputTokens: 10, outputTokens: 10, toolCalls: [] };
    };
    await assert.rejects(runSheet(sheet, { faqs, maxUsd, complete }), /fresh worksheet/);
    assert.equal(calls, 0);
  }
});

test('a grade alone cannot be applied to a replacement answer', async () => {
  const sheet = fresh();
  sheet.rows = [{ ...sheet.rows[0], grade: 'resolved' }];
  await assert.rejects(runSheet(sheet, { faqs, maxUsd: 0.000001 }), /fresh worksheet/);
});

test('a fresh sheet stays pending when no turn fits, in all four voices', async () => {
  for (const voice of ['pancho', 'yani', 'rafa', 'mariela']) {
    const sheet = { ...fresh(), voice };
    const untouched = structuredClone(sheet);
    const result = await runSheet(sheet, { faqs, maxUsd: 0.000001 });
    assert.deepEqual(result, untouched);
    assert.deepEqual(sheet, untouched);
  }
});

test('offline input check accepts reordered rows without exposing prompts or fixtures', () => {
  const sheet = fresh();
  sheet.rows.reverse();
  const result = command(['check-input'], JSON.stringify(sheet));
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { blank: true, cases: 90 });
});

test('offline input check rejects incomplete, altered, reused or ambiguous evidence', () => {
  for (const change of [
    sheet => { sheet.rows.pop(); },
    sheet => { sheet.rows[1] = sheet.rows[0]; },
    sheet => { sheet.rows[0].question = 'private-marker'; },
    sheet => { sheet.rows[0].fixtures = { value: 'private-marker' }; },
    sheet => { sheet.rows[0].locale = 'xx'; },
    sheet => { sheet.rows[0].costMicroUsd = 0; },
    sheet => { sheet.rows[0].writes = []; },
    sheet => { sheet.rows[0].toolsUsed = []; },
    sheet => { sheet.rows[0].answer = 'private-marker'; },
    sheet => { sheet.rows[0].outcome = 'ok'; },
    sheet => { sheet.rows[0].proposal = 'none'; },
    sheet => { sheet.rows[0].grade = 'resolved'; },
    sheet => { sheet.suite = 'stale'; },
    sheet => { delete sheet.faq; },
    sheet => { sheet.build = ' '; },
  ]) {
    const sheet = fresh();
    change(sheet);
    const result = command(['check-input'], JSON.stringify(sheet));
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /fresh worksheet/);
    assert.doesNotMatch(result.stderr, /private-marker/);
  }
  const duplicate = prepared.stdout.replace('"grade": null', '"grade": "resolved", "grade": null');
  const result = command(['check-input'], duplicate);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /repeated field/);
});

test('an interrupted capture cannot be mistaken for a new blank run', async () => {
  const sheet = fresh();
  const untouched = structuredClone(sheet);
  let calls = 0;
  const complete = async () => {
    calls++;
    return {
      content: '', inputTokens: 100, outputTokens: 30,
      toolCalls: [{ id: 'reply', name: 'responder', arguments: JSON.stringify({ frases: ['explica'], accion: 'ninguna' }) }],
    };
  };
  const { RESERVE_MICRO_USD } = await import('../../supabase/functions/driver-assistant/provider.ts');
  const maxUsd = RESERVE_MICRO_USD / 1_000_000;
  const result = await runSheet(sheet, { faqs, complete, maxUsd });
  assert.equal(calls, 1);
  assert.equal(result.rows[0].grade, null);
  assert.ok(result.rows[0].costMicroUsd > 0);
  assert.deepEqual(result.rows.slice(1), untouched.rows.slice(1));
  assert.deepEqual(sheet, untouched);
  await assert.rejects(runSheet(result, { faqs, complete, maxUsd }), /fresh worksheet/);
  assert.equal(calls, 1);
  const score = command(['score'], JSON.stringify(result));
  assert.equal(score.status, 1);
  assert.equal(JSON.parse(score.stdout).pending.length, 90);
});

test('a model name outside the provider list cannot start a capture', async () => {
  const sheet = { ...fresh(), model: 'constructor' };
  await assert.rejects(runSheet(sheet, { faqs, maxUsd: 0.000001 }), /Unknown model/);
});
