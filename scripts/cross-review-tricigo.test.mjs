// Tests for the TriciGo cross-review layer: the library (scripts/lib/cross-review-tricigo.mjs),
// the CLI (scripts/cross-review-tricigo.mjs) on throwaway repositories, and the consistency of the
// skills and reviewer agents with docs/review/areas.json.
//   node --test scripts/cross-review-tricigo.test.mjs     (pnpm test:cross-review)
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planRehearsals } from './ci/lib/rehearsal-plan.mjs';
import { areasForChange, loadAreas } from './lib/review-areas.mjs';
import {
  CrossReviewError,
  buildContext,
  codexReviewerNotice,
  decisionToEnglish,
  rehearsalCommands,
  validationCommands,
  verdictLine,
} from './lib/cross-review-tricigo.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const commandsOf = (list) => list.map((c) => c.command);

describe('validation commands', () => {
  test('lint and check-types always come first, and nothing else when no row matches', () => {
    assert.deepEqual(commandsOf(validationCommands(['README.md', 'docs/guide.md'])), ['pnpm lint', 'pnpm check-types']);
    assert.deepEqual(commandsOf(validationCommands([])), ['pnpm lint', 'pnpm check-types']);
  });

  test('each changed area of the repository adds its own command', () => {
    const rows = [
      ['apps/client/src/hooks/useRide.ts', 'pnpm --filter @tricigo/client test'],
      ['apps/driver/app/(tabs)/index.tsx', 'pnpm --filter @tricigo/driver test'],
      ['packages/api/src/services/wallet.service.ts', 'pnpm --filter @tricigo/api test'],
      ['supabase/functions/send-push/index.ts', 'pnpm --filter @tricigo/api test'],
      ['supabase/functions/send-push/index.ts', 'pnpm check:ef-imports'],
      ['supabase/functions/send-push/index.ts', 'pnpm check:ef-types'],
      ['packages/utils/src/geo.ts', 'pnpm --filter @tricigo/utils test'],
      ['apps/web/src/app/page.tsx', 'pnpm --filter @tricigo/web build'],
      ['apps/admin/src/app/page.tsx', 'pnpm --filter @tricigo/admin build'],
      ['scripts/check-pr.mjs', 'node --test scripts/*.test.mjs scripts/ci/*.test.mjs'],
      ['packages/i18n/src/locales/es/common.json', 'pnpm check:i18n'],
      ['supabase/migrations/00700_x.sql', 'pnpm check:migration-grants'],
    ];
    for (const [path, command] of rows) {
      assert.ok(commandsOf(validationCommands([path], { tmpDir: '/tmp/x' })).includes(command), `${path} -> ${command}`);
    }
  });

  test('the native fingerprint follows the files the map puts in native', () => {
    const fp = (app) => `node scripts/ci/native-fingerprint.mjs . ${app} /tmp/x/fp-${app}.json`;
    const apps = (nativeFiles) =>
      ['client', 'driver'].filter((app) => commandsOf(validationCommands(nativeFiles, { tmpDir: '/tmp/x', nativeFiles })).includes(fp(app)));
    assert.deepEqual(apps(['apps/client/app.json']), ['client']);
    assert.deepEqual(apps(['apps/client/modules/demo/ios/Demo.swift']), ['client']);
    assert.deepEqual(apps(['apps/client/react-native.config.js']), ['client']);
    assert.deepEqual(apps(['apps/driver/plugins/with-x.js']), ['driver']);
    assert.deepEqual(apps(['apps/driver/build-config/gradle.properties']), ['driver']);
    for (const shared of ['patches/x.patch', 'pnpm-lock.yaml', 'package.json']) assert.deepEqual(apps([shared]), ['client', 'driver'], shared);
    // Without the map's word, a path alone does not ask for it.
    assert.deepEqual(commandsOf(validationCommands(['apps/client/app.json'], { tmpDir: '/tmp/x' })).filter((c) => c.includes('fingerprint')), []);
  });

  test('a command appears once even when several paths ask for it', () => {
    const list = commandsOf(validationCommands(['packages/api/src/a.ts', 'packages/api/src/b.ts', 'supabase/functions/x/index.ts']));
    assert.equal(list.filter((c) => c === 'pnpm --filter @tricigo/api test').length, 1);
    assert.equal(new Set(list).size, list.length);
  });

  test('every command says why it is there', () => {
    for (const { command, why } of validationCommands(['apps/client/src/a.ts', 'scripts/x.mjs'])) {
      assert.ok(typeof why === 'string' && why.length > 5, command);
    }
  });
});

