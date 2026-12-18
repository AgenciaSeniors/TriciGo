#!/usr/bin/env node
// Runs the migration rehearsals a PR needs (scripts/ci/lib/rehearsal-plan.mjs) against the
// Postgres of PGHOST/PGPORT (the runners default to 127.0.0.1:5433, user pgtest):
//   node scripts/ci/rehearse-changed-migrations.mjs --base origin/master --head HEAD
// Use a disposable cluster only. Each run drops all extra databases and user-created roles, so the
// cleanup refuses a host that is not local and a cluster whose postgres database lacks the comment
// tricigo-rehearsal-disposable (COMMENT ON DATABASE postgres IS 'tricigo-rehearsal-disposable').
// --head must be the checked-out commit: the plan reads git, the runners run from the working tree.
// RED: `run.sh none` must exit 1 and print a line starting with FAIL (the tests see the bug).
// GREEN: `run.sh <migration>` must exit 0. Each run may take up to 10 minutes; its output is
// shown while it runs.
// Exit 0: every rehearsal behaved. Exit 1: one failed, is missing or timed out. Exit 2: could not run.
import { spawn, spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { changedFiles, git, listTree, mergeBase, readBlobs } from '../lib/git-read.mjs';
import { planRehearsals } from './lib/rehearsal-plan.mjs';

// Ten minutes per run. REHEARSAL_RUN_TIMEOUT_MS overrides it (the tests use a short one).
const RUN_TIMEOUT_MS = Number(process.env.REHEARSAL_RUN_TIMEOUT_MS) > 0 ? Number(process.env.REHEARSAL_RUN_TIMEOUT_MS) : 10 * 60 * 1000;
// On Linux each run gets its own process group, so a timeout kills psql and the rest of what the
// runner started, not only bash. (Windows has no process groups; there only bash is killed.)
const OWN_GROUP = process.platform !== 'win32';

function fail(message) {
  console.error(`rehearse: ${message}`);
  process.exit(2);
}

// The cleanup is destructive, so it only touches a local cluster that was marked as disposable when
// it was created (the workflow marks its container). The runners default to the same local target.
const DISPOSABLE_MARK = 'tricigo-rehearsal-disposable';
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

// Roles outlive databases. Drop the databases first, including any extra template such as
// template_postgis. \gexec runs each non-null column separately, left to right, so DROP DATABASE
// is outside a transaction and each DROP OWNED runs in postgres before its DROP ROLE.
// OIDs below FirstNormalObjectId (16384) are reserved for built-in objects. The guard runs first:
// with ON_ERROR_STOP an unmarked cluster stops psql before any DROP.
const CLEANUP_SQL = String.raw`
SET search_path = pg_catalog;
DO $guard$
BEGIN
  IF shobj_description((SELECT oid FROM pg_database WHERE datname = 'postgres'), 'pg_database')
     IS DISTINCT FROM '${DISPOSABLE_MARK}' THEN
    RAISE EXCEPTION 'not a disposable rehearsal cluster: database postgres lacks the comment ${DISPOSABLE_MARK}';
  END IF;
END
$guard$;
SELECT CASE WHEN datistemplate THEN format('ALTER DATABASE %I IS_TEMPLATE false', datname) END,
       format('DROP DATABASE %I WITH (FORCE)', datname)
FROM pg_database
WHERE datname NOT IN ('postgres', 'template0', 'template1')
\gexec
SELECT format('DROP OWNED BY %I', rolname),
       format('DROP ROLE %I', rolname)
FROM pg_roles
WHERE oid >= 16384 AND rolname <> current_user AND rolname !~ '^pg_'
\gexec
`;

function cleanCluster(runner, arg) {
  const { PGHOST, PGHOSTADDR, PGPORT, PGUSER } = process.env;
  const host = PGHOST || '127.0.0.1';
  if (!LOCAL_HOSTS.has(host)) {
    fail(`refusing to clean ${host} before ${runner} ${arg}: the cleanup only runs on a local disposable cluster`);
  }
  // libpq connects to PGHOSTADDR instead of resolving PGHOST, so a local PGHOST proves nothing on its own.
  if (PGHOSTADDR && !LOCAL_HOSTS.has(PGHOSTADDR)) {
    fail(`refusing to clean PGHOSTADDR ${PGHOSTADDR} before ${runner} ${arg}: the cleanup only runs on a local disposable cluster`);
  }
  // A connection service (pg_service.conf) can set its own host or hostaddr and override both
  // checks above, for the cleanup and for every runner. Rehearsals never need one.
  for (const name of ['PGSERVICE', 'PGSERVICEFILE']) {
    if (process.env[name]) {
      fail(`refusing to clean with ${name} set before ${runner} ${arg}: a connection service can point at another host`);
    }
  }
  // Resolve PGBIN in the same shell as the runners, including Git Bash on Windows.
  const result = spawnSync('bash', [
    '-c', 'exec "${PGBIN:-/usr/lib/postgresql/16/bin}/psql" "$@"', 'psql',
    '-h', host, '-p', PGPORT || '5433', '-U', PGUSER || 'pgtest',
    '-d', 'postgres', '-X', '-w', '-q', '-v', 'ON_ERROR_STOP=1',
  ], { input: CLEANUP_SQL, encoding: 'utf8', timeout: RUN_TIMEOUT_MS });
  if (result.status !== 0) {
    const reason = result.error?.message || result.stderr?.trim() || `psql exited ${result.signal ?? result.status}`;
    fail(`could not clean the cluster before ${runner} ${arg}: ${reason}`);
  }
}

// Runs one runner with bash, streaming its output: { status, stdout, timedOut, error }.
// On timeout it kills the run and returns at once: waiting for `close` would wait for every
// process that still holds the output pipes, such as a psql stuck on a lock.
function run(runner, arg) {
  cleanCluster(runner, arg);
  return new Promise((resolve) => {
    console.log(`::group::bash ${runner} ${arg}`);
    const child = spawn('bash', [runner, arg], { stdio: ['ignore', 'pipe', 'pipe'], detached: OWN_GROUP });
    let stdout = '';
    let timedOut = false;
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      console.log('::endgroup::');
      resolve(result);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (OWN_GROUP) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
      child.stdout.destroy();
      child.stderr.destroy();
      finish({ status: null, stdout, timedOut });
    }, RUN_TIMEOUT_MS);
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      process.stdout.write(chunk);
    });
    child.stderr.on('data', (chunk) => process.stdout.write(chunk));
    child.on('error', (error) => finish({ status: null, stdout, timedOut, error }));
    child.on('close', (status) => finish({ status, stdout, timedOut }));
  });
}

