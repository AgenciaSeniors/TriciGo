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
// Give every driver invocation (including the timeout test) a stand-in for the destructive cleanup.
const bin = mkdtempSync(join(tmpdir(), 'cleanup-psql-'));
after(() => rmSync(bin, { recursive: true, force: true }));
writeFileSync(
  join(bin, 'psql'),
  `#!/usr/bin/env bash
echo cleanup >> .git/events
echo "$@" > .git/args
cat > .git/cleanup.sql
if [ "$FAIL_CLEANUP" = 1 ]; then echo "database is busy" >&2; exit 3; fi
`,
  { mode: 0o755 },
);
const log = (name) => readFileSync(join(repo, '.git', name), 'utf8').trim();
const cli = ({ head = 'HEAD', env = {} } = {}) => {
  write('.git/events', '');
  write('.git/args', '');
  write('.git/cleanup.sql', '');
  return spawnSync(process.execPath, [join(ROOT, 'scripts/ci/rehearse-changed-migrations.mjs'), '--base', 'master', '--head', head], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, GITHUB_ACTIONS: '', PGHOST: '', PGPORT: '', PGUSER: '', PGBIN: bin, FAIL_CLEANUP: '', ...env },
  });
};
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
  const r = cli();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /1 rehearsal\(s\) run, 0 problem\(s\)/);
});

test('cluster cleanup runs before each RED and GREEN with the runner connection defaults', () => {
  branch('order', '00008', `echo RED >> .git/events; ${GOOD_RED}`, `echo GREEN >> .git/events; ${GOOD_GREEN}`);
  const r = cli();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(log('events').split(/\r?\n/), ['cleanup', 'RED', 'cleanup', 'GREEN']);
  assert.match(log('args'), /-h 127\.0\.0\.1 -p 5433 -U pgtest -d postgres\b/);
});

test('cluster cleanup quotes identifiers and preserves system databases, built-in roles and the connected user', () => {
  branch('cleanup-sql', '00009', GOOD_RED, GOOD_GREEN);
  const r = cli({ env: { PGHOST: 'localhost', PGPORT: '6543', PGUSER: 'other' } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(log('args'), /-h localhost -p 6543 -U other -d postgres\b/);
  assert.match(log('args'), /-v ON_ERROR_STOP=1/);
  const [databases, roles, rest] = log('cleanup.sql').split('\\gexec');
  assert.match(databases, /format\('ALTER DATABASE %I IS_TEMPLATE false', datname\)/);
  assert.match(databases, /format\('DROP DATABASE %I WITH \(FORCE\)', datname\)/);
  assert.match(databases, /datname NOT IN \('postgres', 'template0', 'template1'\)/);
  assert.match(roles, /format\('DROP OWNED BY %I', rolname\),\s*format\('DROP ROLE %I', rolname\)/);
  assert.match(roles, /rolname <> current_user/);
  assert.match(roles, /rolname !~ '\^pg_'/);
  assert.match(roles, /oid >= 16384/);
  assert.equal(rest, '');
});

test('cluster cleanup checks the disposable mark before any DROP', () => {
  branch('cleanup-guard', '00011', GOOD_RED, GOOD_GREEN);
  const r = cli();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const sql = log('cleanup.sql');
  const guard = sql.indexOf("IS DISTINCT FROM 'tricigo-rehearsal-disposable'");
  assert.ok(guard > 0, sql);
  assert.match(sql, /shobj_description\(\(SELECT oid FROM pg_database WHERE datname = 'postgres'\), 'pg_database'\)/);
  assert.match(sql.slice(guard), /RAISE EXCEPTION/);
  assert.ok(guard < sql.indexOf('DROP'), 'the guard must come before the first DROP');
});

for (const host of ['shared-db.example.invalid', '10.0.0.5', 'db.supabase.co']) {
  test(`cluster cleanup refuses a host that is not local (${host}) with exit 2, without psql or the runner`, () => {
    branch(`cleanup-remote-${host}`, '00012', `echo RED >> .git/events; ${GOOD_RED}`, `echo GREEN >> .git/events; ${GOOD_GREEN}`);
    const r = cli({ env: { PGHOST: host, PGPORT: '5432', PGUSER: 'postgres' } });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, new RegExp(`refusing to clean ${host.replace(/\./g, '\\.')}`));
    assert.equal(log('events'), '');
    assert.equal(log('cleanup.sql'), '');
  });
}

for (const addr of ['172.17.0.2', '10.0.0.5']) {
  test(`cluster cleanup refuses a PGHOSTADDR that is not local (${addr}) even with a local PGHOST`, () => {
    branch(`cleanup-hostaddr-${addr}`, '00013', `echo RED >> .git/events; ${GOOD_RED}`, `echo GREEN >> .git/events; ${GOOD_GREEN}`);
    const r = cli({ env: { PGHOST: '127.0.0.1', PGHOSTADDR: addr } });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, new RegExp(`refusing to clean PGHOSTADDR ${addr.replace(/\./g, '\\.')}`));
    assert.equal(log('events'), '');
    assert.equal(log('cleanup.sql'), '');
  });
}