describe('rehearsals come from the CI planner', () => {
  const m = (n, name = 'x') => `supabase/migrations/${n}_${name}.sql`;
  const r = (n) => `supabase/tests/${n}/run.sh`;
  const plan = (changes, headFiles, first = {}) => planRehearsals(changes, new Set(headFiles), (p) => first[p] ?? null);

  test('a new migration with a runner gets RED and GREEN', () => {
    const { commands, problems } = rehearsalCommands(plan([{ status: 'A', path: m('00700') }], [m('00700'), r('00700')]));
    assert.deepEqual(commandsOf(commands), [`bash ${r('00700')} none`, `bash ${r('00700')} ${m('00700')}`]);
    assert.match(commands[0].why, /exit 1/);
    assert.match(commands[0].why, /FAIL/);
    assert.deepEqual(problems, []);
  });

  test('an exempt new migration without a runner gets nothing to run', () => {
    const { commands, problems } = rehearsalCommands(
      plan([{ status: 'A', path: m('00701') }], [m('00701')], { [m('00701')]: '-- rehearsal-exempt: only a COMMENT ON change' }),
    );
    assert.deepEqual(commands, []);
    assert.deepEqual(problems, []);
  });

  test('a modified migration and a changed rehearsal folder get GREEN only', () => {
    const modified = rehearsalCommands(plan([{ status: 'M', path: m('00702') }], [m('00702'), r('00702')]));
    assert.deepEqual(commandsOf(modified.commands), [`bash ${r('00702')} ${m('00702')}`]);
    const folder = rehearsalCommands(plan([{ status: 'M', path: 'supabase/tests/00703/tests.sql' }], [m('00703'), r('00703')]));
    assert.deepEqual(commandsOf(folder.commands), [`bash ${r('00703')} ${m('00703')}`]);
  });

  test('a pure rename runs nothing', () => {
    const { commands } = rehearsalCommands(
      plan([{ status: 'R', oldPath: m('00704', 'a'), path: m('00705', 'a'), oldBlob: 'b1', newBlob: 'b1' }], [m('00705', 'a'), r('00705')]),
    );
    assert.deepEqual(commands, []);
  });

  test('a planner error is reported, not dropped', () => {
    const { commands, problems } = rehearsalCommands(plan([{ status: 'A', path: m('00706') }], [m('00706')]));
    assert.deepEqual(commands, []);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /has no rehearsal/);
  });
});

describe('decisions', () => {
  test('the three approvals map to the words the PR gate reads', () => {
    assert.equal(decisionToEnglish('APROVADO'), 'APPROVED');
    assert.equal(decisionToEnglish('APROVADO_COM_RESSALVAS'), 'APPROVED_WITH_RESERVATIONS');
    assert.equal(decisionToEnglish('FIX_CONFIRMADO'), 'FIX_CONFIRMED');
  });

  test('a block, an unconfirmed fix or anything else throws', () => {
    for (const decision of ['BLOQUEADO', 'FIX_NAO_CONFIRMADO', 'ERRO', undefined, 'approved']) {
      assert.throws(() => decisionToEnglish(decision), CrossReviewError, String(decision));
    }
  });
});

