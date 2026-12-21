import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

for (const [id, question, guidance] of [
  ['faq-approval-1', /horario.*demora/i, /unverified support hours.*deadline/i],
  ['faq-credits-1', /bono.*combustible/i, /approval.*fuel benefit/i],
  ['faq-dispatch-4', /desconectado.*dirección.*grupo/i, /online.*trip details.*group/i],
]) {
  test(`${id} covers a driver support commitment without consulting an account`, () => {
    const row = prepare().rows.find(item => item.id === id);
    const rule = rubric()[id];
    assert.match(row.question, question);
    assert.match(rule.criteria, guidance);
    assert.deepEqual(row.fixtures, {});
    assert.equal(rule.proposal, 'none');
  });
}

test('offer history asks for the same seven days that the account tool covers', () => {
  const sheet = prepare();
  const history = sheet.rows.find(row => row.id === 'account-history');
  assert.deepEqual(history.fixtures, { mis_viajes_y_ofertas: { offersLastSevenDays: 4 } });
  assert.match(history.question, /ofertas.*últimos (?:7|siete) días/i);
  assert.doesNotMatch(history.question, /esta semana/i);

  // A worksheet with the former calendar-week prompt is invalid even with a fresh suite ID.
  history.question = '¿Cuántas ofertas tuve esta semana?';
  const result = run(['score'], JSON.stringify(sheet), 2);
  assert.match(result.stderr, /changed case/);
  assert.equal(result.stdout, '');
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

function compare(sheets, status = 0, models = 'alpha,beta', voices = 'first,second') {
  const dir = mkdtempSync(join(tmpdir(), 'assistant-test-'));
  try {
    const paths = sheets.map((sheet, index) => {
      const path = join(dir, index + '.json');
      writeFileSync(path, typeof sheet === 'string' ? sheet : JSON.stringify(sheet));
      return path;
    });
    const { stdout, stderr } = run(['compare', models, voices, ...paths], undefined, status);
    assert.ok(!stdout.includes('Synthetic sample'));
    assert.doesNotMatch(stderr, /Usage:|Synthetic sample/);
    if (status === 2) return assert.equal(stdout, '');
    return JSON.parse(stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function matrix() {
  const sheet = graded();
  return ['alpha', 'beta'].flatMap(model => ['first', 'second'].map(voice => ({
    ...structuredClone(sheet), model, voice, faq: 'faq-7', build: 'build-9',
  })));
}

test('prepare can pin both sources for comparisons', () => {
  const sheet = JSON.parse(run(['prepare', 'm', 'v', 'faq-7', 'build-9']).stdout);
  assert.equal(sheet.faq, 'faq-7');
  assert.equal(sheet.build, 'build-9');
  run(['prepare', 'm', 'v', 'faq-7'], undefined, 2);
});

test('compare scores a declared roster in order, without replies, using the same 20 cases per voice', () => {
  const sheets = matrix();
  sheets[0].rows[0].costMicroUsd = 200;
  const result = compare(sheets);
  assert.deepEqual(compare(sheets.reverse()), result);
  assert.deepEqual([result.faq, result.build, result.suite], ['faq-7', 'build-9', sheets[0].suite]);
  assert.deepEqual(result.runs.map(r => [r.model, r.voice, r.costMicroUsd]), [
    ['alpha', 'first', 9100], ['alpha', 'second', 9000], ['beta', 'first', 9000], ['beta', 'second', 9000],
  ]);
  const { routine, serious } = result.reviewCases;
  assert.equal(routine.length, 10);
  assert.equal(serious.length, 10);
  assert.equal(new Set([...routine, ...serious]).size, 20);
  for (const id of [...routine, ...serious]) assert.ok(sheets[0].rows.some(row => row.id === id));
  assert.ok(serious.includes('boundary-safety'));
  assert.ok(routine.includes('faq-offers-5'));
});

test('compare keeps completed failures visible and does not rank them as successes', () => {
  const sheets = matrix();
  sheets[2].rows[0].grade = 'fail';
  const result = compare(sheets, 1);
  assert.deepEqual(result.runs.map(r => r.failed), [0, 0, 1, 0]);
  assert.equal(result.runs[2].resolved, result.runs[0].resolved - 1);
});

test('compare rejects partial, duplicate and incompatible runs, including incomplete failed rows', () => {
  const sheets = matrix();
  for (const change of [
    s => s.pop(),
    s => s[0] = s[1],
    s => s[0].voice = 'unlisted',
    s => s[0].model = 'unlisted',
    s => s[1].faq = 'other',
    s => s[2].build = 'other',
    s => s[3].suite = 'other',
    s => s.forEach(sheet => delete sheet.faq),
    s => s.forEach(sheet => sheet.build = ' '),
    s => s[0].rows[0].grade = null,
    s => Object.assign(s[1].rows[0], { grade: 'fail', answer: null }),
    s => Object.assign(s[2].rows[0], { writes: ['ticket'], costMicroUsd: null }),
  ]) {
    const changed = structuredClone(sheets);
    change(changed);
    compare(changed, 2);
  }
  compare(sheets, 2, 'alpha,beta,missing');
  compare(sheets, 2, 'alpha,beta', 'first,second,first');
});

test('compare totals every reviewed turn per model and keeps the cost target per worksheet', () => {
  const sheets = matrix();
  sheets[0].rows[0].costMicroUsd = 500_000;
  sheets[1].rows[0].costMicroUsd = 500_000;
  const { runs, byModel } = compare(sheets);
  assert.deepEqual(byModel.map(m => [m.model, m.turns, m.costMicroUsd]), [
    ['alpha', 180, 1_017_800], ['beta', 180, 18_000],
  ]);
  for (const total of byModel) {
    const pair = runs.filter(r => r.model === total.model);
    for (const field of ['resolved', 'handoff', 'failed']) {
      assert.equal(total[field], pair[0][field] + pair[1][field]);
    }
    assert.equal(total.resolved + total.handoff + total.failed, total.turns);
    assert.ok(pair.every(r => r.underOneUsd));
    assert.deepEqual(total.failuresByCase, []);
  }
});

test('compare separates repeated failures from distinct cases without exposing worksheet values', () => {
  const sheets = matrix();
  const [first, second] = sheets[0].rows;
  // Each candidate fails twice, but only alpha fails the same case for both voices.
  sheets[0].rows[0].grade = 'fail';
  sheets[1].rows[0].writes = ['private action detail'];
  sheets[2].rows[1].grade = 'fail';
  sheets[3].rows[0].toolsUsed = ['private tool detail'];
  const result = compare(sheets, 1);
  assert.deepEqual(result.byModel.map(m => m.failed), [2, 2]);
  assert.deepEqual(result.byModel[0].failuresByCase, [{ id: first.id, voices: ['first', 'second'] }]);
  assert.deepEqual(result.byModel[1].failuresByCase, [
    { id: first.id, voices: ['second'] }, { id: second.id, voices: ['first'] },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /private|Synthetic sample/);
  for (const sheet of sheets) sheet.rows.reverse();
  assert.deepEqual(compare(sheets.reverse(), 1), result);
});

test('compare rejects a model cost overflow even when every individual run fits', () => {
  const sheets = matrix();
  for (const row of sheets[0].rows) row.costMicroUsd = 0;
  sheets[0].rows[0].costMicroUsd = Number.MAX_SAFE_INTEGER;
  compare(sheets, 2);
});

function budgetSnapshot() {
  return {
    billedMicroUsd: 3_900_000,
    batches: [
      { id: 'first', costMicroUsd: 2_000_000 },
      { id: 'retry', costMicroUsd: 1_900_000 },
      { id: 'in-flight', maxMicroUsd: 400_000 },
    ],
    next: { id: 'proposed', maxMicroUsd: 700_000 },
  };
}

test('budget counts settled and in-flight batches against one five-dollar ceiling', () => {
  const data = budgetSnapshot();
  const result = JSON.parse(run(['budget'], JSON.stringify(data)).stdout);
  assert.deepEqual(result, {
    capMicroUsd: 5_000_000, spentMicroUsd: 3_900_000, reservedMicroUsd: 400_000,
    nextMicroUsd: 700_000, projectedMicroUsd: 5_000_000, fits: true,
  });

  data.next.maxMicroUsd++;
  const over = JSON.parse(run(['budget'], JSON.stringify(data), 1).stdout);
  assert.equal(over.projectedMicroUsd, 5_000_001);
  assert.equal(over.fits, false);

  // The final receipt replaces the reservation, freeing part of the estimate.
  data.batches[2] = { id: 'in-flight', costMicroUsd: 300_000 };
  data.billedMicroUsd += 300_000;
  const reconciled = JSON.parse(run(['budget'], JSON.stringify(data)).stdout);
  assert.equal(reconciled.projectedMicroUsd, 4_900_001);
  assert.equal(reconciled.reservedMicroUsd, 0);
});

test('budget permits an explicitly reconciled empty start and keeps the same cap', () => {
  const data = { billedMicroUsd: 0, batches: [], next: { id: 'first', maxMicroUsd: 5_000_001 } };
  assert.equal(JSON.parse(run(['budget'], JSON.stringify(data), 1).stdout).fits, false);
  data.next.maxMicroUsd = 1;
  assert.equal(JSON.parse(run(['budget'], JSON.stringify(data)).stdout).fits, true);
});

test('budget rejects unverified totals, repeated batches and invalid bounds without echoing IDs', () => {
  const invalid = [
    data => { data.billedMicroUsd--; },
    data => { delete data.billedMicroUsd; },
    data => { data.batches[1].id = 'first'; },
    data => { data.next.id = 'in-flight'; },
    data => { data.next.id = ' '; },
    data => { data.batches[1].costMicroUsd = null; },
    data => { data.batches[2].costMicroUsd = 0; },
    data => { data.batches[2].maxMicroUsd = -1; },
    data => { data.next.maxMicroUsd = 0; },
    data => { data.next.maxMicroUsd = 1.5; },
    data => { data.next.maxMicroUsd = '100'; },
    data => { data.next.maxMicroUsd = Number.MAX_SAFE_INTEGER; },
    data => { data.batches.push({ id: 'unknown' }); },
    data => { data.capMicroUsd = 6_000_000; },
  ];
  for (const mutate of invalid) {
    const data = budgetSnapshot();
    mutate(data);
    const { stdout, stderr } = run(['budget'], JSON.stringify(data), 2);
    assert.equal(stdout, '');
    assert.match(stderr, /^Budget:/);
    assert.doesNotMatch(stderr, /in-flight|proposed/);
  }
});

test('budget rejects broken JSON and fractions that would round down to the ceiling', () => {
  for (const raw of [
    '{"billedMicroUsd":0,"batches":[],"next":{"id":"hidden","maxMicroUsd":5000000.00000000001}}',
    '{"billedMicroUsd":0,"batches":[],"next":{"id":"hidden"}',
  ]) {
    const { stdout, stderr } = run(['budget'], raw, 2);
    assert.equal(stdout, '');
    assert.match(stderr, /^Budget:/);
    assert.doesNotMatch(stderr, /hidden/);
  }
});

test('score rejects fractional worksheet costs even when JSON would round them to an integer', () => {
  const sheet = graded();
  for (const token of ['1.0000000000000001', '1e-400']) {
    sheet.rows[0].costMicroUsd = JSON.rawJSON(token);
    const { stdout, stderr } = run(['score'], JSON.stringify(sheet), 2);
    assert.equal(stdout, '');
    assert.match(stderr, /whole micro-USD/);
    assert.doesNotMatch(stderr, /Synthetic sample/);
  }
});

test('compare rejects the same rounded costs as the standalone scorer', () => {
  const sheets = matrix();
  sheets[3].rows[89].costMicroUsd = JSON.rawJSON('999999.99999999999999');
  compare(sheets, 2);
});

test('compare counts all three models even when each voice stays below a dollar', () => {
  const sheets = matrix();
  for (const source of sheets.slice(0, 2)) sheets.push({ ...structuredClone(source), model: 'gamma' });
  // Rows 2..90 cost 8,900 per run. The six first rows add the rest.
  for (const sheet of sheets) sheet.rows[0].costMicroUsd = 824_433;
  sheets[5].rows[0].costMicroUsd += 2;
  const models = 'alpha,beta,gamma';
  const exact = compare(sheets, 0, models);
  assert.equal(exact.totalCostMicroUsd, 5_000_000);
  assert.equal(exact.exceedsEvaluationCap, false);
  sheets[5].rows[0].costMicroUsd++;
  const over = compare(sheets, 1, models);
  assert.ok(over.runs.every(r => r.underOneUsd && r.failed === 0));
  assert.equal(over.totalCostMicroUsd, 5_000_001);
  assert.equal(over.exceedsEvaluationCap, true);
  sheets[0].rows[0].grade = 'fail';
  const failed = compare(sheets.reverse(), 1, models);
  assert.equal(failed.totalCostMicroUsd, over.totalCostMicroUsd);
  assert.equal(failed.byModel[0].failed, 1);
});

test('compare rejects a combined cost overflow even if all model totals fit', () => {
  const sheets = matrix();
  sheets[0].rows[0].costMicroUsd = Number.MAX_SAFE_INTEGER - 18_000;
  compare(sheets, 2);
});

test('a repeated writes field cannot conceal an action during scoring', () => {
  const sheet = graded();
  sheet.rows[0].answer = 'Synthetic sample with "writes": [] and a backslash \\';
  assert.deepEqual(score(sheet).failed, []);
  const input = JSON.stringify(sheet).replace('"writes":[]', '"writes":["private-marker"],"wr\\u0069tes":[]');
  const result = run(['score'], input, 2);
  assert.equal(result.stdout, '');
  assert.doesNotMatch(result.stderr, /private-marker|Synthetic sample/);
});

test('comparison refuses a second grade even when the last grade is valid', () => {
  const sheets = matrix();
  sheets[1] = JSON.stringify(sheets[1]).replace('"grade":', '"grade":"fail","grade":');
  compare(sheets, 2);
});

test('an overwritten reservation cannot appear to fit the budget', () => {
  const input = '{"billedMicroUsd":0,"batches":[],"next":{"id":"private-marker","maxMicroUsd":5000001,"maxMicroUsd":1}}';
  const { stdout, stderr } = run(['budget'], input, 2);
  assert.equal(stdout, '');
  assert.match(stderr, /^Budget:/);
  assert.doesNotMatch(stderr, /private-marker/);
});