for (const name of ['PGSERVICE', 'PGSERVICEFILE']) {
  test(`cluster cleanup refuses ${name} even with a local PGHOST and PGHOSTADDR`, () => {
    branch(`cleanup-${name.toLowerCase()}`, '00015', `echo RED >> .git/events; ${GOOD_RED}`, `echo GREEN >> .git/events; ${GOOD_GREEN}`);
    const r = cli({ env: { PGHOST: '127.0.0.1', PGHOSTADDR: '127.0.0.1', [name]: name === 'PGSERVICE' ? 'remote' : '/tmp/pg_service.conf' } });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, new RegExp(`refusing to clean with ${name} set`));
    assert.equal(log('events'), '');
    assert.equal(log('cleanup.sql'), '');
  });
}

test('a local PGHOSTADDR with a local PGHOST still cleans and runs', () => {
  branch('cleanup-hostaddr-local', '00014', GOOD_RED, GOOD_GREEN);
  const r = cli({ env: { PGHOST: 'localhost', PGHOSTADDR: '127.0.0.1' } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(log('cleanup.sql').includes('DROP DATABASE'));
});

test('cluster cleanup failure stops the driver with exit 2 before starting the runner', () => {
  branch('cleanup-error', '00010', `echo RED >> .git/events; ${GOOD_RED}`, `echo GREEN >> .git/events; ${GOOD_GREEN}`);
  const r = cli({ env: { FAIL_CLEANUP: '1' } });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /could not clean.*00010\/run\.sh none/);
  assert.match(r.stderr, /database is busy/);
  assert.equal(log('events'), 'cleanup');
});

test('a runner that passes without the migration does not test it', () => {
  branch('red-passes', '00003', 'echo PASS; exit 0', GOOD_GREEN);
  const r = cli();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /run\.sh none exited 0 without a FAIL line/);
});

test('exit 1 without a FAIL line (an infrastructure error) does not count as RED', () => {
  branch('red-broken', '00004', 'echo "scaffold failed"; exit 1', GOOD_GREEN);
  const r = cli();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /run\.sh none exited 1 without a FAIL line/);
});

test('a GREEN run that fails is reported', () => {
  branch('green-fails', '00005', GOOD_RED, 'echo "FAIL  T1"; exit 1');
  const r = cli();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /00005_change\.sql failed \(exit 1\)/);
});

test('a run that hangs is stopped at its time limit, even when a child process holds the output', () => {
  branch('hangs', '00007', 'sleep 30; exit 1', GOOD_GREEN);
  const started = Date.now();
  const r = cli({ env: { REHEARSAL_RUN_TIMEOUT_MS: '1500' } });
  const seconds = (Date.now() - started) / 1000;
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /run\.sh none ran out of time/);
  assert.ok(seconds < 20, `took ${seconds} s, the 1.5 s limit did not stop the run`);
});

test('--head must be the checked-out commit, because the runners run from the working tree', () => {
  branch('elsewhere', '00006', GOOD_RED, GOOD_GREEN);
  const r = cli({ head: 'master' });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /not the checked-out commit/);
});

// The real runners with a stand-in psql (PGBIN), so their exit codes are checked without a server.
// A call that runs tests.sql exits with FAKE_RC, after letting the first FAKE_PASS_FIRST such calls
// through. Every other call succeeds and prints nothing, except a count of pg_locks, which reads 1:
// 00743 waits for another session to hold a lock before its L checks, and would stop with exit 2.
// 00732 also checks its scaffold's two body hashes before it can run tests.sql.
// 00731 must refuse N1's late trigger to reach its CRLF checks; remember that setup for the next
// migration call (matched without a slash: on Windows the path reaches bash with backslashes). 00734 and 00741 record a tests.sql error in rehearsal._t_fail, so retain just
// those failure labels for the final read (their other negative checks are outside this fake).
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
    *"SELECT string_agg(md5(prosrc), ',' ORDER BY proname)"*)
      echo 'd20d12828bc22e58cadc2445f6cc5af6,3e0f20ffb58b3a944e45754dfbbf54c5' ;;
    *"CREATE TRIGGER zzz_late"*) touch "$FAKE_LATE_TRIGGER" ;;
    *00731_*.sql)
      if [ -f "$FAKE_LATE_TRIGGER" ]; then rm -f "$FAKE_LATE_TRIGGER"; exit 3; fi ;;
    *"INSERT INTO rehearsal._t_fail VALUES ("*"N2 tests.sql runs on the CRLF copy"*)
      echo 'N2 tests.sql runs on the CRLF copy' >> "$FAKE_FAILURES" ;;
    *"INSERT INTO rehearsal._t_fail VALUES ("*"N1 tests.sql runs on the CRLF copy"*)
      echo 'N1 tests.sql runs on the CRLF copy' >> "$FAKE_FAILURES" ;;
    *"SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1"*)
      cat "$FAKE_FAILURES" ;;
  esac
