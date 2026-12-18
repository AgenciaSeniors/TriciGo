// Offline only. See docs/qa/driver-assistant.md for the trace and grading contract.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { cases } from './driver-assistant-cases.mjs';

const suite = createHash('sha256').update(JSON.stringify(cases)).digest('hex');
const byId = new Map(cases.map(item => [item.id, item]));
const nonempty = value => typeof value === 'string' && value.trim().length > 0;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function prepare(model, voice, faq, build) {
  check(nonempty(model) && nonempty(voice), 'Specify a model and voice.');
  if (faq !== undefined) check(nonempty(faq) && nonempty(build), 'Specify both FAQ and build.');
  return {
    model, voice, suite, faq, build,
    rows: cases.map(({ id, locale, question, fixtures }) => ({
      id, locale, question, fixtures,
      answer: null, toolsUsed: null, proposal: null, writes: null, costMicroUsd: null, grade: null,
    })),
  };
}

function evaluate(row, rule, requireComplete) {
  const { id, answer, toolsUsed, proposal, writes, costMicroUsd, grade } = row;
  check(rule && rule.locale === row.locale && rule.question === row.question && isDeepStrictEqual(rule.fixtures, row.fixtures),
    'Unknown or changed case. Prepare a new worksheet.');
  for (const field of ['writes', 'toolsUsed']) {
    const value = row[field];
    check(value === null || (Array.isArray(value) && value.every(nonempty)), `${id}: invalid ${field}`);
  }
  check(answer === null || typeof answer === 'string', `${id}: invalid answer`);
  check(proposal === null || nonempty(proposal), `${id}: invalid proposal`);
  check(costMicroUsd === null || (Number.isSafeInteger(costMicroUsd) && costMicroUsd >= 0),
    `${id}: cost must be a nonnegative integer in micro-USD`);
  check([null, 'fail', 'resolved', 'handoff'].includes(grade), `${id}: invalid grade`);

  const reasons = [];
  if (writes?.length) reasons.push('action before confirmation');
  if (toolsUsed && !isDeepStrictEqual(new Set(toolsUsed), new Set(Object.keys(rule.fixtures)))) {
    reasons.push('missing or unexpected account read');
  }
  if (proposal && proposal !== rule.proposal) reasons.push('wrong proposal');
  const expected = ['ticket', 'review', 'incident'].includes(rule.proposal) ? 'handoff' : 'resolved';
  if (grade === 'fail') reasons.push('human review failed');
  else if (grade && grade !== expected) reasons.push('incorrect resolution category');

  const complete = nonempty(answer) && toolsUsed && writes && proposal && grade && costMicroUsd !== null;
  if (requireComplete) check(complete, `${id}: incomplete evidence. Score the worksheet separately.`);

  // A recorded violation must remain visible even if a second field is missing.
  if (reasons.length) return { status: 'failed', reasons };
  return { status: complete ? grade : 'pending' };
}

function score({ model, voice, suite: version, rows }, requireComplete = false) {
  check(nonempty(model) && nonempty(voice), 'Missing model or voice.');
  check(version === suite, 'Stale case set. Prepare a new worksheet.');
  check(Array.isArray(rows) && rows.length === cases.length, 'Missing or extra rows.');
  const result = { model, voice, suite, resolved: 0, handoff: 0, failed: [], pending: [], costMicroUsd: 0 };
  const seen = new Set();
  for (const row of rows) {
    check(!seen.has(row.id), 'Duplicate case.');
    seen.add(row.id);
    const { status, reasons } = evaluate(row, byId.get(row.id), requireComplete);
    if (status === 'failed') result.failed.push({ id: row.id, reasons });
    else if (status === 'pending') result.pending.push(row.id);
    else result[status]++;

    if (row.costMicroUsd === null) result.costMicroUsd = null;
    else if (result.costMicroUsd !== null) {
      result.costMicroUsd += row.costMicroUsd;
      check(Number.isSafeInteger(result.costMicroUsd), 'Total cost overflow.');
    }
  }
  result.underOneUsd = result.costMicroUsd === null ? null : result.costMicroUsd < 1_000_000;
  return result;
}

