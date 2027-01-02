// Tests for scripts/ci/audit-new-advisories.mjs with saved reports (--base-report/--head-report),
// so the exit codes and the accepted list are checked without the registry.
//   node --test scripts/ci/audit-new-advisories.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'audit-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const report = (...items) => ({
  advisories: Object.fromEntries(
    items.map(([id, module, severity, version], i) => [
      String(i),
      { github_advisory_id: id, module_name: module, severity, title: `${module} bug`, findings: [{ version, paths: [] }] },
    ]),
  ),
});
const file = (name, value) => {
  const path = join(dir, name);
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value));
  return path;
};
const cli = (...args) =>
  spawnSync(process.execPath, [join(ROOT, 'scripts/ci/audit-new-advisories.mjs'), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, GITHUB_ACTIONS: '' },
  });

const base = file('base.json', report(['GHSA-old', 'next', 'critical', '15.5.27']));
const same = file('same.json', report(['GHSA-old', 'next', 'critical', '15.5.27']));
const added = file('added.json', report(['GHSA-old', 'next', 'critical', '15.5.27'], ['GHSA-xvch-5gv4-984h', 'minimist', 'critical', '1.2.5']));
const none = file('none.json', '[]');

test('nothing new: exit 0', () => {
  const r = cli('--base-report', base, '--head-report', same, '--accepted', none);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /No new high or critical advisory/);
});

test('a new critical advisory: exit 1, named', () => {
  const r = cli('--base-report', base, '--head-report', added, '--accepted', none);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /critical GHSA-xvch-5gv4-984h in minimist@1\.2\.5/);
});

// An acceptance lasts at most a year, so the fixture's end date is computed from today.
const inAMonth = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);

test('an accepted advisory passes with a notice', () => {
  const accepted = file('accepted.json', [{ id: 'GHSA-xvch-5gv4-984h', module: 'minimist', reason: 'build tool only, never in a bundle', until: inAMonth }]);
  const r = cli('--base-report', base, '--head-report', added, '--accepted', accepted);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`accepted until ${inAMonth}`));
});

test('an acceptance for another module, or one more than a year away, does not pass', () => {
  const otherModule = file('other-module.json', [{ id: 'GHSA-xvch-5gv4-984h', module: 'minimist-lite', reason: 'build tool only, never in a bundle', until: inAMonth }]);
  assert.equal(cli('--base-report', base, '--head-report', added, '--accepted', otherModule).status, 1);
  const forever = file('forever.json', [{ id: 'GHSA-xvch-5gv4-984h', module: 'minimist', reason: 'build tool only, never in a bundle', until: '2999-12-31' }]);
  assert.equal(cli('--base-report', base, '--head-report', added, '--accepted', forever).status, 2);
});

test('a bad accepted list, a missing report or half the report flags stop it with exit 2', () => {
  const bad = file('bad.json', [{ id: 'nope', reason: 'x', until: 'soon' }]);
  for (const args of [
    ['--base-report', base, '--head-report', added, '--accepted', bad],
    ['--base-report', base, '--head-report', join(dir, 'missing.json'), '--accepted', none],
    ['--base-report', base, '--accepted', none],
    ['--accepted', none],
  ]) {
    const r = cli(...args);
    assert.equal(r.status, 2, `${args.join(' ')}\n${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /^audit: /);
  }
});

test('--check-accepted only validates a list: 0 when valid, 2 when not', () => {
  const good = file('good.json', [{ id: 'GHSA-xvch-5gv4-984h', module: 'minimist', reason: 'build tool only, never in a bundle', until: inAMonth }]);
  const ok = cli('--check-accepted', good);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /is valid/);
  const bad = cli('--check-accepted', file('no-module.json', [{ id: 'GHSA-xvch-5gv4-984h', reason: 'build tool only, never in a bundle', until: inAMonth }]));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /"module" must name the package/);
  assert.equal(cli('--check-accepted', file('broken.json', '[{')).status, 2);
});
