// Tests for scripts/ci/rehearse-changed-migrations.mjs on throwaway repositories with fake
// run.sh scripts, so the RED and GREEN rules are checked without a Postgres server.
//   node --test scripts/ci/rehearse-changed-migrations.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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
const cli = (...args) =>
  spawnSync(process.execPath, [join(ROOT, 'scripts/ci/rehearse-changed-migrations.mjs'), ...args], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, GITHUB_ACTIONS: '' },
  });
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

// The real runners with a stand-in psql (PGBIN), so their exit codes are checked without a server.
// A call that runs tests.sql exits with FAKE_RC, after letting the first FAKE_PASS_FIRST such calls
// through. Every other call succeeds and prints nothing, except a count of pg_locks, which reads 1:
// 00743 waits for another session to hold a lock before its L checks, and would stop with exit 2.
const fake = mkdtempSync(join(tmpdir(), 'fake-psql-'));
after(() => rmSync(fake, { recursive: true, force: true }));
writeFileSync(
  join(fake, 'psql'),
  `#!/usr/bin/env bash
for a in "$@"; do
  case "$a" in
    */tests.sql)
      echo x >> "$FAKE_CALLS"
      [ "$(wc -l < "$FAKE_CALLS")" -le "$FAKE_PASS_FIRST" ] || exit "$FAKE_RC" ;;
    *"FROM pg_locks"*) echo 1 ;;
  esac
done
`,
  { mode: 0o755 },
);
const realRunner = (folder, target, { rc, passFirst = 0 }) => {
  const calls = join(fake, 'calls');
  writeFileSync(calls, '');
  const r = spawnSync('bash', [join(ROOT, 'supabase/tests', folder, 'run.sh'), target], {
    encoding: 'utf8',
    env: { ...process.env, PGBIN: fake, TMPDIR: fake, FAKE_CALLS: calls, FAKE_RC: String(rc), FAKE_PASS_FIRST: String(passFirst) },
  });
  return { ...r, calls: readFileSync(calls, 'utf8').split('\n').length - 1 };
};
// The template and the runners copied from it that tell a lost connection from a failed check.
const RUNNERS = ['_template', '00693', '00694', '00695', '00696', '00698', '00699', '00702', '00725', '00736', '00743'];

for (const folder of RUNNERS) {
  test(`${folder}/run.sh: only an error raised by tests.sql is a FAIL`, () => {
    const passed = realRunner(folder, 'none', { rc: 0 });
    assert.equal(passed.status, 0, passed.stdout + passed.stderr);
    assert.equal(passed.stdout, 'PASS\n');

    // psql exits 3 when a statement raised an error (ON_ERROR_STOP).
    const raised = realRunner(folder, 'none', { rc: 3 });
    assert.equal(raised.status, 1, raised.stdout + raised.stderr);
    assert.equal(raised.stdout, 'FAIL tests.sql raised an error\n');

    // 2: the connection was lost. 1: psql could not run the file. 137: psql was killed.
    for (const rc of [1, 2, 137]) {
      const broken = realRunner(folder, 'none', { rc });
      assert.equal(broken.status, 2, `psql ${rc}: ${broken.stdout}${broken.stderr}`);
      assert.equal(broken.stdout, '', `psql ${rc}`);
      assert.match(broken.stderr, new RegExp(`could not run tests\\.sql \\(psql exited ${rc}\\)`));
    }
  });
}

// The CRLF copy is N1 of these runners, N6 of 00725's.
for (const folder of ['00698', '00699', '00702', '00725', '00743']) {
  test(`${folder}/run.sh: the same rule on the second run of tests.sql, after the CRLF copy`, () => {
    const file = readdirSync(join(ROOT, 'supabase/migrations')).find((f) => f.startsWith(`${folder}_`));
    const migration = join(ROOT, 'supabase/migrations', file);

    const lost = realRunner(folder, migration, { rc: 2, passFirst: 1 });
    assert.equal(lost.calls, 2);
    assert.equal(lost.status, 2, lost.stdout + lost.stderr);
    assert.equal(lost.stdout, '');
    assert.match(lost.stderr, /could not run tests\.sql \(psql exited 2\)/);

    const raised = realRunner(folder, migration, { rc: 3, passFirst: 1 });
    assert.equal(raised.calls, 2);
    assert.equal(raised.status, 1, raised.stdout + raised.stderr);
    assert.match(raised.stdout, /^FAIL N\d+ tests\.sql raised an error after a CRLF copy$/m);
  });
}
