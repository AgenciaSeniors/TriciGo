// Tests for the PR gate: the git reader (scripts/lib/git-read.mjs), the rules
// (scripts/lib/pr-gate.mjs) and the CLI (scripts/check-pr.mjs) on throwaway repositories.
//   node --test scripts/check-pr.test.mjs     (pnpm test:pr-gate)
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { changedFiles, commitExists, isAncestor, readBlobs } from './lib/git-read.mjs';
import {
  SECTIONS,
  checkCrossReview,
  checkDescription,
  checkMigrations,
  checkTests,
  checkWorkflows,
  isEmptySection,
  latestVerdict,
  migrationEdits,
  parseSections,
  reasonFor,
  stripComments,
  workflowEdits,
} from './lib/pr-gate.mjs';
import { LISTING_PAGE, openPrFiles } from './lib/open-pr-files.mjs';

describe('git-read', () => {
  const repo = mkdtempSync(join(tmpdir(), 'git-read-'));
  after(() => rmSync(repo, { recursive: true, force: true }));
  const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' });
  const commit = (m) => g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', m);

  test('changedFiles reports a pure rename as R100, readBlobs reads accented paths and skips the rest', () => {
    g('init', '-q');
    mkdirSync(join(repo, 'a'));
    writeFileSync(join(repo, 'a/uno.sql'), 'select 1;\n'.repeat(5));
    writeFileSync(join(repo, 'a/ñandú.txt'), 'hola\n');
    g('add', '-A');
    commit('base');
    g('mv', 'a/uno.sql', 'a/dos.sql');
    commit('rename');
    const cwd = process.cwd();
    process.chdir(repo);
    try {
      const [rename, ...rest] = changedFiles('HEAD~1', 'HEAD');
      assert.deepEqual(rest, []);
      assert.deepEqual(
        { status: rename.status, score: rename.score, oldPath: rename.oldPath, path: rename.path },
        { status: 'R', score: 100, oldPath: 'a/uno.sql', path: 'a/dos.sql' },
      );
      assert.match(rename.oldBlob, /^[0-9a-f]{40}$/);
      assert.equal(rename.newBlob, rename.oldBlob);
      assert.deepEqual(
        changedFiles('HEAD~1', 'HEAD', { renames: false }).map((c) => `${c.status} ${c.path}`).sort(),
        ['A a/dos.sql', 'D a/uno.sql'],
      );
      // A tree before a file: its content is skipped by size, the file after it is still read right.
      assert.deepEqual([...readBlobs('HEAD', ['a', 'a/missing.txt', 'a/ñandú.txt'])], [['a/ñandú.txt', 'hola\n']]);
      assert.throws(() => readBlobs('HEAD', ['a/x\ny.txt']), /line break/);
      assert.equal(isAncestor('HEAD~1', 'HEAD'), true);
      assert.equal(isAncestor('HEAD', 'HEAD~1'), false);
      assert.equal(commitExists('HEAD'), true);
      assert.equal(commitExists('f'.repeat(40)), false);
    } finally {
      process.chdir(cwd);
    }
  });
});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE = readFileSync(join(ROOT, '.github/pull_request_template.md'), 'utf8');
const SHA = 'a'.repeat(40);

// A description that passes every rule; `overrides` replaces the content of named sections.
function filledBody(overrides = {}) {
  const content = {
    'What changes': 'Drivers see their approval bonus in the wallet.',
    Why: 'The bonus was paid by hand.',
    'How it was validated': '```\n$ pnpm test\nok\n```',
    Tests: 'packages/api/src/__tests__/bonus.test.ts proves the call.',
    'Review areas': '```\nNo sensitive area touched.\n```',
    'Cross-review': 'Not required, no review area touched.',
    'Native and OTA': '- [ ] JavaScript only: can ship by OTA\n- [ ] Needs a store build\n- [x] Does not touch the mobile apps',
    Migrations: 'None.',
    'Final check': '- [x] No secret\n- [x] Docs updated',
    ...overrides,
  };
  return SECTIONS.map((name) => `## ${name}\n\n${content[name] ?? ''}\n`).join('\n');
}

