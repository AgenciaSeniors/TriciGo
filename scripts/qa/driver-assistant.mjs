// Offline only. See docs/qa/driver-assistant.md for the trace and grading contract.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { cases } from './driver-assistant-cases.mjs';

const capMicroUsd = 5_000_000;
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

// Validate the entire input before the first request. In particular, a row beyond
// the spending limit must still be blank, never a result from an earlier capture.
export function checkFreshRows(sheet, full = false) {
  const reason = 'Prepare a fresh worksheet for this evaluation.';
  const { model, voice, faq, build, rows } = sheet ?? {};
  check(Array.isArray(rows) && rows.length > 0, reason);
  const expected = prepare(model, voice);
  if (full) {
    check(nonempty(faq) && nonempty(build) && rows.length === cases.length, reason);
    check(isDeepStrictEqual({ ...sheet, rows: [] }, { ...expected, faq, build, rows: [] }), reason);
  } else if (sheet.suite !== undefined) {
    check(sheet.suite === suite, reason);
  }
  const remaining = new Map(expected.rows.map(row => [row.id, row]));
  for (const row of rows) {
    const blank = remaining.get(row?.id);
    // The engine unit tests also inject individual original rubric cases in memory.
    const fixture = !full && sheet.suite === undefined && isDeepStrictEqual(row, byId.get(row?.id));
    check(blank && (fixture || isDeepStrictEqual(row, blank)), reason);
    remaining.delete(row.id);
  }
}

export function readBlankSheet(input) {
  const sheet = parseEvidence(input, 'Worksheet');
  checkFreshRows(sheet, true);
  return sheet;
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

function parseEvidence(input, kind) {
  let retained = 0;
  const data = JSON.parse(input, (key, value, context) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) retained += Object.keys(value).length;
    // Validate the token before a rounded number can pass Number.isSafeInteger. Node 20 does not give
    // the token: there only the rounded number is checked, so score a paid run with Node 22 or later.
    if (typeof value === 'number' && (kind === 'Budget' || key === 'costMicroUsd')) {
      check(/^\d+$/.test(context?.source ?? String(value)), `${kind}: use whole micro-USD.`);
    }
    return value;
  });

  // JSON.parse keeps the last value for a repeated key. Each colon outside
  // strings in valid JSON represents one original field, including nested
  // and escaped keys. Reusing a name in separate rows loses no fields.
  let quoted = false;
  let fields = 0;
  for (let i = 0; i < input.length; i++) {
    if (input[i] === '\\') i++;
    else if (input[i] === '"') quoted = !quoted;
    else if (!quoted && input[i] === ':') fields++;
  }
  check(fields === retained, `${kind}: repeated field. Use the original capture.`);
  return data;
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
    const sheet = parseEvidence(readFileSync(path, 'utf8'), 'Worksheet');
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
  const totalCostMicroUsd = byModel.reduce((sum, model) => sum + model.costMicroUsd, 0);
  check(Number.isSafeInteger(totalCostMicroUsd), 'Comparison cost overflow.');
  const exceedsEvaluationCap = totalCostMicroUsd > capMicroUsd;
  if (exceedsEvaluationCap || byModel.some(total => total.failed)) process.exitCode = 1;
  return { suite, faq, build, casesPerRun: cases.length, runs: ordered, byModel, totalCostMicroUsd, exceedsEvaluationCap, reviewCases };
}

// A single snapshot covers the evaluation, including other sessions and retries.
// This checks a coordinator's arithmetic. It cannot reserve funds or verify receipts.
function budget(input) {
  const snapshot = parseEvidence(input, 'Budget');
  const hasFields = (value, ...keys) => value !== null && typeof value === 'object'
    && !Array.isArray(value) && Object.keys(value).length === keys.length
    && keys.every(key => Object.hasOwn(value, key));
  check(hasFields(snapshot, 'billedMicroUsd', 'batches', 'next') && Array.isArray(snapshot.batches),
    'Budget: provide a billed total, all batches and the next request.');

  const seen = new Set();
  function amount(batch, field) {
    check(hasFields(batch, 'id', field), 'Budget: provide one amount per batch.');
    const { id } = batch;
    check(nonempty(id) && id === id.trim() && !seen.has(id), 'Budget: missing or repeated batch ID.');
    seen.add(id);
    const value = batch[field];
    check(Number.isSafeInteger(value) && value >= (field === 'costMicroUsd' ? 0 : 1),
      'Budget: invalid batch cost or upper bound.');
    return value;
  }

  const { billedMicroUsd, batches, next } = snapshot;
  let spentMicroUsd = 0;
  let reservedMicroUsd = 0;
  for (const batch of batches) {
    if (hasFields(batch, 'id', 'costMicroUsd')) spentMicroUsd += amount(batch, 'costMicroUsd');
    else reservedMicroUsd += amount(batch, 'maxMicroUsd');
  }
  check(spentMicroUsd === billedMicroUsd, 'Budget: reconcile settled batches with the billed total.');
  const nextMicroUsd = amount(next, 'maxMicroUsd');
  const projectedMicroUsd = spentMicroUsd + reservedMicroUsd + nextMicroUsd;
  check(Number.isSafeInteger(projectedMicroUsd), 'Budget: total cost overflow.');
  const fits = projectedMicroUsd <= capMicroUsd;
  if (!fits) process.exitCode = 1;
  return { capMicroUsd, spentMicroUsd, reservedMicroUsd, nextMicroUsd, projectedMicroUsd, fits };
}

function run([command, ...args]) {
  if (command === 'check-input' && !args.length) {
    const sheet = readBlankSheet(readFileSync(0, 'utf8'));
    return { blank: true, cases: sheet.rows.length };
  }
  if (command === 'budget' && !args.length) return budget(readFileSync(0, 'utf8'));
  if (command === 'prepare' && [2, 4].includes(args.length)) return prepare(...args);
  if (command === 'compare' && args.length >= 2) return compare(...args);
  if (command === 'rubric' && !args.length) {
    return Object.fromEntries(cases.map(({ id, criteria, proposal }) => [id, { criteria, proposal }]));
  }
  if (command === 'score' && !args.length) {
    const result = score(parseEvidence(readFileSync(0, 'utf8'), 'Worksheet'));
    if (result.failed.length || result.pending.length) process.exitCode = 1;
    return result;
  }
  throw new Error('Usage: node scripts/qa/driver-assistant.mjs prepare MODEL VOICE [FAQ BUILD] | check-input < sheet.json | rubric | score < sheet.json | compare MODELS VOICES SHEET... | budget < snapshot.json');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    console.log(JSON.stringify(run(process.argv.slice(2)), null, 2));
  } catch (error) {
    const invalid = process.argv[2] === 'budget' ? 'Budget: invalid JSON snapshot.' : 'Invalid JSON worksheet.';
    console.error(error instanceof SyntaxError ? invalid : error.message);
    process.exitCode = 2;
  }
}
