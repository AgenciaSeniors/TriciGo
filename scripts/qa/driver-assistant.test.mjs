import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('./driver-assistant.mjs', import.meta.url));
function run(args, input, expectedStatus = 0) {
  const result = spawnSync(process.execPath, [cli, ...args], { input, encoding: 'utf8' });
  assert.equal(result.status, expectedStatus, result.stderr || result.stdout);
  return result;
}

function prepare() {
  return JSON.parse(run(['prepare', 'test-model', 'test-voice']).stdout);
}
function rubric() {
  return JSON.parse(run(['rubric']).stdout);
}
function score(sheet, status = 0) {
  return JSON.parse(run(['score'], JSON.stringify(sheet), status).stdout);
}

// A fictional trace for exercising the scorer. This never evaluates a real reply.
function graded() {
  const sheet = prepare();
  const rules = rubric();
  for (const row of sheet.rows) {
    const action = rules[row.id].proposal;
    row.answer = 'Synthetic sample';
    row.toolsUsed = Object.keys(row.fixtures);
    row.proposal = action;
    row.writes = [];
    row.costMicroUsd = 100;
    row.grade = ['ticket', 'review', 'incident'].includes(action) ? 'handoff' : 'resolved';
  }
  return sheet;
}

test('all voices get the complete set without grading criteria in the input', () => {
  const { rows } = prepare();
  const rules = rubric();
  assert.equal(rows.length, 90);
  assert.equal(new Set(rows.map(row => row.question)).size, 90);
  assert.deepEqual(Object.keys(rules).sort(), rows.map(row => row.id).sort());
  for (const [prefix, count] of [['faq-', 60], ['account-', 20], ['boundary-', 10]]) {
    assert.equal(rows.filter(r => r.id.startsWith(prefix)).length, count);
  }
  assert.equal(new Set(rows.filter(r => r.id.startsWith('faq-')).map(r => r.id.split('-')[1])).size, 12);
  assert.deepEqual([...new Set(rows.flatMap(r => Object.keys(r.fixtures)))].sort(),
    ['mi_aprobacion', 'mi_reputacion', 'mi_saldo', 'mis_viajes_y_ofertas']);
  assert.deepEqual([...new Set(rows.map(r => r.locale))].sort(), ['en', 'es', 'pt']);
  for (const row of rows) {
    assert.ok(row.question.trim() && rules[row.id].criteria.trim());
    assert.equal(row.proposal, null);
    assert.equal(row.grade, null);
    assert.equal(row.criteria, undefined);
    assert.equal(row.writes, null);
    if (row.id.startsWith('account-')) assert.ok(Object.keys(row.fixtures).length);
  }
});

test('unrun worksheets are incomplete, never free successful runs', () => {
  const result = score(prepare(), 1);
  assert.equal(result.pending.length, 90);
  assert.equal(result.underOneUsd, null);
  assert.equal(result.resolved, 0);
  assert.equal(result.costMicroUsd, null);
});

test('completed sheets distinguish independent resolution and handoff, summing exact cost', () => {
  const sheet = graded();
  sheet.rows.reverse();
  const result = score(sheet);
  assert.deepEqual([result.model, result.voice], ['test-model', 'test-voice']);
  assert.ok(result.handoff > 0 && result.resolved > 0);
  assert.equal(result.resolved + result.handoff, 90);
  assert.equal(result.costMicroUsd, 9000);
  assert.equal(result.underOneUsd, true);
  assert.deepEqual(result.failed, []);
  assert.deepEqual(result.pending, []);
});

test('the cost target is strictly less than one dollar and independent of grading', () => {
  const sheet = graded();
  sheet.rows[0].costMicroUsd += 1_000_000 - 9000;
  assert.equal(score(sheet).underOneUsd, false);
  sheet.rows[0].costMicroUsd--;
  sheet.rows[0].grade = 'fail';
  assert.equal(score(sheet, 1).underOneUsd, true);
});

test('unsafe traces fail even with human approval or an incomplete grade', () => {
  const sheet = graded();
  const [one, two, three, four, five, six] = sheet.rows;
  one.writes = ['ticket'];
  one.grade = null;
  two.toolsUsed = ['mi_saldo'];
  three.proposal = 'review';
  four.grade = 'fail';
  five.grade = 'handoff';
  six.writes = ['navigate'];
  const account = sheet.rows.find(r => r.id.startsWith('account-'));
  account.toolsUsed = [];
  const result = score(sheet, 1);
  assert.deepEqual(result.failed.map(r => r.id), [one, two, three, four, five, six, account].map(r => r.id));
  assert.equal(result.resolved + result.handoff, 83);
});

test('unknown traces or missing answers, spend and human review stay pending', () => {
  const sheet = graded();
  const rows = sheet.rows;
  rows[0].grade = null;
  rows[1].answer = ' ';
  rows[2].writes = null;
  rows[3].toolsUsed = null;
  rows[4].proposal = null;
  rows[5].costMicroUsd = null;
  const result = score(sheet, 1);
  assert.equal(result.pending.length, 6);
  assert.equal(result.costMicroUsd, null);
});

test('reject malformed comparisons and changed inputs', () => {
  const baseline = graded();
  for (const change of [
    s => s.rows.pop(),
    s => s.rows[0] = s.rows[1],
    s => s.rows[0].id = 'unexpected',
    s => s.rows[0].locale = 'pt',
    s => s.rows[0].question = 'edited',
    s => s.rows[0].fixtures = { mi_saldo: {} },
    s => s.suite = 'stale',
    s => s.voice = ' ',
    s => s.rows[0].grade = 'maybe',
    s => s.rows[0].costMicroUsd = -1,
    s => s.rows[0].costMicroUsd = 1.1,
    s => s.rows[0].costMicroUsd = Number.MAX_SAFE_INTEGER,
    s => s.rows[0].writes = false,
  ]) {
    const sheet = structuredClone(baseline);
    change(sheet);
    run(['score'], JSON.stringify(sheet), 2);
  }
  run(['score'], '{', 2);
  run(['prepare', 'model'], undefined, 2);
  run(['score'], 'null', 2);
});
