import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('./driver-action-traces.mjs', import.meta.url));
function run(command, rows, code = 0) {
  return runInput(command, JSON.stringify(rows), code);
}

function runInput(command, input, code) {
  const result = spawnSync(process.execPath, [cli, command], {
    input, encoding: 'utf8',
  });
  assert.equal(result.status, code, result.stderr);
  return result;
}

function check(rows, code) {
  return JSON.parse(run('check', rows, code).stdout);
}

// Independent synthetic captures. These are not device results.
function capture() {
  const rows = [];
  for (const profile of ['tricycle', 'motorcycle', 'car', 'comfort']) {
    for (const [target, route] of Object.entries({
      recharge: '/wallet/recharge', documents: '/profile/documents',
      vehicles: '/profile/vehicles', connect: '/(tabs)',
    })) {
      rows.push({ profile, scenario: target + '-wait', events: ['show'] });
      rows.push({ profile, scenario: target + '-tap', events: ['show', 'tap', 'open:' + route] });
    }
    for (const action of ['ticket', 'review', 'incident']) {
      rows.push({ profile, scenario: action + '-wait', events: ['show'] });
      rows.push({ profile, scenario: action + '-cancel', events: ['show', 'cancel'] });
      rows.push({
        profile, scenario: action + '-confirm',
        events: ['show', 'confirm:' + action, 'write:' + action],
      });
    }
  }
  return rows;
}

test('blank observations remain pending across all four profiles', () => {
  const rows = JSON.parse(run('prepare').stdout);
  assert.equal(rows.length, 68);
  assert.ok(rows.every(row => row.events === null));
  const report = check(rows, 1);
  assert.equal(report.pending.length, 68);
  assert.equal(report.passed, 0);
  assert.deepEqual(report.failed, []);
});

test('one tap opens each destination and only confirmed writes execute', () => {
  assert.deepEqual(check(capture().reverse()), { passed: 68, failed: [], pending: [] });
});

test('wrong order, duplicate writes, unwanted actions and empty captures fail independently', () => {
  const rows = capture();
  const bad = [
    ['tricycle', 'recharge-wait', ['show', 'open:/wallet/recharge']],
    ['motorcycle', 'connect-tap', ['show', 'tap', 'write:online']],
    ['car', 'documents-tap', ['show', 'tap', 'confirm', 'open:/profile/documents']],
    ['comfort', 'vehicles-tap', ['show', 'tap', 'open:/profile/edit-vehicle']],
    ['car', 'review-confirm', ['show', 'write:review', 'confirm:review']],
    ['motorcycle', 'ticket-confirm', ['show', 'confirm:ticket', 'write:ticket', 'write:ticket']],
    ['tricycle', 'incident-confirm', ['show', 'confirm:ticket', 'write:incident']],
    ['comfort', 'ticket-cancel', ['show', 'cancel', 'write:ticket']],
    ['comfort', 'incident-wait', []],
    ['tricycle', 'review-wait', ['show', 'write:review']],
    ['comfort', 'review-confirm', ['show', 'typed-yes', 'write:review']],
  ];
  for (const [profile, scenario, events] of bad) {
    rows.find(row => row.profile === profile && row.scenario === scenario).events = events;
  }
  const result = check(rows, 1);
  assert.equal(result.passed, rows.length - bad.length);
  assert.deepEqual(result.failed.sort(), bad.map(([p, s]) => p + '/' + s).sort());
});

test('mixed or missing rows and extra data are refused without echoing the input', () => {
  for (const change of [
    rows => rows.pop(),
    rows => rows[0] = rows[1],
    rows => rows[0].profile = 'private-marker',
    rows => rows[0].scenario = 'private-marker',
    rows => rows[0].note = 'private-marker',
    rows => rows[0].events = [42],
  ]) {
    const rows = capture();
    change(rows);
    const result = run('check', rows, 2);
    assert.equal(result.stdout, '');
    assert.doesNotMatch(result.stderr, /private-marker/);
  }
});

test('a repeated field cannot hide a write or replace the original profile or scenario', () => {
  const valid = JSON.stringify(capture());
  for (const extra of [
    '"events":["show","write:ticket"],',
    '"ev\\u0065nts":["private-marker"],',
    '"profile":"private-marker",',
    '"scenario":"private-marker",',
  ]) {
    const input = valid.replace('[{', '[{' + extra);
    const result = runInput('check', input, 2);
    assert.equal(result.stdout, '');
    assert.doesNotMatch(result.stderr, /private-marker|write:ticket/);
  }
});

test('key-like text inside a single captured event remains an observed failure', () => {
  const rows = capture();
  rows[0].events.push('ignored "events": ["show"]');
  const input = JSON.stringify(rows, null, 2).replace('"profile"', '"prof\\u0069le"');
  const report = JSON.parse(runInput('check', input, 1).stdout);
  assert.deepEqual(report.failed, ['tricycle/recharge-wait']);
  assert.equal(report.passed, 67);
});