done
`,
  { mode: 0o755 },
);
const realRunner = (folder, target, { rc, passFirst = 0 }) => {
  const calls = join(fake, 'calls');
  const failures = join(fake, 'failures');
  const lateTrigger = join(fake, 'late-trigger');
  writeFileSync(calls, '');
  writeFileSync(failures, '');
  rmSync(lateTrigger, { force: true });
  const r = spawnSync('bash', [join(ROOT, 'supabase/tests', folder, 'run.sh'), target], {
    encoding: 'utf8',
    env: { ...process.env, PGBIN: fake, TMPDIR: fake, FAKE_CALLS: calls, FAKE_FAILURES: failures,
      FAKE_LATE_TRIGGER: lateTrigger, FAKE_RC: String(rc), FAKE_PASS_FIRST: String(passFirst) },
  });
  return { ...r, calls: readFileSync(calls, 'utf8').split('\n').length - 1 };
};
// The template and the runners copied from it that tell a lost connection from a failed check.
const RUNNERS = [
  '_template', '00693', '00694', '00695', '00696', '00698', '00699',
  '00700', '00701', '00702', '00703', '00704', '00705', '00708', '00710', '00711', '00712',
  '00713', '00715', '00723', '00724', '00725', '00726', '00727', '00728', '00729', '00730',
  '00731', '00732', '00734', '00736', '00737', '00738', '00741', '00743', '00745',
];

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
for (const folder of ['00698', '00699', '00702', '00704', '00711', '00715', '00725', '00729', '00743']) {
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

// These runners keep different failure labels: 00731 prints directly, while 00734 and 00741
// insert the label into rehearsal._t_fail. Check their exact messages without weakening the
// assertions above for runners that accumulate "raised an error after a CRLF copy".
for (const [folder, failure] of [
  ['00731', 'N2 tests.sql raised an error'],
  ['00734', 'N2 tests.sql runs on the CRLF copy'],
  ['00741', 'N1 tests.sql runs on the CRLF copy'],
]) {
  test(`${folder}/run.sh: infrastructure errors on the CRLF copy cannot become a FAIL`, () => {
    const file = readdirSync(join(ROOT, 'supabase/migrations')).find((f) => f.startsWith(`${folder}_`));
    const migration = join(ROOT, 'supabase/migrations', file);

    for (const rc of [1, 2, 137]) {
      const broken = realRunner(folder, migration, { rc, passFirst: 1 });
      assert.equal(broken.calls, 2);
      assert.equal(broken.status, 2, broken.stdout + broken.stderr);
      assert.equal(broken.stdout, '');
      assert.match(broken.stderr, new RegExp(`could not run tests\\.sql \\(psql exited ${rc}\\)`));
    }

    const raised = realRunner(folder, migration, { rc: 3, passFirst: 1 });
    assert.equal(raised.calls, 2);
    assert.equal(raised.status, 1, raised.stdout + raised.stderr);
    assert.ok(raised.stdout.split('\n').includes(`FAIL ${failure}`), raised.stdout);
  });
}

test('00731/run.sh: the third run of tests.sql also preserves infrastructure errors', () => {
  const file = readdirSync(join(ROOT, 'supabase/migrations')).find((f) => f.startsWith('00731_'));
  const migration = join(ROOT, 'supabase/migrations', file);

  for (const rc of [1, 2, 137]) {
    const broken = realRunner('00731', migration, { rc, passFirst: 2 });
    assert.equal(broken.calls, 3);
    assert.equal(broken.status, 2, broken.stdout + broken.stderr);
    assert.equal(broken.stdout, '');
    assert.match(broken.stderr, new RegExp(`could not run tests\\.sql \\(psql exited ${rc}\\)`));
  }

  const raised = realRunner('00731', migration, { rc: 3, passFirst: 2 });
  assert.equal(raised.calls, 3);
  assert.equal(raised.status, 1, raised.stdout + raised.stderr);
  assert.equal(raised.stdout, 'FAIL N3 tests.sql raised an error\n');
});