describe('verdict line', () => {
  // A linear history: FORK (merge base) <- B (reviewed) <- C (fix) <- H (HEAD). X is elsewhere.
  const FORK = 'a'.repeat(40);
  const B = 'b'.repeat(40);
  const C = 'c'.repeat(40);
  const H = 'd'.repeat(40);
  const X = 'e'.repeat(40);
  const OLDER = 'f'.repeat(40); // an ancestor of FORK (older master)
  const order = [OLDER, FORK, B, C, H];
  const git = {
    base: 'origin/master',
    head: H,
    isAncestor: (a, b) => order.includes(a) && order.includes(b) && order.indexOf(a) <= order.indexOf(b),
    mergeBase: () => FORK,
  };
  const round = (n, decision, sha, extra = {}) => ({ round: n, result: { decision, reservations: [] }, head_sha: sha, dirty: false, ...extra });
  const state = (overrides = {}) => ({
    version: 3,
    kind: 'code',
    mode: 'full',
    scope: 'range',
    range: `${FORK}..${B}`,
    work_id: 'w1',
    rounds: [round(1, 'APROVADO', B)],
    ...overrides,
  });

  test('an approved round 1 prints the line with its sha', () => {
    assert.equal(verdictLine(state(), git).line, `Cross-review: APPROVED w1 ${B}`);
  });

  test('a range that starts before the merge base still covers the branch', () => {
    assert.equal(verdictLine(state({ range: `${OLDER}..${B}` }), git).line, `Cross-review: APPROVED w1 ${B}`);
  });

  test('reservations of an approval with reservations come with the line', () => {
    const s = state({ rounds: [{ ...round(1, 'APROVADO_COM_RESSALVAS', B), result: { decision: 'APROVADO_COM_RESSALVAS', reservations: [{ id: 'R1', severity: 'P2', title: 'Name the timeout' }] } }] });
    const out = verdictLine(s, git);
    assert.equal(out.line, `Cross-review: APPROVED_WITH_RESERVATIONS w1 ${B}`);
    assert.deepEqual(out.reservations.map((r) => r.id), ['R1']);
  });

  test('a confirmed fix in round 2 prints the round 2 sha and keeps round 1 reservations', () => {
    const r1 = { ...round(1, 'BLOQUEADO', B), result: { decision: 'BLOQUEADO', reservations: [{ id: 'R1', severity: 'P2', title: 'x' }] } };
    const out = verdictLine(state({ rounds: [r1, round(2, 'FIX_CONFIRMADO', C)] }), git);
    assert.equal(out.line, `Cross-review: FIX_CONFIRMED w1 ${C}`);
    assert.deepEqual(out.reservations.map((r) => r.id), ['R1']);
  });

  test('refuses every state that does not prove a review of the commits, each for its own reason', () => {
    const r1Blocked = round(1, 'BLOQUEADO', B);
    // [state, the reason the message must give, git (defaults to the linear history)]
    const cases = {
      'another runner version': [state({ version: 2 }), /version 2/],
      'a plan review': [state({ kind: 'plan' }), /plan review/],
      'lite mode': [state({ mode: 'lite' }), /lite/],
      'no rounds': [state({ rounds: [] }), /no round/],
      'a block': [state({ rounds: [r1Blocked] }), /BLOQUEADO.*not an approval/],
      'an unconfirmed fix': [state({ rounds: [r1Blocked, round(2, 'FIX_NAO_CONFIRMADO', C)] }), /FIX_NAO_CONFIRMADO/],
      'a manual record': [state({ rounds: [round(1, 'APROVADO', B, { manual_intervention: { nota: 'x' } })] }), /by hand/],
      'a dirty tree': [state({ rounds: [round(1, 'APROVADO', B, { dirty: true })] }), /uncommitted/],
      'a dirty round 1 under a confirmed fix': [state({ rounds: [round(1, 'BLOQUEADO', B, { dirty: true }), round(2, 'FIX_CONFIRMADO', C)] }), /round 1.*uncommitted/],
      'a round 1 recorded by hand under a confirmed fix': [state({ rounds: [round(1, 'BLOQUEADO', B, { manual_intervention: { nota: 'x' } }), round(2, 'FIX_CONFIRMADO', C)] }), /round 1.*by hand/],
      'a short sha': [state({ rounds: [round(1, 'APROVADO', 'abc1234')] }), /full commit sha/],
      'scope working on a clean tree': [state({ scope: 'working', range: 'working' }), /--scope working/],
      'scope working with a valid range recorded': [state({ scope: 'working' }), /--scope working/],
      'scope staged on a clean tree': [state({ scope: 'staged', range: 'staged' }), /--scope staged/],
      'a range written with HEAD': [state({ range: `${FORK}..HEAD` }), /not <sha>\.\.<sha>/],
      'a three-dot range': [state({ range: `${FORK}...${B}` }), /not <sha>\.\.<sha>/],
      'a range ending at another sha': [state({ range: `${FORK}..${C}` }), /round 1 reviewed/],
      'a range that skips commits of the branch': [state({ range: `${B}..${B}` }), /after the merge base/],
      'a round 2 sha that does not descend from round 1': [state({ rounds: [r1Blocked, round(2, 'FIX_CONFIRMADO', X)] }), /does not descend/],
      'a reviewed sha that is not in HEAD': [state({ range: `${FORK}..${X}`, rounds: [round(1, 'APROVADO', X)] }), /not in HEAD/],
      'a reviewed sha that master already has': [state(), /already in origin\/master/, { ...git, isAncestor: (a, b) => (b === 'origin/master' ? a === B || a === FORK : git.isAncestor(a, b)) }],
      'a work id with a space': [state({ work_id: 'two words' }), /one token/],
    };
    for (const [name, [s, reason, g = git]] of Object.entries(cases)) {
      assert.throws(() => verdictLine(s, g), (error) => error instanceof CrossReviewError && reason.test(error.message), name);
    }
  });
});

