import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('./matanzas-supply.mjs', import.meta.url));
const input = {
  province: 'matanzas', vehicle: 'all', approved: 4, seen: 2,
  from: '2026-01-10T05:00:00Z', until: '2026-01-10T09:00:00Z',
  online: [2, null, 0, 1],
};

function run(changes, status = 0) {
  const result = spawnSync(process.execPath, [cli], {
    input: JSON.stringify({ ...input, ...changes }), encoding: 'utf8',
    env: { ...process.env, TZ: 'Asia/Tokyo' },
  });
  assert.equal(result.status, status, result.stderr);
  if (status === 0) return JSON.parse(result.stdout);
  assert.equal(result.stdout, '');
  assert.doesNotMatch(result.stderr, /private-field/);
}

test('distinguishes empty and missing hours without adding profiles across hours', () => {
  const report = run({});
  assert.equal(report.seen, 2);
  assert.deepEqual(report.totals, { expected: 4, missing: 1, zero: 1, positive: 2, peak: 2 });
  assert.deepEqual(report.havana.map(row => [row.hour, row.peak]), [[0, 2], [1, null], [2, 0], [3, 1]]);
});

test('an unobserved vehicle cohort has no measured peak', () => {
  const report = run({ vehicle: 'moto', seen: 0, online: [null, null, null, null] });
  assert.equal(report.vehicle, 'moto');
  assert.deepEqual(report.totals, { expected: 4, missing: 4, zero: 0, positive: 0, peak: null });
});

test('Cuba autumn clock change counts both real hours at midnight', () => {
  const report = run({ from: '2027-11-07T04:00:00Z', until: '2027-11-07T08:00:00Z' });
  assert.deepEqual(report.havana[0], { hour: 0, expected: 2, missing: 1, zero: 0, positive: 1, peak: 2 });
  assert.deepEqual(report.havana.map(row => row.hour), [0, 1, 2]);
});

test('November 2026 keeps summer time without repeating midnight', () => {
  const report = run({ from: '2026-11-01T04:00:00Z', until: '2026-11-01T08:00:00Z' });
  assert.deepEqual(report.havana.map(row => [row.hour, row.peak]), [[0, 2], [1, null], [2, 0], [3, 1]]);
});

test('December aggregates follow the official Cuba date across midnight', () => {
  const report = run({ from: '2026-12-05T03:00:00Z', until: '2026-12-05T07:00:00Z' });
  assert.deepEqual(report.havana.map(row => [row.hour, row.peak]), [[0, null], [1, 0], [2, 1], [23, 2]]);
  assert.deepEqual(report.totals, { expected: 4, missing: 1, zero: 1, positive: 2, peak: 2 });
});

test('Cuba spring clock change has no midnight slot', () => {
  const report = run({ from: '2026-03-08T04:00:00Z', until: '2026-03-08T08:00:00Z' });
  assert.deepEqual(report.havana.map(row => row.hour), [1, 2, 3, 23]);
});

test('a full fortnight groups each clock hour across days', () => {
  const online = Array.from({ length: 14 * 24 }, (_, i) => i % 24 === 8 ? 1 : 0);
  const report = run({ until: '2026-01-24T05:00:00Z', online, seen: 1 });
  assert.equal(report.havana.length, 24);
  assert.deepEqual(report.havana[8], { hour: 8, expected: 14, missing: 0, zero: 0, positive: 14, peak: 1 });
  assert.equal(report.totals.positive, 14);
});

test('rejects incomplete windows, invalid counts and unexpected fields without echoing input', () => {
  for (const invalid of [
    { province: 'la_habana' }, { vehicle: 'private-field' }, { driver_ids: ['private-field'] },
    { from: '2026-01-10T05:00:00' }, { until: '2026-01-10T08:30:00Z' }, { online: [1, 2] },
    { online: [1, -1, 0, 2] }, { online: [1, 1.5, 0, 2] }, { online: [1, 'private-field', 0, 2] },
    { seen: 1 }, { seen: 4 }, { approved: 1 },
  ]) run(invalid, 1);
});

test('a malformed document does not print any part of its payload', () => {
  const res = spawnSync(process.execPath, [cli], { input: 'private-field', encoding: 'utf8' });
  assert.equal(res.status, 1);
  assert.equal(res.stdout, '');
  assert.equal(res.stderr.trim(), 'Expected one JSON object on stdin.');
});