describe('description', () => {
  test('the template has exactly the sections the gate checks, in order', () => {
    assert.deepEqual([...parseSections(TEMPLATE).keys()], SECTIONS);
  });

  test('the blank template fails on every section a person has to write', () => {
    const { errors } = checkDescription(TEMPLATE);
    for (const name of ['What changes', 'Why', 'How it was validated', 'Tests', 'Review areas', 'Cross-review', 'Migrations']) {
      assert.ok(errors.some((e) => e.includes(`"## ${name}" section is empty`)), name);
    }
    assert.ok(errors.some((e) => e.includes('ticked: 0')));
    assert.ok(errors.some((e) => e.includes('"## Final check"')));
  });

  test('a filled description passes, also with CRLF line ends', () => {
    assert.deepEqual(checkDescription(filledBody()).errors, []);
    assert.deepEqual(checkDescription(filledBody().replace(/\n/g, '\r\n')).errors, []);
  });

  test('a section holding only a comment or an empty fence is empty', () => {
    assert.ok(isEmptySection(stripComments('<!-- x -->')));
    assert.ok(isEmptySection('\n```\n```\n'));
    assert.ok(isEmptySection('\n~~~bash\n\n~~~\n'));
    assert.equal(isEmptySection('```\nok\n```'), false);
  });

  test('comments are stripped before reading, also one that is never closed', () => {
    assert.equal(stripComments('a<!-- b -->c'), 'ac');
    assert.equal(stripComments('a<!-- b\nc'), 'a');
    assert.ok(checkDescription(filledBody({ Why: '<!-- only a comment -->' })).errors.some((e) => e.includes('"## Why" section is empty')));
  });

  test('Native and OTA needs exactly one ticked box', () => {
    assert.ok(checkDescription(filledBody({ 'Native and OTA': '- [ ] a\n- [ ] b\n- [ ] c' })).errors.some((e) => e.includes('ticked: 0')));
    assert.ok(checkDescription(filledBody({ 'Native and OTA': '- [x] a\n- [X] b\n- [ ] c' })).errors.some((e) => e.includes('ticked: 2')));
  });

  test('Final check needs every box ticked', () => {
    assert.ok(checkDescription(filledBody({ 'Final check': '- [x] a\n- [ ] b' })).errors.some((e) => e.includes('"## Final check"')));
  });
});

describe('reason lines', () => {
  test('No tests because needs a real reason, outside comments', () => {
    assert.equal(reasonFor('No tests because: <reason>', 'No tests because'), null);
    assert.equal(reasonFor('No tests because: docs', 'No tests because'), null);
    assert.equal(reasonFor('<!-- No tests because: it is only a comment -->', 'No tests because'), null);
    assert.equal(reasonFor('x\nNo tests because: only the README changes.\n', 'No tests because'), 'only the README changes.');
  });

  test('Migration edit lines map a path to its reason', () => {
    const edits = migrationEdits(
      'Migration edit: supabase/migrations/00650_x.sql fixes a typo in a comment\nMigration edit: supabase/migrations/00651_y.sql short',
    );
    assert.deepEqual([...edits.keys()], ['supabase/migrations/00650_x.sql']);
  });

  test('latestVerdict takes the last valid line', () => {
    const body = [
      `Cross-review: APPROVED w1 ${'b'.repeat(40)}`,
      `Cross-review: FIX_CONFIRMED w1 ${SHA}`,
      `Cross-review: MAYBE w2 ${SHA}`,
      'Cross-review: APPROVED w3 abc',
    ].join('\n');
    assert.deepEqual(latestVerdict(body), { verdict: 'FIX_CONFIRMED', workId: 'w1', sha: SHA });
    assert.equal(latestVerdict(`<!-- Cross-review: APPROVED w1 ${SHA} -->`), null);
  });
});