describe('context', () => {
  const areas = [{ id: 'money', title: 'Money', checklist: 'docs/review/money.md', files: ['packages/api/src/services/wallet.service.ts'] }];
  const checklists = new Map([
    ['docs/review/general.md', '# General checklist\n- [ ] Tests prove the change.'],
    ['docs/review/money.md', '# Money checklist\n- [ ] The ledger balances.'],
  ]);

  test('carries the note, the areas, both checklists, the commands and how to read CLAUDE.md', () => {
    const text = buildContext({
      workId: 'w1',
      kind: 'code',
      note: 'Goal: pay the bonus once.',
      target: 'Commits aaa..bbb',
      areas,
      checklists,
      commands: [{ command: 'pnpm lint', why: 'always' }],
      problems: ['00706: has no rehearsal'],
    });
    for (const piece of ['Goal: pay the bonus once.', 'Commits aaa..bbb', 'money', 'packages/api/src/services/wallet.service.ts', 'Tests prove the change.', 'The ledger balances.', '`pnpm lint`', '00706: has no rehearsal', 'CLAUDE.md', 'Never touch production']) {
      assert.ok(text.includes(piece), piece);
    }
  });

  test('with no area touched it still includes the general checklist', () => {
    const text = buildContext({ workId: 'w1', kind: 'code', note: 'n', target: 't', areas: [], checklists, commands: [], problems: [] });
    assert.match(text, /No review area is touched/);
    assert.ok(text.includes('Tests prove the change.'));
    assert.ok(!text.includes('The ledger balances.'));
  });

  test('a plan context carries the plan text', () => {
    const text = buildContext({ workId: 'w1', kind: 'plan', note: 'n', planText: '# Plan\n1. Do the thing.', target: 'the plan', areas, checklists, commands: [], problems: [] });
    assert.ok(text.includes('1. Do the thing.'));
  });
});

