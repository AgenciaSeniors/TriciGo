// Tests for scripts/ci/rehearse-changed-migrations.mjs on throwaway repositories with fake
// run.sh scripts, so the RED and GREEN rules are checked without a Postgres server. The second half
// runs the real supabase/tests/*/run.sh with a substitute psql: the RED rule trusts their exit code.
//   node --test scripts/ci/rehearse-changed-migrations.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const repo = mkdtempSync(join(tmpdir(), 'rehearse-'));
after(() => rmSync(repo, { recursive: true, force: true }));

const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim();
const write = (path, text) => {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
};
const commit = (message) => {
  g('add', '-A');
  g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', message);
};
const cliWith = (env, ...args) =>
  spawnSync(process.execPath, [join(ROOT, 'scripts/ci/rehearse-changed-migrations.mjs'), ...args], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, GITHUB_ACTIONS: '', ...env },
  });
const cli = (...args) => cliWith({}, ...args);
// A fake runner: `red` runs for `run.sh none`, `green` for `run.sh <migration>`.
const runner = (red, green) => `#!/usr/bin/env bash\nif [ "$1" = none ]; then ${red}; else ${green}; fi\n`;
const GOOD_RED = 'echo "FAIL  T1 the column is missing"; exit 1';
const GOOD_GREEN = 'echo PASS; exit 0';

g('init', '-q', '-b', 'master');
write('supabase/migrations/00001_first.sql', 'select 1;\n');
commit('base');

const branch = (name, number, red, green) => {
  g('checkout', '-q', '-B', name, 'master');
  write(`supabase/migrations/${number}_change.sql`, 'select 1;\n');
  write(`supabase/tests/${number}/run.sh`, runner(red, green));
  commit(name);
};

test('a runner that fails without the migration and passes with it is accepted', () => {
  branch('good', '00002', GOOD_RED, GOOD_GREEN);
  const r = cli('--base', 'master', '--head', 'HEAD');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /1 rehearsal\(s\) run, 0 problem\(s\)/);
});

test('a runner that passes without the migration does not test it', () => {
  branch('red-passes', '00003', 'echo PASS; exit 0', GOOD_GREEN);
  const r = cli('--base', 'master', '--head', 'HEAD');
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /run\.sh none exited 0 without a FAIL line/);
});

test('exit 1 without a FAIL line (an infrastructure error) does not count as RED', () => {
  branch('red-broken', '00004', 'echo "scaffold failed"; exit 1', GOOD_GREEN);
  const r = cli('--base', 'master', '--head', 'HEAD');
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /run\.sh none exited 1 without a FAIL line/);
});

test('a GREEN run that fails is reported', () => {
  branch('green-fails', '00005', GOOD_RED, 'echo "FAIL  T1"; exit 1');
  const r = cli('--base', 'master', '--head', 'HEAD');
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /00005_change\.sql failed \(exit 1\)/);
});

test('a run that hangs is stopped at its time limit, even when a child process holds the output', () => {
  branch('hangs', '00007', 'sleep 30; exit 1', GOOD_GREEN);
  const started = Date.now();
  const r = spawnSync(
    process.execPath,
    [join(ROOT, 'scripts/ci/rehearse-changed-migrations.mjs'), '--base', 'master', '--head', 'HEAD'],
    { cwd: repo, encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: '', REHEARSAL_RUN_TIMEOUT_MS: '1500' } },
  );
  const seconds = (Date.now() - started) / 1000;
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /run\.sh none ran out of time/);
  assert.ok(seconds < 20, `took ${seconds} s, the 1.5 s limit did not stop the run`);
});

test('--head must be the checked-out commit, because the runners run from the working tree', () => {
  branch('elsewhere', '00006', GOOD_RED, GOOD_GREEN);
  const r = cli('--base', 'master', '--head', 'master');
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /not the checked-out commit/);
});

// --- The real runners, with a substitute psql ---
// psql exits 3 when a statement raised an error, which is a result: exit 1 with a FAIL line. When the
// connection is lost (2) or psql cannot run the file (1), nothing was tested: the runner must exit 2
// and print no FAIL line, or CI takes the outage for the expected RED.

const TESTS = join(ROOT, 'supabase/tests');
const source = (name) => readFileSync(join(TESTS, name, 'run.sh'), 'utf8');
// By name, so that a runner that loses its run_tests fails here, plus every later copy of the template.
const RUNNERS = [
  ...new Set([
    ...['_template', '00693', '00694', '00695', '00696', '00698', '00699', '00702'],
    ...readdirSync(TESTS).filter((name) => existsSync(join(TESTS, name, 'run.sh')) && /^run_tests\(\)/m.test(source(name))),
  ]),
];
// The ones that run tests.sql a second time, on a copy of the migration with Windows line ends.
const CRLF_RUNNERS = ['00698', '00699', '00702'];
// Every runner that writes that copy, found by its mktemp, so that a later one is covered too.
const COPY_RUNNERS = readdirSync(TESTS).filter(
  (name) => existsSync(join(TESTS, name, 'run.sh')) && source(name).includes('tmp="$(mktemp)"'),
);

const lab = mkdtempSync(join(tmpdir(), 'rehearse-psql-'));
after(() => rmSync(lab, { recursive: true, force: true }));
mkdirSync(join(lab, 'bin'));
// Succeeds at everything and prints nothing, except the FAKE_CALLth call whose arguments contain
// FAKE_MATCH, which exits FAKE_EXIT. Every call writes its arguments, one line each, to FAKE_LOG.
writeFileSync(
  join(lab, 'bin/psql'),
  `#!/bin/bash
echo "$*" >> "$FAKE_LOG"
case "$*" in *"$FAKE_MATCH"*) ;; *) exit 0 ;; esac
calls=0
[ -f "$FAKE_STATE" ] && read -r calls < "$FAKE_STATE"
calls=$((calls + 1))
echo "$calls" > "$FAKE_STATE"
[ "$calls" = "$FAKE_CALL" ] || exit 0
echo "substitute psql: exit $FAKE_EXIT" >&2
exit "$FAKE_EXIT"
`,
  { mode: 0o755 },
);