describe('tests come with the change', () => {
  test('source without tests fails; with a test or a reason it passes', () => {
    const src = ['packages/api/src/services/wallet.service.ts'];
    assert.equal(checkTests(src, filledBody()).errors.length, 1);
    assert.deepEqual(checkTests([...src, 'packages/api/src/services/__tests__/wallet.test.ts'], filledBody()).errors, []);
    assert.deepEqual(checkTests(src, filledBody({ Tests: 'No tests because: the change only renames a log line.' })).errors, []);
  });

  test('what counts as source and what counts as a test', () => {
    for (const path of ['apps/driver/app/(tabs)/index.tsx', 'apps/web/src/app/page.tsx', 'supabase/functions/send-push/index.ts', 'supabase/migrations/00700_x.sql']) {
      assert.equal(checkTests([path], filledBody()).errors.length, 1, path);
    }
    for (const path of ['supabase/functions/send-push/index.test.ts', 'supabase/tests/00700/run.sh', '.maestro/flows/login.yaml', 'apps/client/src/hooks/__tests__/x.test.ts']) {
      assert.deepEqual(checkTests(['apps/web/src/app/page.tsx', path], filledBody()).errors, [], path);
    }
    assert.deepEqual(checkTests(['docs/review/money.md', '.github/workflows/ci.yml'], filledBody()).errors, []);
  });

  test('deleting a test does not count as adding one', () => {
    const changes = [
      { status: 'M', path: 'apps/web/src/app/page.tsx' },
      { status: 'D', path: 'apps/web/src/__tests__/page.test.tsx' },
    ];
    assert.equal(checkTests(changes, filledBody()).errors.length, 1);
  });
});