describe('who reviews whom', () => {
  test('Codex as author on native Windows needs a sandbox choice for the Claude reviewer', () => {
    assert.match(codexReviewerNotice({ caller: 'codex', platform: 'win32', env: {} }), /WSL2|danger-full-access/);
    assert.match(codexReviewerNotice({ caller: 'codex', platform: 'win32', env: { CROSS_REVIEW_SANDBOX: 'workspace-write' } }), /WSL2/);
  });

  test('no notice when Claude is the author, off Windows, or with a sandbox chosen', () => {
    assert.equal(codexReviewerNotice({ caller: 'claude', platform: 'win32', env: {} }), null);
    assert.equal(codexReviewerNotice({ caller: 'codex', platform: 'linux', env: {} }), null);
    assert.equal(codexReviewerNotice({ caller: 'codex', platform: 'win32', env: { CROSS_REVIEW_SANDBOX: 'danger-full-access' } }), null);
  });
});

describe('the map covers the review tooling', () => {
  const map = loadAreas();
  const noText = () => [undefined, undefined];

  test('the scripts, both skills folders and the agents are in access', () => {
    for (const path of [
      'scripts/cross-review-tricigo.mjs',
      'scripts/lib/cross-review-tricigo.mjs',
      '.claude/skills/cross-review-tricigo/SKILL.md',
      '.agents/skills/cross-plan-tricigo/SKILL.md',
      '.claude/agents/reviewer-money.md',
    ]) {
      const ids = areasForChange([path], map, noText).map((a) => a.id);
      assert.ok(ids.includes('access'), `${path} -> ${ids.join(',') || 'none'}`);
    }
  });

  test('an ordinary markdown file is still ignored', () => {
    assert.deepEqual(areasForChange(['docs/guide.md', 'apps/client/README.md'], map, noText), []);
  });
});

describe('skills and agents', () => {
  const skills = ['cross-review-tricigo', 'cross-plan-tricigo'];

  test('each skill exists in both agents folders, byte for byte equal', () => {
    for (const name of skills) {
      const claude = join(ROOT, '.claude/skills', name, 'SKILL.md');
      const codex = join(ROOT, '.agents/skills', name, 'SKILL.md');
      assert.ok(existsSync(claude) && existsSync(codex), name);
      assert.ok(readFileSync(claude).equals(readFileSync(codex)), `${name}: the two copies differ`);
      assert.match(readFileSync(claude, 'utf8'), new RegExp(`^---\\r?\\nname: ${name}\\r?\\n`), `${name}: frontmatter name`);
    }
  });

  test('one read-only reviewer agent per area, each naming its checklist', () => {
    const config = JSON.parse(readFileSync(join(ROOT, 'docs/review/areas.json'), 'utf8'));
    for (const [id, area] of Object.entries(config.areas)) {
      const file = join(ROOT, '.claude/agents', `reviewer-${id}.md`);
      assert.ok(existsSync(file), `reviewer-${id}.md`);
      const text = readFileSync(file, 'utf8');
      assert.match(text, new RegExp(`^---\\r?\\nname: reviewer-${id}\\r?\\n`), `reviewer-${id}: name`);
      assert.match(text, /^tools: Read, Grep, Glob, Bash\r?$/m, `reviewer-${id}: tools`);
      assert.ok(text.includes(area.checklist), `reviewer-${id} names ${area.checklist}`);
      assert.ok(text.includes('docs/review/general.md'), `reviewer-${id} names the general checklist`);
    }
    const extra = readdirSync(join(ROOT, '.claude/agents')).filter((f) => f.startsWith('reviewer-') && !(f.slice(9, -3) in config.areas));
    assert.deepEqual(extra, [], 'an agent for an area that is not in areas.json');
  });
});