let runs = 0;
// The environment of one run, with an empty TMPDIR of its own. Git Bash needs the forward slashes.
const fakePsql = ({ match = 'tests.sql', call = 1, exit = 0 }) => {
  const dir = join(lab, `run-${++runs}`);
  mkdirSync(join(dir, 'tmp'), { recursive: true });
  const slashes = (path) => path.replaceAll('\\', '/');
  return {
    PGBIN: slashes(join(lab, 'bin')),
    TMPDIR: slashes(join(dir, 'tmp')),
    FAKE_STATE: slashes(join(dir, 'calls')),
    FAKE_LOG: slashes(join(dir, 'log')),
    FAKE_MATCH: match,
    FAKE_CALL: String(call),
    FAKE_EXIT: String(exit),
  };
};
const rehearse = (name, arg, failure) => {
  const env = fakePsql(failure);
  const r = spawnSync('bash', [`supabase/tests/${name}/run.sh`, arg], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env } });
  const log = existsSync(env.FAKE_LOG) ? readFileSync(env.FAKE_LOG, 'utf8').split('\n').filter(Boolean) : [];
  // A file of this run's TMPDIR, in either spelling of the path (F:/... or /f/...).
  const copy = `${basename(dirname(env.TMPDIR))}/tmp/`;
  return { ...r, all: `exit ${r.status}\n${r.stdout}${r.stderr}`, left: readdirSync(env.TMPDIR), log, copy };
};
const migrationOf = (number) =>
  `supabase/migrations/${readdirSync(join(ROOT, 'supabase/migrations')).find((file) => file.startsWith(`${number}_`))}`;

for (const name of RUNNERS) {
  test(`${name}: psql failing to run tests.sql is exit 2, never a FAIL line`, () => {
    for (const exit of [2, 1]) {
      const r = rehearse(name, 'none', { exit });
      assert.equal(r.status, 2, r.all);
      assert.doesNotMatch(r.stdout, /^FAIL/m, r.all);
      assert.match(r.stderr, new RegExp(`could not run tests\\.sql \\(psql exited ${exit}\\)`), r.all);
    }
  });

  test(`${name}: an error raised by tests.sql is exit 1 with a FAIL line`, () => {
    const r = rehearse(name, 'none', { exit: 3 });
    assert.equal(r.status, 1, r.all);
    assert.match(r.stdout, /^FAIL tests\.sql raised an error$/m, r.all);
  });

  test(`${name}: the substitute psql alone fails nothing`, () => {
    const r = rehearse(name, 'none', { exit: 0 });
    assert.equal(r.status, 0, r.all);
    assert.match(r.stdout, /^PASS$/m, r.all);
  });
}

for (const name of CRLF_RUNNERS) {
  test(`${name}: psql failing to run tests.sql on the CRLF copy is exit 2, and the copy is removed`, () => {
    for (const exit of [2, 1]) {
      const r = rehearse(name, migrationOf(name), { call: 2, exit });
      assert.equal(r.status, 2, r.all);
      assert.doesNotMatch(r.stdout, /^FAIL/m, r.all);
      assert.match(r.stderr, new RegExp(`could not run tests\\.sql \\(psql exited ${exit}\\)`), r.all);
      assert.deepEqual(r.left, [], r.all);
    }
  });

  test(`${name}: an error raised by tests.sql on the CRLF copy is a FAIL line, and the copy is removed`, () => {
    const r = rehearse(name, migrationOf(name), { call: 2, exit: 3 });
    assert.equal(r.status, 1, r.all);
    assert.match(r.stdout, /^FAIL N1 tests\.sql raised an error after a CRLF copy$/m, r.all);
    assert.deepEqual(r.left, [], r.all);
  });
}

for (const name of COPY_RUNNERS) {
  // The other ways out after the copy exists: the first scaffold that runs after psql was given it.
  test(`${name}: an exit 2 after the CRLF copy exists removes it too`, () => {
    const full = rehearse(name, migrationOf(name), { match: 'no call has this' });
    const given = full.log.findIndex((args) => args.includes(full.copy));
    assert.notEqual(given, -1, `psql never got the copy\n${full.all}`);
    const before = full.log.slice(0, given).filter((args) => args.includes('scaffold.sql')).length;
    assert.ok(full.log.slice(given).some((args) => args.includes('scaffold.sql')), `no scaffold after the copy\n${full.all}`);
    const r = rehearse(name, migrationOf(name), { match: 'scaffold.sql', call: before + 1, exit: 2 });
    assert.equal(r.status, 2, r.all);
    assert.match(r.stdout, /^scaffold failed$/m, r.all);
    assert.deepEqual(r.left, [], r.all);
  });
}

test('a connection lost while tests.sql runs is not accepted as RED', () => {
  // The template itself. Its first tests.sql (RED) loses the connection; the second (GREEN) works.
  branch('red-disconnected', '00008', 'exit 1', GOOD_GREEN);
  write('supabase/tests/00008/run.sh', source('_template'));
  commit('the real template');
  const r = cliWith(fakePsql({ call: 1, exit: 2 }), '--base', 'master', '--head', 'HEAD');
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /00008\/run\.sh none exited 2 without a FAIL line/);
  assert.match(r.stdout, /1 rehearsal\(s\) run, 1 problem\(s\)/);
});