describe('migrations', () => {
  const base = ['supabase/migrations/00650_a.sql', 'supabase/migrations/00651_b.sql'];
  const run = (changes, { body = filledBody(), openPrs = [], prNumber = 50 } = {}) =>
    checkMigrations({ changes, baseMigrations: base, body, prNumber, openPrs }).errors;

  test('changing or deleting a migration already on master fails', () => {
    assert.match(run([{ status: 'M', path: base[0] }])[0], /already on master and this PR changes it/);
    assert.match(run([{ status: 'D', path: base[1] }])[0], /deletes it/);
  });

  test('a Migration edit line with a reason allows the change', () => {
    const body = filledBody({ Migrations: `Migration edit: ${base[0]} the header comment had the wrong number` });
    assert.deepEqual(run([{ status: 'M', path: base[0] }], { body }), []);
  });

  const rename = (extra = {}) => ({
    status: 'R',
    score: 100,
    oldPath: base[1],
    path: 'supabase/migrations/00652_b.sql',
    oldBlob: 'b1',
    newBlob: 'b1',
    ...extra,
  });

  test('a rename passes only with the same blob and inside supabase/migrations/', () => {
    assert.deepEqual(run([rename()]), []);
    // git can score a file whose lines were only reordered as R100: the blob decides.
    assert.equal(run([rename({ newBlob: 'b2' })]).length, 1);
    assert.equal(run([rename({ score: 92, newBlob: 'b2' })]).length, 1);
    assert.match(run([rename({ path: 'supabase/old/00651_b.sql' })])[0], /moves it out of supabase\/migrations/);
  });

  test('a new file under supabase/migrations/ with a bad name fails', () => {
    for (const path of ['supabase/migrations/00698-hyphen.sql', 'supabase/migrations/fix_rides.sql', 'supabase/migrations/2026/00700_x.sql']) {
      assert.match(run([{ status: 'A', path }])[0] ?? '', /does not follow the name/, path);
    }
  });

  test('two new migrations of the PR may not share a number', () => {
    const errors = run([
      { status: 'A', path: 'supabase/migrations/00700_a.sql' },
      { status: 'A', path: 'supabase/migrations/00700_b.sql' },
    ]);
    assert.match(errors[0], /00700 is used twice in this PR/);
  });

  test('the numbers are checked against master as it is now, not where the branch started', () => {
    const errors = checkMigrations({
      changes: [{ status: 'A', path: 'supabase/migrations/00700_mine.sql' }],
      baseMigrations: base,
      masterMigrations: [...base, 'supabase/migrations/00700_merged.sql'],
      body: filledBody(),
      prNumber: 50,
    }).errors;
    assert.match(errors[0], /already used on master by supabase\/migrations\/00700_merged\.sql/);
  });

  test('a new migration may not reuse a number of master', () => {
    assert.match(run([{ status: 'A', path: 'supabase/migrations/00650_c.sql' }])[0], /already used on master by supabase\/migrations\/00650_a\.sql/);
    assert.deepEqual(run([{ status: 'A', path: 'supabase/migrations/00652_c.sql' }]), []);
  });

  test('a renumbering in the same PR frees the old number', () => {
    assert.deepEqual(
      run([rename({ path: 'supabase/migrations/00653_b.sql' }), { status: 'A', path: 'supabase/migrations/00651_c.sql' }]),
      [],
    );
  });

  test('the older open PR keeps a number', () => {
    const openPrs = [
      { number: 40, files: ['supabase/migrations/00652_other.sql', base[0]] },
      { number: 60, files: ['supabase/migrations/00653_other.sql'] },
    ];
    assert.match(run([{ status: 'A', path: 'supabase/migrations/00652_c.sql' }], { openPrs })[0], /older open PR #40/);
    assert.deepEqual(run([{ status: 'A', path: 'supabase/migrations/00653_c.sql' }], { openPrs }), []);
  });
});

describe('open PR files (scripts/lib/open-pr-files.mjs)', () => {
  const paths = (n, prefix = 'f') => Array.from({ length: n }, (_, i) => ({ path: `${prefix}/${i}.ts` }));
  const reader = (full) => {
    const asked = [];
    return { asked, readAll: (number) => { asked.push(number); return full[number] ?? []; } };
  };

  test('a PR with fewer than 100 files keeps the listing and is not read again', () => {
    const { asked, readAll } = reader({});
    const { prs, readInFull } = openPrFiles([{ number: 7, files: paths(99) }], readAll);
    assert.equal(prs[0].files.length, 99);
    assert.equal(prs[0].files[98], 'f/98.ts');
    assert.deepEqual(asked, []);
    assert.deepEqual(readInFull, []);
  });

  test('a PR with exactly 100 files, the size of the listing page, is read in full', () => {
    const full = [...paths(100).map((f) => f.path), 'supabase/migrations/00700_late.sql'];
    const { asked, readAll } = reader({ 8: full });
    const { prs, readInFull } = openPrFiles([{ number: 8, files: paths(LISTING_PAGE) }], readAll);
    assert.deepEqual(asked, [8]);
    assert.deepEqual(readInFull, [8]);
    assert.equal(prs[0].files.at(-1), 'supabase/migrations/00700_late.sql');
  });

  test('a null or missing file list is read in full, not taken as empty', () => {
    const { asked, readAll } = reader({ 9: ['a.ts'], 10: ['b.ts'] });
    const { prs } = openPrFiles([{ number: 9, files: null }, { number: 10 }, { number: 11, files: [] }], readAll);
    assert.deepEqual(asked, [9, 10]);
    assert.deepEqual(prs, [{ number: 9, files: ['a.ts'] }, { number: 10, files: ['b.ts'] }, { number: 11, files: [] }]);
  });

  test('an older PR whose listing came back null still blocks its migration number', () => {
    const { readAll } = reader({ 40: ['supabase/migrations/00652_old.sql'] });
    const { prs: openPrs } = openPrFiles([{ number: 40, files: null }], readAll);
    const errors = checkMigrations({
      changes: [{ status: 'A', path: 'supabase/migrations/00652_new.sql' }],
      baseMigrations: ['supabase/migrations/00651_b.sql'],
      body: filledBody(),
      prNumber: 42,
      openPrs,
    }).errors;
    assert.match(errors[0], /number 00652 is taken by the older open PR #40/);
  });

  test('a listing that is not an array is an error, not an empty list', () => {
    assert.throws(() => openPrFiles(null, () => []), /not an array/);
    assert.throws(() => openPrFiles({ data: [] }, () => []), /not an array/);
  });
});

describe('open PR files CLI (scripts/list-open-pr-files.mjs)', { skip: process.platform === 'win32' && 'the fake gh is a shell script' }, () => {
  const cli = join(dirname(fileURLToPath(import.meta.url)), 'list-open-pr-files.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'open-pr-files-'));
  after(() => rmSync(dir, { recursive: true, force: true }));
  // A fake `gh` first in PATH: it answers `gh api --paginate repos/<repo>/pulls/<n>/files?...` with <n>.txt,
  // fails with HTTP 502 when <n>.fail exists, and logs every call.
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'gh'),
    [
      '#!/bin/sh',
      'echo "$@" >> "$FAKE_GH/calls.log"',
      `n=$(printf '%s' "$3" | sed -E 's#.*/pulls/([0-9]+)/files.*#\\1#')`,
      'if [ -f "$FAKE_GH/$n.fail" ]; then echo "HTTP 502: Bad Gateway" >&2; exit 1; fi',
      'cat "$FAKE_GH/$n.txt"',
      '',
    ].join('\n'),
  );
  chmodSync(join(bin, 'gh'), 0o755);
  let caseNo = 0;
  const setup = (listing, rest = {}, failing = []) => {
    const work = join(dir, `case-${++caseNo}`);
    mkdirSync(work);
    for (const [n, files] of Object.entries(rest)) writeFileSync(join(work, `${n}.txt`), files.map((f) => `${f}\n`).join(''));
    for (const n of failing) writeFileSync(join(work, `${n}.fail`), '');
    const list = join(work, 'open-list.json');
    writeFileSync(list, JSON.stringify(listing));
    return { work, list, out: join(work, 'open-prs.json') };
  };
  const runCli = (args, work, env = {}) =>
    spawnSync(process.execPath, [cli, ...args], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, FAKE_GH: work, GITHUB_REPOSITORY: 'acme/app', ...env },
    });
  const calls = (work) => (existsSync(join(work, 'calls.log')) ? readFileSync(join(work, 'calls.log'), 'utf8').trim().split('\n') : []);
  const files = (n, prefix = 'f') => Array.from({ length: n }, (_, i) => ({ path: `${prefix}/${i}.ts` }));

  test('writes [{ number, files }] for check-pr.mjs, completing over REST only the PRs that need it', () => {
    const full = ['a.ts', 'supabase/migrations/00652_late.sql'];
    const { work, list, out } = setup(
      [{ number: 1, files: files(2) }, { number: 2, files: null }, { number: 3, files: files(LISTING_PAGE) }],
      { 2: ['b.ts'], 3: full },
    );
    const r = runCli([list, out], work);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), [
      { number: 1, files: ['f/0.ts', 'f/1.ts'] },
      { number: 2, files: ['b.ts'] },
      { number: 3, files: full },
    ]);
    assert.match(r.stdout, /open PRs read: 3 \(2 read in full over REST: #2, #3\)/);
    assert.deepEqual(calls(work), [
      'api --paginate repos/acme/app/pulls/2/files?per_page=100 --jq .[].filename',
      'api --paginate repos/acme/app/pulls/3/files?per_page=100 --jq .[].filename',
    ]);
  });

  test('missing arguments or repository exit 2 without writing anything', () => {
    const { work, list, out } = setup([{ number: 1, files: files(1) }]);
    for (const [args, env] of [[[], {}], [[list], {}], [[list, out], { GITHUB_REPOSITORY: '' }]]) {
      const r = runCli(args, work, env);
      assert.equal(r.status, 2, JSON.stringify(args));
      assert.match(r.stderr, /usage/);
    }
    assert.equal(existsSync(out), false);
    assert.deepEqual(calls(work), []);
  });

  test('a REST failure after a successful read fails the step and leaves no partial list', () => {
    const { work, list, out } = setup(
      [{ number: 4, files: null }, { number: 5, files: null }, { number: 6, files: files(1) }],
      { 4: ['c.ts'] },
      [5],
    );
    const r = runCli([list, out], work);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /HTTP 502/);
    assert.equal(existsSync(out), false);
    assert.equal(calls(work).length, 2);
  });

  test('a listing that is not an array fails instead of writing an empty list', () => {
    const { work, list, out } = setup({ data: [] });
    const r = runCli([list, out], work);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /not an array/);
    assert.equal(existsSync(out), false);
  });
});

