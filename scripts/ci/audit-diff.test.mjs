// node --test scripts/ci/audit-diff.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findings, newAdvisories, validateAccepted } from './lib/audit-diff.mjs';

const report = (...items) => ({
  advisories: Object.fromEntries(
    items.map(([id, module, severity, version], i) => [
      String(i),
      { github_advisory_id: id, module_name: module, severity, title: `${module} bug`, findings: [{ version, paths: [] }] },
    ]),
  ),
});

test('findings keeps high and critical, per module version', () => {
  const f = findings(report(['GHSA-1', 'next', 'critical', '15.5.27'], ['GHSA-2', 'ws', 'moderate', '8.19.0']));
  assert.deepEqual([...f.keys()], ['GHSA-1|next@15.5.27']);
});

test('an advisory already on master is not new', () => {
  const base = report(['GHSA-1', 'next', 'critical', '15.5.27']);
  assert.deepEqual(newAdvisories(base, base, [], '2026-11-20').errors, []);
});

test('a new high advisory fails, an accepted one only notices, an expired acceptance fails', () => {
  const base = report();
  const head = report(['GHSA-9', 'lodash', 'high', '4.17.20']);
  assert.match(newAdvisories(base, head, [], '2026-11-20').errors[0], /GHSA-9 in lodash@4\.17\.20/);
  const accepted = [{ id: 'GHSA-9', reason: 'build tool, never runs in production', until: '2026-12-31' }];
  const ok = newAdvisories(base, head, accepted, '2026-11-20');
  assert.deepEqual(ok.errors, []);
  assert.match(ok.notices[0], /accepted until 2026-12-31/);
  assert.match(newAdvisories(base, head, accepted, '2027-01-01').errors[0], /expired/);
});

test('the same advisory on a new version of the module is new', () => {
  const base = report(['GHSA-1', 'next', 'high', '15.5.26']);
  const head = report(['GHSA-1', 'next', 'high', '15.5.27']);
  assert.equal(newAdvisories(base, head, [], '2026-11-20').errors.length, 1);
});

test('validateAccepted wants an id, a real reason and a date', () => {
  assert.deepEqual(validateAccepted([{ id: 'GHSA-9', reason: 'build tool only, reviewed', until: '2026-12-31' }]), []);
  assert.equal(validateAccepted([{ id: 'GHSA-9', reason: 'ok', until: '2026-12-31' }]).length, 1);
  assert.equal(validateAccepted([{ id: 'GHSA-9', reason: 'build tool only, reviewed', until: 'soon' }]).length, 1);
  assert.equal(validateAccepted({}).length, 1);
});
