// Tests for scripts/ci/rehearse-changed-migrations.mjs on throwaway repositories with fake
// run.sh scripts, so the RED and GREEN rules are checked without a Postgres server.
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

test('a connection lost while the real template runs tests.sql is not accepted as RED', () => {
  // One psql for the cleanup (its SQL comes on stdin) and for the template, whose first tests.sql
  // (the RED run) loses the connection; the second (GREEN) works.
  const lab = mkdtempSync(join(tmpdir(), 'template-psql-'));
  after(() => rmSync(lab, { recursive: true, force: true }));
  writeFileSync(
    join(lab, 'psql'),
    `#!/usr/bin/env bash
case " $* " in *" -c "*|*" -f "*) ;; *) cat > /dev/null; exit 0 ;; esac
for a in "$@"; do
  case "$a" in */tests.sql)
    echo x >> "$TEMPLATE_CALLS"
    [ "$(wc -l < "$TEMPLATE_CALLS")" -gt 1 ] || { echo "psql: error: server closed the connection unexpectedly" >&2; exit 2; } ;;
  esac
done
`,
    { mode: 0o755 },
  );
  writeFileSync(join(lab, 'calls'), '');
  branch('red-disconnected', '00016', 'exit 1', GOOD_GREEN);
  write('supabase/tests/00016/run.sh', readFileSync(join(ROOT, 'supabase/tests/_template/run.sh'), 'utf8'));
  commit('the real template');
  const r = cli({ env: { PGBIN: lab, TEMPLATE_CALLS: join(lab, 'calls') } });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /00016\/run\.sh none exited 2 without a FAIL line/);
  assert.match(r.stdout, /1 rehearsal\(s\) run, 1 problem\(s\)/);
  assert.equal(readFileSync(join(lab, 'calls'), 'utf8').split('\n').length - 1, 2, 'RED and GREEN each ran tests.sql once');
});