describe('workflows', () => {
  const ci = '.github/workflows/ci.yml';
  const run = (changes, body = filledBody()) => checkWorkflows({ changes, body }).errors;
  const withLine = (line) => filledBody({ Why: `The lint step was slow.\n\n${line}` });

  test('changing, adding or deleting a workflow without a line fails and names it', () => {
    for (const status of ['M', 'A', 'D']) {
      const errors = run([{ status, path: ci }]);
      assert.equal(errors.length, 1, status);
      assert.match(errors[0], /\.github\/workflows\/ci\.yml/);
      assert.match(errors[0], /Workflow edit: \.github\/workflows\/ci\.yml <reason>/);
    }
  });

  test('a Workflow edit line with a real reason allows that file only', () => {
    const body = withLine(`Workflow edit: ${ci} caches pnpm in the lint job`);
    assert.deepEqual(run([{ status: 'M', path: ci }], body), []);
    assert.equal(run([{ status: 'M', path: ci }, { status: 'A', path: '.github/workflows/new.yml' }], body).length, 1);
  });

  test('a short reason, the placeholder or a line inside a comment does not count', () => {
    for (const line of [`Workflow edit: ${ci} short`, `Workflow edit: ${ci} <reason>`, `<!-- Workflow edit: ${ci} caches pnpm in the lint job -->`]) {
      assert.equal(run([{ status: 'M', path: ci }], withLine(line)).length, 1, line);
    }
  });

  test('a rename is covered by a line for its new or its old path', () => {
    const change = { status: 'R', oldPath: ci, path: '.github/workflows/checks.yml' };
    assert.equal(run([change]).length, 1);
    assert.deepEqual(run([change], withLine('Workflow edit: .github/workflows/checks.yml the file got a clearer name')), []);
    assert.deepEqual(run([change], withLine(`Workflow edit: ${ci} the file got a clearer name`)), []);
  });

  test('a rename into or out of the workflows folder counts', () => {
    assert.equal(run([{ status: 'R', oldPath: ci, path: 'docs/old-ci.yml' }]).length, 1);
    assert.equal(run([{ status: 'R', oldPath: 'docs/ci.yml', path: ci }]).length, 1);
  });

  test('other files under .github do not need a line', () => {
    for (const path of ['.github/pull_request_template.md', '.github/workflows-notes.md', 'docs/workflows/ci.yml']) {
      assert.deepEqual(run([{ status: 'M', path }]), [], path);
    }
  });

  test('a local action needs a line too', () => {
    const action = '.github/actions/setup/action.yml';
    assert.equal(run([{ status: 'A', path: action }]).length, 1);
    assert.deepEqual(run([{ status: 'A', path: action }], withLine(`Workflow edit: ${action} shares the pnpm setup`)), []);
  });

  test('the path may sit between backticks, as markdown writes it', () => {
    assert.deepEqual(run([{ status: 'M', path: ci }], withLine(`Workflow edit: \`${ci}\` caches pnpm in the lint job`)), []);
    assert.deepEqual(
      [...migrationEdits('Migration edit: `supabase/migrations/00650_x.sql` fixes a typo in a comment').keys()],
      ['supabase/migrations/00650_x.sql'],
    );
    assert.equal(run([{ status: 'M', path: ci }], withLine(`Workflow edit: \`${ci} caches pnpm in the lint job`)).length, 1);
  });

  test('workflowEdits maps each path to its reason', () => {
    const edits = workflowEdits(`Workflow edit: ${ci} caches pnpm in the lint job\nWorkflow edit: .github/workflows/x.yml short`);
    assert.deepEqual([...edits.keys()], [ci]);
  });
});