describe('CLI', () => {
  const repo = mkdtempSync(join(tmpdir(), 'cross-review-'));
  const outside = mkdtempSync(join(tmpdir(), 'cross-review-out-'));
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
  const env = { ...process.env, TRICIGO_CROSS_REVIEW_RUNNER: join(outside, 'cross_review.py'), CROSS_REVIEW_SANDBOX: '' };
  const cli = (args, extraEnv = {}) =>
    spawnSync(process.execPath, [join(ROOT, 'scripts/cross-review-tricigo.mjs'), ...args], { cwd: repo, encoding: 'utf8', env: { ...env, ...extraEnv } });
  const note = join(outside, 'note.md');
  writeFileSync(note, 'Goal: the wallet pays once.\n');
  writeFileSync(join(outside, 'cross_review.py'), '# stand-in for the runner\n');

  g('init', '-q', '-b', 'master');
  write('docs/review/general.md', '# General\n- [ ] Tests prove the change.\n');
  write('docs/review/money.md', '# Money\n- [ ] The ledger balances.\n');
  write('docs/review/access.md', '# Access\n- [ ] RLS.\n');
  write('docs/review/native.md', '# Native\n- [ ] Version bumped.\n');
  write('packages/api/src/services/wallet.service.ts', 'export const walletService = {};\n');
  const fork = commit('base');
  g('update-ref', 'refs/remotes/origin/master', fork);

  test('a code context on a branch that touches the wallet gets the money checklist and the range', () => {
    g('checkout', '-q', '-b', 'wallet');
    write('packages/api/src/services/wallet.service.ts', 'export const walletService = { pay() {} };\n');
    const head = commit('pay');
    const out = join(outside, 'ctx-code.md');
    const r = cli(['context', '--work-id', 'w1', '--note', note, '--out', out, '--caller', 'claude']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const text = readFileSync(out, 'utf8');
    assert.ok(text.includes('The ledger balances.'));
    assert.ok(text.includes('Tests prove the change.'));
    assert.ok(text.includes('pnpm --filter @tricigo/api test'));
    assert.ok(r.stdout.includes(`--scope range --range ${fork}..${head}`), r.stdout);
    assert.ok(r.stdout.includes('--kind code'), r.stdout);
    // Claude Code's shell on Windows is Git Bash, which eats backslashes in an unquoted path.
    const printed = r.stdout.split('\n').filter((l) => l.includes('cross_review.py'));
    assert.equal(printed.length, 2, r.stdout);
    for (const l of printed) assert.ok(!l.includes('\\'), `a backslash in: ${l}`);
  });

  test('a path with shell characters is quoted in the printed commands', () => {
    const out = join(outside, 'ctx(1).md');
    const r = cli(['context', '--work-id', 'w1', '--note', note, '--out', out, '--caller', 'claude']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const shown = process.platform === 'win32' ? out.replace(/\\/g, '/') : out;
    assert.ok(r.stdout.includes(`--context-file '${shown}'`), r.stdout);
  });

  test('a lockfile change asks for both fingerprints, from the real map', () => {
    write('pnpm-lock.yaml', 'lockfileVersion: 9.0\n');
    commit('lockfile');
    const out = join(outside, 'ctx-lock.md');
    const r = cli(['context', '--work-id', 'w1', '--note', note, '--out', out, '--caller', 'claude']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const text = readFileSync(out, 'utf8');
    assert.match(text, /native-fingerprint\.mjs \. client /);
    assert.match(text, /native-fingerprint\.mjs \. driver /);
  });

  test('a dirty tree is refused for a code review', () => {
    write('packages/api/src/services/wallet.service.ts', 'export const walletService = { pay() { return 1; } };\n');
    const r = cli(['context', '--work-id', 'w1', '--note', note, '--out', join(outside, 'x.md'), '--caller', 'claude']);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /uncommitted/);
    g('checkout', '-q', '--', '.');
  });

  test('a branch with no commits of its own is refused for a code review', () => {
    g('checkout', '-q', 'master');
    const r = cli(['context', '--work-id', 'w1', '--note', note, '--out', join(outside, 'x.md'), '--caller', 'claude']);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /no commits/);
    g('checkout', '-q', 'wallet');
  });

  test('a plan context takes its areas by name, before any code exists', () => {
    g('checkout', '-q', 'master');
    const plan = join(outside, 'plan.md');
    writeFileSync(plan, '# Plan\n1. Pay once.\n');
    const out = join(outside, 'ctx-plan.md');
    const r = cli(['context', '--kind', 'plan', '--work-id', 'p1', '--note', note, '--plan-file', plan, '--areas', 'money', '--out', out, '--caller', 'claude']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const text = readFileSync(out, 'utf8');
    assert.ok(text.includes('The ledger balances.'));
    assert.ok(text.includes('1. Pay once.'));
    assert.ok(r.stdout.includes('--kind plan'), r.stdout);
    assert.ok(!r.stdout.includes('--scope range'), r.stdout);
    const unknown = cli(['context', '--kind', 'plan', '--work-id', 'p1', '--note', note, '--plan-file', plan, '--areas', 'money,nope', '--out', out]);
    assert.equal(unknown.status, 2);
    assert.match(unknown.stderr, /nope/);
    const missing = cli(['context', '--kind', 'plan', '--work-id', 'p1', '--note', note, '--plan-file', plan, '--out', out]);
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /--areas/);
    g('checkout', '-q', 'wallet');
  });

  test('Codex as author on native Windows gets the sandbox notice', () => {
    if (process.platform !== 'win32') return;
    const r = cli(['context', '--work-id', 'w1', '--note', note, '--out', join(outside, 'x.md'), '--caller', 'codex']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /WSL2|danger-full-access/);
  });

  test('line prints the verdict of a recorded review, and refuses a stale or plan state', () => {
    const head = g('rev-parse', 'HEAD');
    const base = {
      version: 3, kind: 'code', mode: 'full', scope: 'range', range: `${fork}..${head}`, work_id: 'w1',
      rounds: [{ round: 1, result: { decision: 'APROVADO', reservations: [] }, head_sha: head, dirty: false }],
    };
    const file = join(outside, 'state.json');
    writeFileSync(file, JSON.stringify(base));
    let r = cli(['line', '--state', file]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.stdout.split('\n')[0], `Cross-review: APPROVED w1 ${head}`);

    writeFileSync(file, JSON.stringify({ ...base, kind: 'plan' }));
    r = cli(['line', '--state', file]);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /plan/);

    const stale = 'f'.repeat(40);
    writeFileSync(file, JSON.stringify({ ...base, range: `${fork}..${stale}`, rounds: [{ ...base.rounds[0], head_sha: stale }] }));
    r = cli(['line', '--state', file]);
    assert.equal(r.status, 2, r.stdout + r.stderr);
  });

  test('line warns when a file of an area changed after the reviewed commit, and --strict refuses', () => {
    const reviewed = g('rev-parse', 'HEAD');
    write('packages/api/src/services/wallet.service.ts', 'export const walletService = { pay() { return 2; } };\n');
    commit('after the review');
    const file = join(outside, 'state-late.json');
    writeFileSync(file, JSON.stringify({
      version: 3, kind: 'code', mode: 'full', scope: 'range', range: `${fork}..${reviewed}`, work_id: 'w1',
      rounds: [{ round: 1, result: { decision: 'APROVADO', reservations: [] }, head_sha: reviewed, dirty: false }],
    }));
    let r = cli(['line', '--state', file]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stderr, /wallet\.service\.ts/);
    r = cli(['line', '--state', file, '--strict']);
    assert.equal(r.status, 2, r.stdout + r.stderr);
  });

  test('runner prints the runner path, and exits 2 when it is missing', () => {
    let r = cli(['runner']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.stdout.trim(), join(outside, 'cross_review.py'));
    r = cli(['runner'], { TRICIGO_CROSS_REVIEW_RUNNER: join(outside, 'nope.py') });
    assert.equal(r.status, 2);
  });

  test('bad or missing arguments fail with exit 2', () => {
    for (const args of [[], ['nope'], ['context'], ['line'], ['context', '--work-id', 'w1', '--note', note, '--out', join(outside, 'x.md'), '--kind', 'other']]) {
      assert.equal(cli(args).status, 2, args.join(' '));
    }
  });
});