// The real runners with a stand-in psql (PGBIN), so their exit codes are checked without a server.
// A call that runs tests.sql exits with FAKE_RC, after letting the first FAKE_PASS_FIRST such calls
// through. Every other call succeeds and prints nothing, except a count of pg_locks, which reads 1:
// 00743 waits for another session to hold a lock before its L checks, and would stop with exit 2.
// 00795 stops with exit 2 without its three stops on each ride, and 00798, 00810 and 00814 wait until
// another session shows in pg_stat_activity. 00798 also needs its racing delete refused to reach N1.
// 00732 also checks its scaffold's two body hashes before it can run tests.sql.
// 00816 reaches its CRLF copy (N2) only after the migration refuses a body it does not know (N1, kept
// in FAKE_BODY_CHANGED) and a broken condition (N3, a statement in the same call). 00828 reaches its copy
// (R2) only if each of its P1 and P2 statements stops the migration with the message it looks for; and it
// polls for the session it left in the background, so that poll waits here until that session came: the
// copy is then always the same call. 00820 reads its function before and after it changes it, and stops with
// exit 2 if the two are the same: each of those reads gives another answer here.
// 00731 must refuse N1's late trigger to reach its CRLF checks; remember that setup for the next
// migration call (matched without a slash: on Windows the path reaches bash with backslashes). 00734 and 00741 record a tests.sql error in rehearsal._t_fail, so retain just
// those failure labels for the final read (their other negative checks are outside this fake).
// Outside FAKE_OLD every call is numbered (FAKE_SEQ). A call that gets the CRLF copy is written to
// FAKE_COPIES: by a file of the run's own TMPDIR (FAKE_COPY_MARK) with a carriage return in it, or by
// one in what it reads with -f - (00732 and 00805 pipe the copy).
// From call FAKE_LOST_FROM on, every call loses its connection (exit 2), as when the server goes away.
// FAKE_LOST_ONLY loses only that call, as a server that comes back; not a DROP DATABASE of its own, the
// last thing a runner does, which answers nothing. 00815 must read back a body with carriage
// returns (N2) and the one that 00702 leaves (N4), or it stops with exit 2.
const fake = mkdtempSync(join(tmpdir(), 'fake-psql-'));
after(() => rmSync(fake, { recursive: true, force: true }));
writeFileSync(
  join(fake, 'psql'),
  `#!/usr/bin/env bash
if [ -n "\${FAKE_OLD:-}" ]; then
  query=""; file=""; database=""; previous=""; transaction=0
  for a in "$@"; do
    [ "$previous" != -c ] || query="$query $a"
    [ "$previous" != -f ] || file="$a"
    [ "$previous" != -d ] || database="$a"
    [ "$a" != -1 ] || transaction=1
    previous="$a"
  done
  if [ "$file" = - ]; then query="$(cat)"; fi
  case "$query" in *"DROP DATABASE"*|*"CREATE DATABASE"*) exit "\${FAKE_CREATE_RC:-0}" ;; esac
  case "$file" in
    *scaffold*|*seed.sql|*extra.sql|*live-bodies.sql) exit "\${FAKE_SCAFFOLD_RC:-0}" ;;
    -) case "$query" in *"CREATE SCHEMA"*|*"CREATE EXTENSION"*|*"CREATE OR REPLACE FUNCTION"*|*"CREATE TABLE"*) exit "\${FAKE_SCAFFOLD_RC:-0}" ;; esac ;;
    *tests.sql) ;;
    ?*) exit 0 ;;
  esac
  if [ "$FAKE_638_BODY_HASHES" = 1 ]; then
    case "$query" in
      *"SELECT string_agg(proname || '=' || md5(prosrc)"*)
        if [ "$database" = pr638base ]; then
          echo 'notify_payment_intent_failure=9d1708844cefd005f66fd750b722ff46,notify_rider_gps_override_request=e702e178b3abc97548db19a219280ab1'
        else
          echo 'notify_payment_intent_failure=b8b2e9be09e55766cbdd1406fa9d6121,notify_rider_gps_override_request=919ef4587bcf09fcc9690b63d5a375ea'
        fi
        exit 0 ;;
    esac
  fi
  case "$query" in *"CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto"*) exit "\${FAKE_SCAFFOLD_RC:-0}" ;; esac
  [ "$transaction" = 0 ] || exit 0
  # 00626 validates this scaffold prerequisite before its first behavioral check.
  case "$query" in
    *"SELECT count(*) FROM pg_policy WHERE polrelid"*) echo 4; exit 0 ;;
    *"SELECT count(*) FROM public.wait_grid"*)
      if [ "$FAKE_RC" = 0 ]; then echo 192; exit 0; fi ;;
  esac
  if [ "$FAKE_RC" = 0 ]; then
    case "$query" in
      *"pg_stat_activity"*"backend_start"*) echo 3; exit 0 ;;
      *"pg_stat_activity"*"application_name IN ('pg_cron', 'zz-api')"*) echo 5; exit 0 ;;
      *"pg_stat_activity"*|*"test_picked"*|*"test_started"*) echo t; exit 0 ;;
    esac
  fi
  echo x >> "$FAKE_CALLS"
  [ "$(wc -l < "$FAKE_CALLS")" -gt "$FAKE_PASS_FIRST" ] || exit 0
  printf '%s' "$FAKE_CHECK_OUTPUT"
  exit "$FAKE_RC"
fi
echo x >> "$FAKE_SEQ"
call=$(wc -l < "$FAKE_SEQ"); call=$((call))
previous=""
for a in "$@"; do
  case "$a" in *"$FAKE_COPY_MARK"*)
    if [ -f "$a" ] && grep -qU $'\\r' "$a"; then printf '%s\t%s\n' "$call" "$a" >> "$FAKE_COPIES"; break; fi ;; esac
  if [ "$previous" = -f ] && [ "$a" = - ]; then
    case "$(cat)" in *$'\r'*) printf '%s\t-\n' "$call" >> "$FAKE_COPIES"; break ;; esac
  fi
  previous="$a"
done
drops=0; case "$*" in *"CREATE DATABASE"*) ;; *"DROP DATABASE"*) drops=1 ;; esac
if { [ "$call" -eq "$FAKE_LOST_ONLY" ] && [ "$drops" = 0 ]; } || { [ "$FAKE_LOST_FROM" -gt 0 ] && [ "$call" -ge "$FAKE_LOST_FROM" ]; }; then
  echo "$call" >> "$FAKE_LOST"
  echo "psql: error: server closed the connection unexpectedly (substitute psql, call $call)" >&2
  exit 2
fi
broken=""
for a in "$@"; do
  case "$a" in
    */tests.sql)
      echo x >> "$FAKE_CALLS"
      [ "$(wc -l < "$FAKE_CALLS")" -le "$FAKE_PASS_FIRST" ] || exit "$FAKE_RC" ;;
    *"FROM pg_locks"*) echo 1 ;;
    *"position(chr(13) IN prosrc) > 0"*) echo t ;;
    "SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.notify_ride_status_change()'::regprocedure") echo 77b86ba35c66e0b7d75f1dfd7a4d4277 ;;
    *"SELECT EXISTS (SELECT "*"FROM pg_stat_activity"*) echo t ;;
    *"SELECT count(*) FROM pg_stat_activity"*"wait_event = 'PgSleep'"*) echo 1 ;;
    *"SELECT count(*) FROM public.ride_waypoints WHERE ride_id"*) echo '3|3' ;;
    *"DELETE FROM public.promotions WHERE id"*) echo 'ERROR: todavía no salió' >&2; exit 3 ;;
    *"concat_ws('|', proname, md5(prosrc)"*) echo "read in call $call" ;;
    *"the second session never waited for the first"*|*"nobody waited"*) touch "$FAKE_SECOND_SESSION" ;;
    *"SELECT count(*) FROM pg_stat_activity"*"query LIKE 'DO %'"*)
      for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do [ -f "$FAKE_SECOND_SESSION" ] && break; sleep 0.05; done
      if [ -f "$FAKE_SECOND_SESSION" ]; then rm -f "$FAKE_SECOND_SESSION"; echo 1; else echo 0; fi ;;
    *"SELECT promo_code_id FROM public.campaigns WHERE id"*) echo 91000000-0000-4000-8000-0000000000a2 ;;
    *"proname = 'send_gift';"*"'BEGIN  -- another change'"*) broken='00828: send_gift has an unknown body' ;;
    *"proname = 'recharge_driver_quota';"*"'BEGIN  -- another change'"*) broken='00828: recharge_driver_quota has an unknown body' ;;
    "GRANT EXECUTE ON FUNCTION public.send_gift"*|"REVOKE EXECUTE ON FUNCTION public.send_gift"*|"GRANT EXECUTE ON FUNCTION public.recharge_driver_quota"*)
      broken='00828 check: wrong grants' ;;
    "CREATE FUNCTION public.send_gift(uuid)"*) broken='00828 check: another signature exists' ;;
    "ALTER FUNCTION public.send_gift"*) broken='00828 check: unexpected function' ;;
    *00828_*.sql) if [ -n "$broken" ]; then echo "$broken" >&2; exit 3; fi ;;
    *"EXECUTE replace(d, 'BEGIN' || chr(10), 'BEGIN  -- another change'"*) touch "$FAKE_BODY_CHANGED" ;;
    *"EXECUTE replace(d, 'BEGIN  -- another change'"*) rm -f "$FAKE_BODY_CHANGED" ;;
    *"SELECT string_agg(proname || md5(prosrc), ',' ORDER BY proname)"*)
      if [ -f "$FAKE_BODY_CHANGED" ]; then echo changed; else echo known; fi ;;
    "GRANT EXECUTE ON FUNCTION public.accept_ride_v2"*) broken='wrong grants' ;;
    "ALTER TABLE public.rides DROP CONSTRAINT rides_service_type_fkey") broken='rides.service_type no longer references' ;;
    "ALTER FUNCTION public.complete_ride_and_pay"*) broken='unexpected function body' ;;
    *00816_*.sql)
      if [ -n "$broken" ] || [ -f "$FAKE_BODY_CHANGED" ]; then echo "00816 check: $broken" >&2; exit 3; fi ;;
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
// A few early runners use the cluster tools rather than SQL to create the database.
for (const command of ['createdb', 'dropdb']) {
  writeFileSync(join(fake, command), '#!/usr/bin/env bash\nexit "${FAKE_CREATE_RC:-0}"\n', { mode: 0o755 });
}
const realRunner = (folder, target, { rc, passFirst = 0, old = false, scaffoldRc = 0, createRc = 0, checkOutput = '', bodyHashes638 = false, lostFrom = 0, lostOnly = 0, noTmp = false }) => {
  const calls = join(fake, 'calls');
  const failures = join(fake, 'failures');
  const lateTrigger = join(fake, 'late-trigger');
  const bodyChanged = join(fake, 'body-changed');
  const secondSession = join(fake, 'second-session');
  const seq = join(fake, 'seq');
  const copies = join(fake, 'copies');
  const lostCalls = join(fake, 'lost');
  for (const file of [calls, failures, seq, copies, lostCalls]) writeFileSync(file, '');
  for (const file of [lateTrigger, bodyChanged, secondSession]) rmSync(file, { force: true });
  // An empty TMPDIR of its own, so a file the run leaves behind shows. Its name marks the copy.
  const tmp = mkdtempSync(join(fake, 'tmp-'));
  const r = spawnSync('bash', [join(ROOT, 'supabase/tests', folder, 'run.sh'), target], {
    encoding: 'utf8',
    timeout: 60000,
    env: { ...process.env, PGBIN: fake, PG_BIN: fake, TMPDIR: noTmp ? join(tmp, 'missing') : tmp, FAKE_CALLS: calls, FAKE_FAILURES: failures,
      FAKE_CHECK_OUTPUT: checkOutput, FAKE_OLD: old ? '1' : '', FAKE_SCAFFOLD_RC: String(scaffoldRc), FAKE_CREATE_RC: String(createRc),
      FAKE_638_BODY_HASHES: bodyHashes638 ? '1' : '0',
      FAKE_SEQ: seq, FAKE_COPIES: copies, FAKE_COPY_MARK: `${basename(tmp)}/`,
      FAKE_LOST_FROM: String(lostFrom), FAKE_LOST_ONLY: String(lostOnly), FAKE_LOST: lostCalls,
      ...(old ? { PSQL: `${join(fake, 'psql')} -h 127.0.0.1 -p 5433 -U pgtest`,
        PATH: `${fake}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH}` } : {}),
      FAKE_LATE_TRIGGER: lateTrigger, FAKE_BODY_CHANGED: bodyChanged, FAKE_SECOND_SESSION: secondSession, FAKE_RC: String(rc), FAKE_PASS_FIRST: String(old ? (OLD_SETUP_CALLS[folder] ?? 0) : passFirst) },
  });
  assert.ifError(r.error);
  const lines = (file) => readFileSync(file, 'utf8').split('\n').filter(Boolean);
  const left = readdirSync(tmp);
  rmSync(tmp, { recursive: true, force: true });
  return {
    ...r,
    calls: readFileSync(calls, 'utf8').split('\n').length - 1,
    sequence: lines(seq).length,
    lost: lines(lostCalls).length,
    left,
    // [call number, argument] of every call that got the copy ('-' when it came on stdin).
    copies: lines(copies).map((line) => [Number(line.split('\t')[0]), line.split('\t').slice(1).join('\t')]),
  };
};
// The template and the runners copied from it that tell a lost connection from a failed check: by
// name, so that one that loses its run_tests fails here, plus every runner that defines run_tests,
// so that a later copy of the template is covered without editing this list.
const RUNNERS = [
  ...new Set([
    '_template', '00693', '00694', '00695', '00696', '00698', '00699',
    '00700', '00701', '00702', '00703', '00704', '00705', '00708', '00710', '00711', '00712',
    '00713', '00715', '00723', '00724', '00725', '00726', '00727', '00728', '00729', '00730',
    '00731', '00732', '00734', '00736', '00737', '00738', '00739', '00740', '00741', '00743', '00745',
    ...readdirSync(join(ROOT, 'supabase/tests')).filter((folder) => {
      const file = join(ROOT, 'supabase/tests', folder, 'run.sh');
      return existsSync(file) && /^run_tests\(\)/m.test(readFileSync(file, 'utf8'));
    }),
  ]),
];

for (const folder of RUNNERS) {
  test(`${folder}/run.sh: only an error raised by tests.sql is a FAIL`, () => {
    const passed = realRunner(folder, 'none', { rc: 0 });
    assert.equal(passed.status, 0, passed.stdout + passed.stderr);
    // 00805 says after it how many checks ran.
    assert.match(passed.stdout, /^PASS( \(.*\))?\n$/);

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

// --- The CRLF copy ---
// A rehearsal that applies a copy of its migration with Windows line ends writes that copy to a
// file. It must be gone however the rehearsal ends (they run on a developer's machine too), and an
// error of the machine or of the connection must be exit 2, never a FAIL nor a PASS. The rule is
// from 00698 on: the older rehearsals were written before it and are left as they were.
const TESTS = join(ROOT, 'supabase/tests');
const FIRST_WITH_THE_RULE = '00698';
const migrationOf = (folder) =>
  join(ROOT, 'supabase/migrations', readdirSync(join(ROOT, 'supabase/migrations')).find((f) => f.startsWith(`${folder}_`)));
// What makes the Windows line ends: sed, perl or python. Whatever writes them is found, by any name
// of the file, of its folder or of the function around it.
const MAKES_CRLF = /s\/\$\/\\r\/|s\/\\n\/\\r\\n\/|replace\(b'\\n', ?b'\\r\\n'\)/;
// files: { name: source } of the scripts of one rehearsal. A copy that is piped has no file.
function copyWriters(files) {
  const found = [];
  for (const [name, source] of Object.entries(files)) {
    let start = 0;
    for (const line of source.split('\n')) {
      const makes = MAKES_CRLF.exec(line);
      if (makes && !/^\s*#/.test(line)) {
        const rest = line.slice(makes.index);
        const to = />\s*"\$\{?(\w+)\}?(?:\/[^"]*)?"/.exec(rest) ?? (/\.write\(/.test(line) ? /"\$\{?(\w+)\}?(?:\/[^"]*)?"\s*$/.exec(rest) : null);
        found.push({ name, line: line.trim(), variable: to?.[1] ?? null, at: start + makes.index });
      }
      start += line.length + 1;
    }
  }
  return found;
}
// The scripts that run in one shell with this one: the ones it loads (". lib.sh") and the ones that load it. Another
// script of the folder has its own variables and its own trap, whatever their names (00821 has two with a $TMP).
function sameShell(files, name) {
  const loads = (from, to) => new RegExp(`(?:^|[;&|\\s])(?:\\.|source) "?[^"\\s;]*\\b${to.replace('.', '\\.')}"?(?:[\\s;]|$)`, 'm').test(files[from]);
  const found = [name];
  for (let i = 0; i < found.length; i += 1) {
    for (const other of Object.keys(files)) {
      if (!found.includes(other) && (loads(found[i], other) || loads(other, found[i]))) found.push(other);
    }
  }
  return found.map((file) => [file, files[file]]);
}
// Why the file of a copy could stay behind, or be written nowhere. Empty when it cannot.
function copyProblems(files, { name, variable, at }) {
  const sources = sameShell(files, name);
  // crlf="$copies/crlf.sql": the folder is what has to go.
  const folder = sources.map(([, s]) => new RegExp(`\\b${variable}="\\$\\{?(\\w+)\\}?/`).exec(s)?.[1]).find(Boolean) ?? variable;
  const made = sources.map(([file, source]) => ({ file, source, by: new RegExp(`\\b${folder}="?\\$\\(mktemp(?: -d)?\\)"?( \\|\\| (?:exit 2|\\{[^}]*exit 2; \\}))?`).exec(source) }))
    .find((m) => m.by);
  if (!made) return [`$${folder} is not made with mktemp`];
  const problems = made.by[1] ? [] : [`a failed mktemp of $${folder} does not stop it with exit 2`];
  const removes = (trap) => {
    const body = trap[2] ? new RegExp(`(?:^|\\n)\\s*${trap[2]} ?\\(\\) ?\\{([\\s\\S]*?)\\}`).exec(made.source)?.[1] ?? '' : trap[1];
    return new RegExp(`\\brm -r?f [^;]*"\\$\\{?${folder}(?::-)?\\}?"`).test(body);
  };
  const traps = [...made.source.matchAll(/\btrap (?:'([^']*)'|(\w+)) EXIT\b/g)];
  const first = traps.findIndex(removes);
  if (first === -1) return [...problems, `no trap on EXIT removes $${folder}`];
  if (made.file === name && traps[first].index > at) problems.push('the trap is set after the copy is written');
  // A later trap on EXIT replaces it, so it must remove the copy too.
  for (const trap of traps.slice(first + 1)) if (!removes(trap)) problems.push(`a later trap drops the copy: ${trap[0]}`);
  return problems;
}
const scriptsOf = (folder) => Object.fromEntries(readdirSync(join(TESTS, folder)).filter((f) => f.endsWith('.sh'))
  .map((f) => [f, readFileSync(join(TESTS, folder, f), 'utf8').replace(/\r\n/g, '\n')]));
const COPIES = readdirSync(TESTS).filter((f) => /^\d{5}$/.test(f) && f >= FIRST_WITH_THE_RULE).map((folder) => {
  const files = scriptsOf(folder);
  return { folder, files, writers: copyWriters(files) };
}).filter((c) => c.writers.length > 0);
// After the run, nothing is left in its TMPDIR.
const assertNothingLeft = (run) => assert.deepEqual(run.left, [], `left in TMPDIR\n${run.stdout}${run.stderr}`);

test('the writers of a CRLF copy are found in any of the ways there are, and what could leave it behind is said', () => {
  const T = '|| { echo "could not create a temporary file" >&2; exit 2; }';
  const of = (source, more = {}) => {
    const files = { 'run.sh': source, ...more };
    return copyWriters(files).map((w) => (w.variable ? copyProblems(files, w).join('; ') : 'piped'));
  };
  const good = [
    `tmp="$(mktemp)" ${T}; trap 'rm -f "$tmp"' EXIT\nsed 's/$/\\r/' "$MIG" > "$tmp"\n`,
    `OUT="$(mktemp -d)" || exit 2\ntrap 'rm -rf "$OUT"; drop' EXIT\nperl -pe 's/\\n/\\r\\n/' "$MIG" > "$OUT/crlf.sql"\n`,
    `copies="$(mktemp -d)" ${T}; trap 'rm -rf "$copies"' EXIT\nwindows="$copies/w.sql"; sed 's/\\r$//; s/$/\\r/' "$1" > "$windows"\n`,
    `cleanup() {\n  rm -f "$W"\n}\nW="$(mktemp)" ${T}\ntrap cleanup EXIT\n"$PY" -c "open(sys.argv[2],'wb').write(d.replace(b'\\n',b'\\r\\n'))" "$MIG" "$W"\n`,
  ];
  for (const source of good) assert.deepEqual(of(source), [''], source);
  // The helper of another script of the folder, with the folder that run.sh made.
  assert.deepEqual(of(`TMP="$(mktemp -d)" ${T}\ntrap 'rm -rf "$TMP"' EXIT\n. lib.sh\n`, { 'lib.sh': `any_name() { sed 's/$/\\r/' "$MIG" > "$TMP/x.sql"; }\n` }), ['']);
  // Another script of the folder that runs on its own says nothing about this one, with the same names or not.
  assert.match(of(`TMP="$(mktemp -d)" ${T}\nsed 's/$/\\r/' "$MIG" > "$TMP/x.sql"\n./other.sh "$MIG"\n`, { 'other.sh': `TMP="$(mktemp -d)" ${T}\ntrap 'rm -rf "$TMP"' EXIT\n` })[0], /no trap on EXIT/);
  assert.deepEqual(of(`apply - < <(sed 's/$/\\r/' "$MIG")\n`), ['piped']);
  for (const [source, why] of [
    [`tmp="$(mktemp)"; trap 'rm -f "$tmp"' EXIT\nsed 's/$/\\r/' "$MIG" > "$tmp"\n`, /failed mktemp/],
    [`tmp="$(mktemp)" ${T}\nsed 's/$/\\r/' "$MIG" > "$tmp"\nrm -f "$tmp"\n`, /no trap on EXIT/],
    [`tmp="$(mktemp)" ${T}\nsed 's/$/\\r/' "$MIG" > "$tmp"\ntrap 'rm -f "$tmp"' EXIT\n`, /after the copy is written/],
    [`tmp="$(mktemp)" ${T}; trap 'rm -f "$tmp"' EXIT\nsed 's/$/\\r/' "$MIG" > "$tmp"\nbad="$(mktemp)"; trap 'rm -f "$bad"' EXIT\n`, /later trap/],
    [`tmp="$DIR/.copy.sql"; trap 'rm -f "$tmp"' EXIT\nsed 's/$/\\r/' "$MIG" > "$tmp"\n`, /not made with mktemp/],
    [`any() { local d; d="$(mktemp -d)" ${T}; sed 's/$/\\r/' "$MIG" > "$d/x.sql"; }\n`, /no trap on EXIT/],
  ]) assert.match(of(source).join('\n'), why, source);
});

test('no rehearsal can leave its CRLF copy behind', () => {
  assert.ok(COPIES.length >= 70, `only ${COPIES.length} found: ${COPIES.map((c) => c.folder).join(' ')}`);
  const found = COPIES.flatMap(({ folder, files, writers }) => writers.filter((w) => w.variable)
    .flatMap((w) => copyProblems(files, w).map((p) => `${folder}/${w.name}: ${p}`)));
  assert.deepEqual(found, []);
});

// The ones copied from the template: they define run_tests, make the copy in run.sh and say PASS or FAIL once, at the end.
const COPY_RUNNERS = COPIES.filter((c) => /^run_tests\(\)/m.test(c.files['run.sh']) && c.writers.some((w) => w.name === 'run.sh')).map((c) => c.folder);
test('the runners copied from the template are among them', () => {
  for (const folder of ['00698', '00699', '00702', '00704', '00710', '00711', '00712', '00715', '00723', '00725',
    '00728', '00729', '00730', '00731', '00732', '00734', '00737', '00738', '00741', '00743', '00744', '00775',
    '00777', '00778', '00784', '00794', '00798', '00799', '00813', '00816', '00819', '00820', '00822', '00828',
    '00829', '00854', '00861']) assert.ok(COPY_RUNNERS.includes(folder), `${folder} is not in ${COPY_RUNNERS.join(' ')}`);
});

// The rest say PASS or FAIL as they go, and some of their checks fail with a psql that answers nothing. A lost
// call must add nothing to what the run with none lost said. These stop before their copy, at an answer
// that only a server has: production's bodies, or a refusal.
const NOT_REACHED = ['00814', '00834', '00844', '00851', '00852', '00855'];
// The scripts of a folder that its run.sh loads or runs, itself included. One that is started by hand (a negative.sh
// that calls run.sh) is not of that run: only the rule on its file is checked, above.
function ofTheRun(files) {
  const found = ['run.sh'];
  for (let i = 0; i < found.length; i += 1) {
    const code = files[found[i]].split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');
    for (const name of Object.keys(files)) if (!found.includes(name) && code.includes(`/${name}`)) found.push(name);
  }
  return found;
}
test('a script that run.sh does not start is not part of its run', () => {
  assert.deepEqual(ofTheRun({ 'run.sh': '. "$DIR/lib.sh"\n# see "$DIR/negative.sh"\n', 'lib.sh': '"$DIR/extra.sh" "$MIG"\n', 'extra.sh': '', 'negative.sh': 'bash "$DIR/run.sh"\n' }), ['run.sh', 'lib.sh', 'extra.sh']);
});
const OTHER_RUNNERS = COPIES.filter((c) => !COPY_RUNNERS.includes(c.folder) && !NOT_REACHED.includes(c.folder) && c.writers.some((w) => ofTheRun(c.files).includes(w.name)))
  .map((c) => c.folder);
test('every folder that makes a CRLF copy is one of those', () => {
  for (const folder of [...NOT_REACHED, '00707', '00709', '00714', '00716', '00717', '00718', '00719', '00720', '00721', '00722', '00733',
    '00773', '00787', '00821', '00831', '00840', '00842', '00845', '00853']) {
    assert.ok(COPIES.some((c) => c.folder === folder), folder);
    assert.equal(OTHER_RUNNERS.includes(folder), !NOT_REACHED.includes(folder), folder);
  }
  for (const folder of NOT_REACHED) {
    const full = realRunner(folder, migrationOf(folder), { rc: 0 });
    assert.equal(full.copies.length, 0, `${folder} gets to its copy now: take it out of NOT_REACHED`);
  }
});

for (const folder of [...COPY_RUNNERS, ...OTHER_RUNNERS]) {
  // The call that got the copy is found on a run where psql succeeds at everything. Then the server goes
  // away just before it, at it and just after it, or for one call only: the one before, that one or one of
  // the next three, which read what the copy left. Exit 2, no FAIL, nothing left.
  test(`${folder}/run.sh: a lost connection around the CRLF copy is exit 2, and nothing is left`, () => {
    const migration = migrationOf(folder);
    const full = realRunner(folder, migration, { rc: 0 });
    assert.notEqual(full.copies.length, 0, `psql never got the copy: teach the substitute the answer it stops at, or add the folder to NOT_REACHED\n${full.stdout}${full.stderr}`);
    assert.ok([0, 1].includes(full.status), `exit ${full.status}\n${full.stdout}${full.stderr}`);
    assertNothingLeft(full);
    const [given] = full.copies[0];
    const said = (run) => run.stdout.split('\n').filter((line) => /^(FAIL|PASS)/.test(line));
    const before = COPY_RUNNERS.includes(folder) ? [] : said(full);
    const saysNothing = (run, why) => assert.deepEqual(said(run).filter((line) => !before.includes(line)), [], why);
    for (const how of [{ lostFrom: given - 1 }, { lostFrom: given }, { lostFrom: given + 1 },
      { lostOnly: given - 1 }, { lostOnly: given }, { lostOnly: given + 1 }, { lostOnly: given + 2 }, { lostOnly: given + 3 }]) {
      const which = JSON.stringify(how);
      const lost = realRunner(folder, migration, { rc: 0, ...how });
      if ((how.lostFrom ?? how.lostOnly) >= given) assert.equal(lost.copies[0]?.[0], given, `the call that got the copy moved\n${lost.stdout}${lost.stderr}`);
      assertNothingLeft(lost);
      // The call before the copy or one after it can be a drop of its database, or there is none: then nothing was lost.
      if (how.lostOnly && how.lostOnly !== given && lost.lost === 0) {
        assert.equal(lost.status, full.status, which);
        continue;
      }
      assert.equal(lost.status, 2, `${which}: exit ${lost.status}\n${lost.stdout}${lost.stderr}`);
      saysNothing(lost, which);
    }
    // No place for a temporary file: it is not a FAIL of the migration either.
    const nowhere = realRunner(folder, migration, { rc: 0, noTmp: true });
    if (nowhere.status !== full.status || nowhere.stderr.includes('mktemp')) {
      assert.equal(nowhere.status, 2, `no TMPDIR: exit ${nowhere.status}\n${nowhere.stdout}${nowhere.stderr}`);
      saysNothing(nowhere, 'no TMPDIR');
    }
  });
}

// 00731 keeps what its checks found in a table: a read of it that is lost is not "nothing found".
test('00731/run.sh: any call lost once from its CRLF copy on is exit 2', () => {
  const migration = migrationOf('00731');
  const full = realRunner('00731', migration, { rc: 0 });
  const [given] = full.copies[0];
  assert.ok(full.sequence > given);
  for (let call = given; call <= full.sequence; call += 1) {
    const lost = realRunner('00731', migration, { rc: 0, lostOnly: call });
    assert.equal(lost.status, lost.lost === 0 ? full.status : 2, `call ${call}: exit ${lost.status}\n${lost.stdout}${lost.stderr}`);
    assertNothingLeft(lost);
  }
});

// The CRLF copy is N1 of these runners, N6 of 00725's.
for (const folder of ['00698', '00699', '00702', '00704', '00711', '00715', '00725', '00729', '00743', '00778']) {
  test(`${folder}/run.sh: the same rule on the second run of tests.sql, after the CRLF copy`, () => {
    const migration = migrationOf(folder);

    // 2: the connection was lost. 1: psql could not run the file. 137: psql was killed.
    for (const rc of [1, 2, 137]) {
      const lost = realRunner(folder, migration, { rc, passFirst: 1 });
      assert.equal(lost.calls, 2);
      assert.equal(lost.status, 2, lost.stdout + lost.stderr);
      assert.equal(lost.stdout, '');
      assert.match(lost.stderr, new RegExp(`could not run tests\\.sql \\(psql exited ${rc}\\)`));
      assertNothingLeft(lost);
    }

    const raised = realRunner(folder, migration, { rc: 3, passFirst: 1 });
    assert.equal(raised.calls, 2);
    assert.equal(raised.status, 1, raised.stdout + raised.stderr);
    assert.match(raised.stdout, /^FAIL N\d+ tests\.sql raised an error after a CRLF copy$/m);
    assertNothingLeft(raised);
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
      assertNothingLeft(broken);
    }

    const raised = realRunner(folder, migration, { rc: 3, passFirst: 1 });
    assert.equal(raised.calls, 2);
    assert.equal(raised.status, 1, raised.stdout + raised.stderr);
    assert.ok(raised.stdout.split('\n').includes(`FAIL ${failure}`), raised.stdout);
    assertNothingLeft(raised);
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

// Legacy runners use their own SQL assertions instead of run_tests.
// Successful fixture writes made with -c after loading scaffold files, before the first check.
// 00689 also changes default privileges; the remaining runners make one fixture write each.
const OLD_SETUP_CALLS = {
  '00599': 1, '00600': 1, '00605': 1, '00607': 1, '00609': 1, '00614': 1, '00616': 1, '00617': 1, '00620': 1,
  '00622': 1, '00627': 1, '00629': 1, '00639': 1, '00642': 1, '00644': 1,
  '00645': 1, '00647': 1, '00649': 1, '00650': 1, '00651': 1, '00653': 1,
  '00655': 1, '00657': 1, '00658': 1, '00659': 1, '00660': 1, '00663': 1,
  '00665': 1, '00674': 1, '00681': 1, '00686': 1, '00689': 2, '00692': 1,
  '00697': 1, '00707': 1,
};
const OLD_RUNNERS = [
  '00591', '00592', '00594', '00595', '00596', '00597', '00598', '00599', '00600',
  '00601', '00604', '00605', '00606', '00607', '00608', '00609', '00610', '00611',
  '00612', '00613', '00614', '00615', '00616', '00617', '00618', '00619', '00620',
  '00621', '00622', '00624', '00625', '00626', '00627', '00628', '00629', '00630',
  '00631', '00632', '00633', '00634', '00635', '00636', '00638', '00639', '00640',
  '00642', '00643', '00644', '00645', '00646', '00647', '00648', '00649', '00650',
  '00651', '00652', '00653', '00654', '00655', '00656', '00657', '00658', '00659',
  '00660', '00661', '00663', '00664', '00665', '00666', '00668', '00670', '00671',
  '00672', '00673', '00674', '00675', '00676', '00677', '00679', '00680', '00681',
  '00683', '00686', '00688', '00689', '00690', '00692', '00697', '00707', '00709',
  '00714', '00716', '00717', '00718', '00719', '00720', '00721', '00722', '00733',
  '00735', '00773', 'fleet-review',
];

for (const folder of OLD_RUNNERS) {
  test(`${folder}/run.sh: legacy checks distinguish infrastructure failures from RED`, async () => {
    // Yield between runners so progress remains visible during the synchronous child runs.
    await new Promise((resolve) => setImmediate(resolve));
    const syntax = spawnSync('bash', ['-n', join(ROOT, 'supabase/tests', folder, 'run.sh')], { encoding: 'utf8' });
    assert.equal(syntax.status, 0, syntax.stderr);
    for (const rc of [2, 126, 137]) {
      const broken = realRunner(folder, 'none', { rc, old: true });
      assert.equal(broken.status, 2, `psql ${rc}: ${broken.stdout}${broken.stderr}`);
      assert.doesNotMatch(broken.stdout + broken.stderr, /^FAIL/m);
      assert.match(broken.stderr, new RegExp(`could not run check .+ \\(psql exited ${rc}\\)`));
    }
    const empty = realRunner(folder, 'none', { rc: 0, old: true });
    assert.equal(empty.status, 1, empty.stdout + empty.stderr);
    assert.match(empty.stdout, /^FAIL/m);
    for (const options of [{ scaffoldRc: 3 }, { createRc: 1 }]) {
      const scaffold = realRunner(folder, 'none', { rc: 0, old: true, ...options });
      assert.equal(scaffold.status, 2, scaffold.stdout + scaffold.stderr);
      assert.doesNotMatch(scaffold.stdout + scaffold.stderr, /^FAIL/m);
      assert.ok(scaffold.stderr.trim(), 'setup diagnostic belongs on stderr');
    }
  });
}

// -c exits 1 for a SQL error. Permission-denied checks deliberately consume that output.
test('00610/run.sh: an expected SQL error remains a normal passing check', () => {
  const denied = realRunner('00610', 'none', {
    rc: 1, old: true, checkOutput: 'ERROR: permission denied for function check_driver_eligibility\n',
  });
  assert.equal(denied.status, 1, denied.stdout + denied.stderr);
  assert.match(denied.stdout, /^PASS  L1 /m);
  assert.doesNotMatch(denied.stderr, /could not run check/);
});

test('00610/run.sh: formatting retains a trailing empty row', () => {
  const rows = realRunner('00610', 'none', { rc: 0, old: true, checkOutput: 'scalar\n\n' });
  assert.equal(rows.status, 1, rows.stdout + rows.stderr);
  assert.match(rows.stdout, /^FAIL  S0 .*got \[scalar;\]/m);
});

test('00638/run.sh: continued calls retain their expected hashes before and after migration and CRLF', () => {
  const migration = join(ROOT, 'supabase/migrations/00638_tuteo_server_push_texts.sql');
  const result = realRunner('00638', migration, { rc: 0, old: true, bodyHashes638: true });
  // Only the three body-hash checks are modeled; the other SQL assertions still fail normally.
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /^PASS  F1 scaffold bodies are prod's \(md5 of 2026-10-07\)$/m);
  assert.match(result.stdout, /^PASS  T2 both bodies are the patched ones$/m);
  assert.match(result.stdout, /^PASS  N6b the CRLF copy leaves the same patched bodies$/m);
  assert.doesNotMatch(result.stderr, /command not found/);
});