describe('cross-review', () => {
  const areas = [{ id: 'money', files: ['packages/api/src/services/wallet.service.ts'] }];
  const verdict = { verdict: 'APPROVED', workId: 'w1', sha: SHA };

  test('no area touched, nothing to check', () => {
    assert.deepEqual(checkCrossReview({ areas: [], verdict: null, required: true }), { errors: [], warnings: [] });
  });

  test('an area without a verdict line fails when required and only warns otherwise', () => {
    assert.match(checkCrossReview({ areas, verdict: null, required: true }).errors[0], /touches money/);
    const optional = checkCrossReview({ areas, verdict: null, required: false });
    assert.deepEqual(optional.errors, []);
    assert.match(optional.warnings[0], /not enforced yet/);
  });

  test('the reviewed commit must belong to the PR', () => {
    assert.match(checkCrossReview({ areas, verdict, required: true, reviewedIsAncestor: false }).errors[0], /not in this PR/);
  });

  test('a sensitive file changed after the review needs round 2', () => {
    const after = ['packages/api/src/services/wallet.service.ts'];
    assert.match(checkCrossReview({ areas, verdict, required: true, reviewedIsAncestor: true, sensitiveAfterReview: after }).errors[0], /round 2/);
    assert.deepEqual(checkCrossReview({ areas, verdict, required: true, reviewedIsAncestor: true, sensitiveAfterReview: [] }).errors, []);
  });
});