try {
  const { values } = parseArgs({ strict: true, options: { base: { type: 'string' }, head: { type: 'string' } } });
  if (!values.base || !values.head) fail('--base and --head are required');
  if (git(['rev-parse', `${values.head}^{commit}`]).trim() !== git(['rev-parse', 'HEAD']).trim()) {
    fail(`--head ${values.head} is not the checked-out commit, and the runners run from the working tree`);
  }
  const fork = mergeBase(values.base, values.head);
  const changes = changedFiles(fork, values.head, { renames: true });
  const headFiles = new Set([
    ...listTree(values.head, 'supabase/migrations'),
    ...listTree(values.head, 'supabase/tests'),
  ]);
  const migrations = changes
    .filter((change) => change.status !== 'D' && change.path.startsWith('supabase/migrations/'))
    .map((change) => change.path);
  const texts = readBlobs(values.head, migrations);
  const plan = planRehearsals(changes, headFiles, (path) => (texts.get(path) ?? '').split(/\r?\n/)[0] ?? null);

  for (const notice of plan.notices) console.log(`::notice::${notice}`);
  const problems = [...plan.errors];
  const describe = (r) => (r.timedOut ? 'ran out of time' : r.error ? `could not start (${r.error.message})` : `exited ${r.status}`);
  for (const item of plan.runs) {
    if (item.red) {
      const red = await run(item.runner, 'none');
      if (red.status !== 1 || !/^FAIL\b/m.test(red.stdout)) {
        problems.push(
          `${item.runner} none ${describe(red)} without a FAIL line. It must fail without the migration (exit 1, a line starting with FAIL), or it does not test it.`,
        );
      }
    }
    const green = await run(item.runner, item.migration);
    if (green.status !== 0) problems.push(`${item.runner} ${item.migration} failed (${describe(green).replace(/^exited /, 'exit ')}).`);
  }
  for (const problem of problems) console.log(`::error::${problem}`);
  console.log(`${plan.runs.length} rehearsal(s) run, ${problems.length} problem(s).`);
  process.exit(problems.length ? 1 : 0);
} catch (error) {
  const stderr = error?.stderr ? String(error.stderr).trim() : '';
  fail((stderr || error?.message || String(error)).split('\n')[0]);
}
