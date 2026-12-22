// Run with node --test supabase/tests/00794/cleanup.test.mjs. No database is used.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const folder = fileURLToPath(new URL('.', import.meta.url));

for (const failure of ['allocation failure', 'statement error', 'disconnect']) {
  test(`00794 leaves no scratch files on ${failure}`, (t) => {
    const lab = mkdtempSync(join(tmpdir(), 'rehearsal-794-'));
    t.after(() => rmSync(lab, { recursive: true, force: true }));
    const scratch = join(lab, 'scratch');
    mkdirSync(scratch);
    writeFileSync(join(scratch, 'keep'), 'unrelated');
    writeFileSync(join(lab, 'input.sql'), 'SELECT 1;\n');
    writeFileSync(join(lab, 'psql'), `#!/usr/bin/env bash
if [ "$FAILURE" = "allocation failure" ]; then echo 'unexpected psql' >&2; exit 2; fi
case "$*" in
  *" -f input.sql") if [ "$FAILURE" = "statement error" ]; then echo 'statement failed' >&2; exit 3; fi ;;
  *" -f $TMPDIR/"*) echo 'connection lost' >&2; exit 2 ;;
esac
exit 0
`, { mode: 0o755 });

    const dir = lab.replaceAll('\\', '/');
    const result = spawnSync('bash', [join(folder, 'run.sh'), 'input.sql'], {
      cwd: lab,
      encoding: 'utf8',
      env: {
        ...process.env,
        PGBIN: dir,
        FAILURE: failure,
        TMPDIR: failure === 'allocation failure' ? dir + '/missing' : dir + '/scratch',
      },
    });
    assert.equal(result.status, failure === 'statement error' ? 1 : 2, result.stdout + result.stderr);
    if (failure === 'statement error') {
      assert.match(result.stdout, /statement failed\nFAIL migration \(pass 1\)/);
    } else {
      assert.doesNotMatch(result.stdout, /^FAIL/m);
      assert.match(result.stderr, failure === 'allocation failure' ? /could not create temporary file/ : /connection lost/);
      assert.doesNotMatch(result.stderr, /unexpected psql/);
    }
    assert.deepEqual(readdirSync(scratch), ['keep']);
  });
}