describe('CLI', () => {
  const repo = mkdtempSync(join(tmpdir(), 'check-pr-'));
  const outside = mkdtempSync(join(tmpdir(), 'check-pr-body-'));
  after(() => {
    rmSync(repo, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });
  const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim();
  const write = (path, text) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  };
  const commit = (message) => {
    g('add', '-A');
    g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', message);
    return g('rev-parse', 'HEAD');
  };
  const MAP = {
    ignore: ['\\.md$'],
    areas: {
      money: { title: 'Money', checklist: 'docs/review/money.md', paths: ['^packages/api/src/services/wallet\\.service\\.ts$'], migrationWords: ['wallet'] },
    },
    crossReview: { required: true },
  };
  const env = { ...process.env, GITHUB_ACTIONS: '', GITHUB_STEP_SUMMARY: '' };
  const gate = (body, base = 'master', ...extra) => {
    const file = join(outside, 'body.md');
    writeFileSync(file, body);
    return spawnSync(
      process.execPath,
      [join(ROOT, 'scripts/check-pr.mjs'), '--base', base, '--head', 'HEAD', '--body-file', file, ...extra],
      { cwd: repo, encoding: 'utf8', env },
    );
  };

  g('init', '-q', '-b', 'master');
  write('docs/review/areas.json', JSON.stringify(MAP));
  write('supabase/migrations/00001_first.sql', 'select 1;\n');
  write('packages/api/src/services/wallet.service.ts', 'export const walletService = {};\n');
  write('apps/client/src/zz/Plain.tsx', 'export const plain = 1;\n');
  commit('base');

  test('a change with its test and a filled description passes', () => {
    g('checkout', '-q', '-B', 'clean', 'master');
    write('apps/client/src/zz/Plain.tsx', 'export const plain = 2;\n');
    write('apps/client/src/zz/__tests__/Plain.test.tsx', 'test\n');
    commit('clean');
    const r = gate(filledBody());
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /Review areas: none/);
  });

  test('editing a migration of master fails', () => {
    g('checkout', '-q', '-B', 'edit', 'master');
    write('supabase/migrations/00001_first.sql', 'select 2;\n');
    commit('edit');
    const r = gate(filledBody());
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /00001_first\.sql is already on master/);
  });

  test('editing a workflow needs a Workflow edit line', () => {
    g('checkout', '-q', '-B', 'workflow', 'master');
    write('.github/workflows/ci.yml', 'name: CI\n');
    commit('workflow');
    let r = gate(filledBody());
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /### Workflows: FAIL/);
    assert.match(r.stdout, /Workflow edit: \.github\/workflows\/ci\.yml <reason>/);
    r = gate(filledBody({ Why: 'Workflow edit: .github/workflows/ci.yml adds the CI workflow of the repo' }));
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /### Workflows: ok/);
  });

  test('a change in a review area needs the verdict of its last sensitive commit', () => {
    g('checkout', '-q', '-B', 'money', 'master');
    write('apps/client/src/zz/Pay.tsx', 'walletService.pay();\n');
    write('apps/client/src/zz/__tests__/Pay.test.tsx', 'test\n');
    const reviewed = commit('pay');
    assert.match(gate(filledBody()).stdout, /touches money/);
    const body = filledBody({ 'Cross-review': `Cross-review: APPROVED w1 ${reviewed}` });
    let r = gate(body);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    write('docs/notes.md', 'not sensitive\n');
    commit('docs after review');
    r = gate(body);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    write('apps/client/src/zz/Pay.tsx', 'walletService.pay(2);\n');
    commit('code after review');
    r = gate(body);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /changed after the review/);
  });

  test('the PR map can add an area but not remove one', () => {
    g('checkout', '-q', '-B', 'weaken', 'master');
    write('docs/review/areas.json', JSON.stringify({ ...MAP, areas: { money: { ...MAP.areas.money, paths: [] } } }));
    write('packages/api/src/services/wallet.service.ts', 'export const walletService = { pay() {} };\n');
    write('packages/api/src/services/__tests__/wallet.test.ts', 'test\n');
    commit('weaken');
    assert.match(gate(filledBody()).stdout, /touches money/);

    g('checkout', '-q', '-B', 'widen', 'master');
    const plain = { title: 'Plain', checklist: 'x.md', paths: ['^apps/client/src/zz/Plain\\.tsx$'] };
    write('docs/review/areas.json', JSON.stringify({ ...MAP, areas: { ...MAP.areas, plain } }));
    write('apps/client/src/zz/Plain.tsx', 'export const plain = 3;\n');
    write('apps/client/src/zz/__tests__/Plain.test.tsx', 'test\n');
    commit('widen');
    assert.match(gate(filledBody()).stdout, /touches plain/);
  });

  test('when master does not require the cross-review yet, a missing verdict only warns', () => {
    g('checkout', '-q', '-B', 'base-optional', 'master');
    write('docs/review/areas.json', JSON.stringify({ ...MAP, crossReview: { required: false } }));
    commit('optional');
    g('checkout', '-q', '-B', 'optional', 'base-optional');
    write('apps/client/src/zz/Pay2.tsx', 'walletService.pay();\n');
    write('apps/client/src/zz/__tests__/Pay2.test.tsx', 'test\n');
    commit('pay2');
    const r = gate(filledBody(), 'base-optional');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /not enforced yet/);
  });

  test('a new migration number of master or of an older open PR fails', () => {
    g('checkout', '-q', '-B', 'numbers', 'master');
    write('supabase/migrations/00001_again.sql', 'select 1;\n');
    write('supabase/migrations/00002_new.sql', 'select 1;\n');
    write('supabase/tests/00002/run.sh', 'x\n');
    commit('numbers');
    const open = join(outside, 'open.json');
    writeFileSync(open, JSON.stringify([{ number: 3, files: [{ path: 'supabase/migrations/00002_theirs.sql' }] }]));
    const r = gate(filledBody(), 'master', '--pr', '9', '--open-prs', open);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /number 00001 is already used on master/);
    assert.match(r.stdout, /older open PR #3/);
  });

  test('a number master took after the branch started fails', () => {
    g('checkout', '-q', '-B', 'stale', 'master');
    write('supabase/migrations/00003_mine.sql', 'select 1;\n');
    write('supabase/tests/00003/run.sh', 'x\n');
    commit('mine');
    g('checkout', '-q', '-B', 'master-with-3', 'master');
    write('supabase/migrations/00003_merged.sql', 'select 1;\n');
    commit('master takes 00003');
    g('checkout', '-q', 'stale');
    const r = gate(filledBody(), 'master-with-3');
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /number 00003 is already used on master by supabase\/migrations\/00003_merged\.sql/);
  });

  test('merging master into the PR after the review keeps the verdict valid', () => {
    g('checkout', '-q', '-B', 'reviewed', 'master');
    write('apps/client/src/zz/Pay3.tsx', 'walletService.pay();\n');
    write('apps/client/src/zz/__tests__/Pay3.test.tsx', 'test\n');
    const reviewed = commit('pay3');
    g('checkout', '-q', '-B', 'master-later', 'master');
    write('docs/other.md', 'unrelated\n');
    commit('master moves on');
    g('checkout', '-q', 'reviewed');
    g('-c', 'user.email=t@t', '-c', 'user.name=t', 'merge', '-q', '--no-edit', 'master-later');
    const r = gate(filledBody({ 'Cross-review': `Cross-review: APPROVED w1 ${reviewed}` }), 'master-later');
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });

  test('a file name with a line break stops the gate instead of hiding other files', () => {
    g('checkout', '-q', '-B', 'odd-name', 'master');
    write('apps/client/src/zz/Pay4.tsx', 'walletService.pay();\n');
    commit('pay4');
    // Windows cannot create such a file, so the tree is built with git plumbing.
    const run = (args, input) => execFileSync('git', args, { cwd: repo, input, encoding: 'utf8' }).trim();
    const blob = run(['hash-object', '-w', '--stdin'], 'x\n');
    const entries = execFileSync('git', ['ls-tree', '-z', 'HEAD'], { cwd: repo, encoding: 'utf8' });
    const tree = run(['mktree', '-z'], `${entries}100644 blob ${blob}\tA\nB.tsx\0`);
    const odd = run(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit-tree', tree, '-p', 'HEAD', '-m', 'odd name']);
    const file = join(outside, 'body.md');
    writeFileSync(file, filledBody());
    const r = spawnSync(
      process.execPath,
      [join(ROOT, 'scripts/check-pr.mjs'), '--base', 'master', '--head', odd, '--body-file', file],
      { cwd: repo, encoding: 'utf8', env },
    );
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /line break/);
  });

  test('bad or missing arguments fail closed with exit 2', () => {
    for (const args of [[], ['--base', 'master', '--head', 'HEAD'], ['--base', '-x', '--head', 'HEAD', '--body-file', 'x'], ['--bogus']]) {
      const r = spawnSync(process.execPath, [join(ROOT, 'scripts/check-pr.mjs'), ...args], { cwd: repo, encoding: 'utf8', env });
      assert.equal(r.status, 2, args.join(' '));
      assert.match(r.stderr, /^check-pr: /);
    }
  });
});