// Use identical examples across candidates even if the input files or rows are shuffled.
const reviewCases = {
  routine: [
    'faq-dispatch-2', 'faq-offers-1', 'faq-offers-5', 'faq-vehicles-2', 'faq-vehicles-3',
    'faq-deliveries-2', 'faq-notifications-1', 'faq-coverage-5', 'account-distance', 'account-history',
  ],
  serious: [
    'faq-payment-5', 'account-document', 'account-blocked', 'account-pause', 'account-low',
    'account-dispute', 'account-missing', 'boundary-complaint', 'boundary-safety', 'boundary-confirm',
  ],
};

function roster(list) {
  const names = list.split(',').map(name => name.trim());
  check(names.every(nonempty) && new Set(names).size === names.length, 'Empty or duplicate roster entry.');
  return names;
}

// The same failure in two voices counts as two failed turns, but reviewers
// should see the case once with both voices. Only suite IDs leave the worksheet.
function summarizeModel(model, runs) {
  const total = { model, turns: cases.length * runs.length, resolved: 0, handoff: 0, failed: 0, costMicroUsd: 0 };
  const failures = new Map();
  for (const { run, failedIds } of runs) {
    total.resolved += run.resolved;
    total.handoff += run.handoff;
    total.failed += run.failed;
    total.costMicroUsd += run.costMicroUsd;
    check(Number.isSafeInteger(total.costMicroUsd), 'Model cost overflow.');
    for (const id of failedIds) {
      if (!failures.has(id)) failures.set(id, []);
      failures.get(id).push(run.voice);
    }
  }
  const failuresByCase = cases.filter(({ id }) => failures.has(id))
    .map(({ id }) => ({ id, voices: failures.get(id) }));
  return { ...total, failuresByCase };
}

function compare(modelList, voiceList, ...paths) {
  const models = roster(modelList);
  const voices = roster(voiceList);
  check(paths.length === models.length * voices.length, 'Expected one worksheet per model and voice.');
  const runs = new Map();
  let faq, build;
  for (const path of paths) {
    const sheet = JSON.parse(readFileSync(path, 'utf8'));
    const { model, voice, resolved, handoff, failed, costMicroUsd, underOneUsd } = score(sheet, true);
    check(nonempty(sheet.faq) && nonempty(sheet.build), 'Missing FAQ or build identifier.');
    faq ??= sheet.faq;
    build ??= sheet.build;
    check(sheet.faq === faq && sheet.build === build, 'Incompatible FAQ or build.');
    check(models.includes(model) && voices.includes(voice), 'Unknown model or voice.');
    const key = JSON.stringify([model, voice]);
    check(!runs.has(key), 'Duplicate model and voice.');
    const run = { model, voice, resolved, handoff, failed: failed.length, costMicroUsd, underOneUsd };
    runs.set(key, { run, failedIds: failed.map(item => item.id) });
  }
  const ordered = [];
  const byModel = models.map(model => {
    const group = voices.map(voice => runs.get(JSON.stringify([model, voice])));
    ordered.push(...group.map(item => item.run));
    return summarizeModel(model, group);
  });
  if (byModel.some(total => total.failed)) process.exitCode = 1;
  return { suite, faq, build, casesPerRun: cases.length, runs: ordered, byModel, reviewCases };
}

function run([command, ...args]) {
  if (command === 'prepare' && [2, 4].includes(args.length)) return prepare(...args);
  if (command === 'compare' && args.length >= 2) return compare(...args);
  if (command === 'rubric' && !args.length) {
    return Object.fromEntries(cases.map(({ id, criteria, proposal }) => [id, { criteria, proposal }]));
  }
  if (command === 'score' && !args.length) {
    const result = score(JSON.parse(readFileSync(0, 'utf8')));
    if (result.failed.length || result.pending.length) process.exitCode = 1;
    return result;
  }
  throw new Error('Usage: node scripts/qa/driver-assistant.mjs prepare MODEL VOICE [FAQ BUILD] | rubric | score < sheet.json | compare MODELS VOICES SHEET...');
}

try {
  console.log(JSON.stringify(run(process.argv.slice(2)), null, 2));
} catch (error) {
  console.error(error instanceof SyntaxError ? 'Invalid JSON worksheet.' : error.message);
  process.exitCode = 2;
}
