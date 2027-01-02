// node --test scripts/ci/audit-diff.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditConfigProblems, findings, mentionsAuditConfig, newAdvisories, validateAccepted } from './lib/audit-diff.mjs';

const report = (...items) => ({
  advisories: Object.fromEntries(
    items.map(([id, module, severity, version], i) => [
      String(i),
      { github_advisory_id: id, module_name: module, severity, title: `${module} bug`, findings: [{ version, paths: [] }] },
    ]),
  ),
});
const TODAY = '2026-11-20';

test('findings keeps high and critical, per module version', () => {
  const f = findings(report(['GHSA-1', 'next', 'critical', '15.5.27'], ['GHSA-2', 'ws', 'moderate', '8.19.0']));
  assert.deepEqual([...f.keys()], ['GHSA-1|next@15.5.27']);
});

test('an advisory already on master is not new', () => {
  const base = report(['GHSA-1', 'next', 'critical', '15.5.27']);
  assert.deepEqual(newAdvisories(base, base, [], TODAY).errors, []);
});

test('a new high advisory fails, an accepted one only notices, an expired acceptance fails', () => {
  const base = report();
  const head = report(['GHSA-9', 'lodash', 'high', '4.17.20']);
  assert.match(newAdvisories(base, head, [], TODAY).errors[0], /GHSA-9 in lodash@4\.17\.20/);
  const accepted = [{ id: 'GHSA-9', module: 'lodash', reason: 'build tool, never runs in production', until: '2026-12-31' }];
  const ok = newAdvisories(base, head, accepted, TODAY);
  assert.deepEqual(ok.errors, []);
  assert.match(ok.notices[0], /accepted until 2026-12-31/);
  assert.match(newAdvisories(base, head, accepted, '2027-01-01').errors[0], /expired/);
});

test('an acceptance covers its module only, not the same advisory in another module', () => {
  const head = report(['GHSA-9', 'lodash-es', 'high', '4.17.20']);
  const accepted = [{ id: 'GHSA-9', module: 'lodash', reason: 'build tool, never runs in production', until: '2026-12-31' }];
  assert.equal(newAdvisories(report(), head, accepted, TODAY).errors.length, 1);
});

test('the same advisory on a new version of the module is new', () => {
  const base = report(['GHSA-1', 'next', 'high', '15.5.26']);
  const head = report(['GHSA-1', 'next', 'high', '15.5.27']);
  assert.equal(newAdvisories(base, head, [], TODAY).errors.length, 1);
});

test('validateAccepted wants an id, a module, a real reason and a real date within a year', () => {
  const entry = { id: 'GHSA-9', module: 'lodash', reason: 'build tool only, reviewed', until: '2026-12-31' };
  assert.deepEqual(validateAccepted([entry], TODAY), []);
  for (const bad of [
    { ...entry, reason: 'ok' },
    { ...entry, until: 'soon' },
    { ...entry, until: '2026-02-30' },
    { ...entry, until: '9999-12-31' },
    { ...entry, module: '' },
    { ...entry, id: 'CVE-1' },
  ]) {
    assert.equal(validateAccepted([bad], TODAY).length, 1, JSON.stringify(bad));
  }
  assert.equal(validateAccepted({}, TODAY).length, 1);
});

test('a PR that changes auditConfig is refused; other config changes pass', () => {
  const base = { name: 'root', pnpm: { overrides: { a: '1' } } };
  const ws = 'packages:\n  - "apps/*"\n';
  const same = { basePackage: base, headPackage: base, baseWorkspace: ws, headWorkspace: ws };
  assert.deepEqual(auditConfigProblems(same), []);
  const overrides = { ...base, pnpm: { overrides: { a: '2' } } };
  assert.deepEqual(auditConfigProblems({ ...same, headPackage: overrides }), []);
  assert.deepEqual(auditConfigProblems({ ...same, headWorkspace: `${ws}  - "packages/*"\n` }), []);
  const hidden = { ...base, pnpm: { ...base.pnpm, auditConfig: { ignoreGhsas: ['GHSA-2328-f5f3-gj25'] } } };
  assert.match(auditConfigProblems({ ...same, headPackage: hidden })[0], /pnpm\.auditConfig in package\.json/);
  for (const added of [
    'auditConfig:\n  ignoreGhsas:\n    - GHSA-2328-f5f3-gj25\n',
    '"auditConfig":\n  ignoreGhsas: ["GHSA-2328-f5f3-gj25"]\n',
    "'auditConfig': {ignoreGhsas: [GHSA-2328-f5f3-gj25]}\n",
    'audit-config:\n  ignoreGhsas: [GHSA-2328-f5f3-gj25]\n',
  ]) {
    assert.match(auditConfigProblems({ ...same, headWorkspace: ws + added })[0], /pnpm-workspace\.yaml, which mentions auditConfig/, added);
  }
  const inline = '{packages: ["apps/*"], auditConfig: {ignoreGhsas: [GHSA-2328-f5f3-gj25]}}\n';
  assert.equal(auditConfigProblems({ ...same, headWorkspace: inline }).length, 1);
});

test('once pnpm-workspace.yaml mentions auditConfig, any change to it is refused', () => {
  const ws = 'packages:\n  - "apps/*"\nauditConfig:\n  ignoreCves:\n    - CVE-2026-1\n';
  const pkg = { name: 'root' };
  const change = (headWorkspace) => auditConfigProblems({ basePackage: pkg, headPackage: pkg, baseWorkspace: ws, headWorkspace });
  assert.deepEqual(change(ws), []);
  assert.equal(change(`${ws}    - CVE-2026-2\n`).length, 1);
  assert.equal(change(ws.replace('apps/*', 'apps/**')).length, 1);
  assert.equal(mentionsAuditConfig(undefined), false);
  assert.equal(mentionsAuditConfig('packages:\n  - a\n'), false);
});
