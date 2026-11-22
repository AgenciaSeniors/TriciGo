// The TriciGo layer of the cross-review (docs/superpowers/plans/2026-11-21-pr-validators-3-cross-review.md):
// which checklists and commands the reviewer gets, and turning a review recorded by the runner of
// the personal `cross-review` skill into the line the PR gate reads:
//   Cross-review: <APPROVED|APPROVED_WITH_RESERVATIONS|FIX_CONFIRMED> <work-id> <40-hex sha>
// Pure functions; scripts/cross-review-tricigo.mjs does the git and file work.

// The runner's state.json layout this file reads. Another version fails loudly instead of
// printing a wrong line.
export const RUNNER_STATE_VERSION = 3;

const APPROVALS = {
  APROVADO: 'APPROVED',
  APROVADO_COM_RESSALVAS: 'APPROVED_WITH_RESERVATIONS',
  FIX_CONFIRMADO: 'FIX_CONFIRMED',
};
const SHA = /^[0-9a-f]{40}$/;
const RANGE = /^([0-9a-f]{40})\.\.([0-9a-f]{40})$/;
// The PR gate reads the work id as one token (\S+).
const WORK_ID = /^[A-Za-z0-9._-]{1,100}$/;

export class CrossReviewError extends Error {}

export function decisionToEnglish(decision) {
  const english = APPROVALS[decision];
  if (!english) throw new CrossReviewError(`"${decision}" is not an approval; there is no verdict line for it.`);
  return english;
}

// The commands an author and a reviewer run for a set of changed paths: [{ command, why }],
// lint and check-types first, each command once. Migrations come from rehearsalCommands.
// tmpDir: where a command that writes a file writes it (never inside the repository).
// nativeFiles: the files the review map puts in the native area (review-areas.mjs), which decide
// the fingerprint commands, so this list never drifts from the map's native paths.
export function validationCommands(paths, { tmpDir = '/tmp', nativeFiles = [] } = {}) {
  const list = [];
  const add = (command, why) => {
    if (!list.some((c) => c.command === command)) list.push({ command, why });
  };
  add('pnpm lint', 'always: every workspace');
  add('pnpm check-types', 'always: every workspace');
  const any = (re) => paths.some((p) => re.test(p));
  if (any(/^apps\/client\//)) add('pnpm --filter @tricigo/client test', 'the passenger app changed');
  if (any(/^apps\/driver\//)) add('pnpm --filter @tricigo/driver test', 'the driver app changed');
  if (any(/^(packages\/api|supabase\/functions)\//)) {
    add('pnpm --filter @tricigo/api test', 'the API package or an Edge Function changed (the function tests run there)');
  }
  if (any(/^supabase\/functions\//)) {
    add('pnpm check:ef-imports', 'an Edge Function changed: remote imports must stay pinned');
    add('pnpm check:ef-types', 'an Edge Function changed: missing imports crash at runtime');
  }
  if (any(/^packages\/utils\//)) add('pnpm --filter @tricigo/utils test', 'the utils package changed');
  if (any(/^apps\/web\//)) add('pnpm --filter @tricigo/web build', 'the web changed: next build as the deploy runs it');
  if (any(/^apps\/admin\//)) add('pnpm --filter @tricigo/admin build', 'the panel changed: next build as the deploy runs it');
  if (any(/^scripts\//)) add('node --test scripts/*.test.mjs scripts/ci/*.test.mjs', 'a repository script changed');
  if (any(/^packages\/i18n\//)) add('pnpm check:i18n', 'a locale changed: every locale has the same keys');
  if (any(/^supabase\/migrations\//)) add('pnpm check:migration-grants', 'a migration changed: new tables need explicit GRANTs');
  // A native file outside both apps (root package.json, the lockfile, patches/) can change either.
  const shared = nativeFiles.some((f) => !/^apps\/(client|driver)\//.test(f));
  for (const app of ['client', 'driver']) {
    if (shared || nativeFiles.some((f) => f.startsWith(`apps/${app}/`))) {
      add(
        `node scripts/ci/native-fingerprint.mjs . ${app} ${tmpDir}/fp-${app}.json`,
        `native config of the ${app === 'client' ? 'passenger' : 'driver'} app may have changed. This only measures the head; the required "Native change vs version" check also measures master with its own dependencies and compares them (scripts/ci/compare-fingerprints.mjs)`,
      );
    }
  }
  return list;
}

// planRehearsals (scripts/ci/lib/rehearsal-plan.mjs) output -> { commands, problems }.
export function rehearsalCommands(plan) {
  const commands = [];
  for (const run of plan.runs) {
    if (run.red) {
      commands.push({ command: `bash ${run.runner} none`, why: `RED for ${run.migration}: must exit 1 and print a FAIL line` });
    }
    commands.push({ command: `bash ${run.runner} ${run.migration}`, why: `GREEN for ${run.migration}: must pass` });
  }
  return { commands, problems: [...plan.errors] };
}

// The context file the runner sends to the reviewer.
export function buildContext({ workId, kind, note, planText, target, areas, checklists, commands, problems }) {
  const out = [`# Cross-review context: ${workId} (${kind})`, '', "## Author's note", '', note.trim(), ''];
  if (kind === 'plan') out.push('## The plan', '', (planText ?? '').trim(), '');
  out.push('## What is reviewed', '', target, '');
  out.push('## Review areas', '');
  if (areas.length === 0) {
    out.push('No review area is touched; the general checklist still applies.', '');
  } else {
    for (const area of areas) {
      out.push(`- **${area.id}** (${area.title}), checklist \`${area.checklist}\``);
      for (const file of area.files ?? []) out.push(`  - ${file}`);
    }
    out.push('');
  }
  if (kind === 'code') {
    out.push('## Commands', '', 'Run the ones that apply and say which you ran; at least one passing, plus a case outside the author\'s list.', '');
    for (const { command, why } of commands) out.push(`- \`${command}\` (${why})`);
    if (commands.length === 0) out.push('- none listed');
    out.push('');
  }
  if (problems.length > 0) {
    out.push('## Problems the checks already see', '');
    for (const problem of problems) out.push(`- ${problem}`);
    out.push('');
  }
  out.push(
    '## TriciGo rules',
    '',
    'CLAUDE.md at the repository root is the rulebook (Spanish, about 700 KB: do not read it whole). The checklists below cite its sections by title in quotes; read the ones that apply with `grep -n "<title>" CLAUDE.md`. Do not edit any file.',
    '',
    'Never touch production. TriciGo has one Supabase project and it is production: no Supabase MCP writes (`apply_migration`, `execute_sql` with DDL or DML, `deploy_edge_function`), no deploys, no migration applied, no message sent. A read-only query against production only when a checklist item asks for one. Migrations are rehearsed on a local Postgres (`supabase/tests/<number>/run.sh`).',
    '',
  );
  const lists = ['docs/review/general.md', ...areas.map((a) => a.checklist)];
  for (const path of [...new Set(lists)]) {
    const text = checklists.get(path);
    out.push(`## Checklist: ${path}`, '', text === undefined ? '(missing)' : text.trim(), '');
  }
  return `${out.join('\n').trimEnd()}\n`;
}

// state: the runner's state.json. git: { base, head, isAncestor(a, b), mergeBase(a, b) }.
// Returns { line, reservations, round } or throws CrossReviewError.
export function verdictLine(state, git) {
  const refuse = (message) => {
    throw new CrossReviewError(message);
  };
  if (state?.version !== RUNNER_STATE_VERSION) {
    refuse(`the runner state is version ${state?.version}; this script reads version ${RUNNER_STATE_VERSION}. Update scripts/lib/cross-review-tricigo.mjs for the new runner.`);
  }
  if (state.kind !== 'code') refuse(`this is a ${state.kind} review; a plan approval never becomes a Cross-review line.`);
  if (state.mode === 'lite') refuse('a lite review does not count for the PR gate.');
  if (!WORK_ID.test(state.work_id ?? '')) refuse(`work id "${state.work_id}" is not one token of letters, digits, dots, dashes and underscores.`);
  const rounds = Array.isArray(state.rounds) ? state.rounds : [];
  if (rounds.length === 0) refuse('no round has finished.');
  const last = rounds[rounds.length - 1];
  const english = decisionToEnglish(last.result?.decision);
  // Round 2 only re-checks the blockers of round 1, so the approval stands on every round.
  for (const r of rounds) {
    if (r.manual_intervention) refuse(`round ${r.round} was recorded by hand (record --from-raw); an approval never stands on such a round.`);
    if (r.dirty) refuse(`round ${r.round} ran on a tree with uncommitted changes; commit and review again.`);
  }
  if (!SHA.test(last.head_sha ?? '')) refuse(`the reviewed sha "${last.head_sha}" is not a full commit sha.`);
  if (state.scope !== 'range') refuse(`the review used --scope ${state.scope}; a TriciGo code review reviews commits (--scope range).`);
  const range = RANGE.exec(state.range ?? '');
  if (!range) refuse(`the recorded range "${state.range}" is not <sha>..<sha>; run context, which prints it with both shas.`);
  const [, start, end] = range;
  const first = rounds[0];
  if (end !== first.head_sha) refuse(`the range ends at ${end.slice(0, 12)}, but round 1 reviewed ${String(first.head_sha).slice(0, 12)}.`);
  if (!git.isAncestor(start, git.mergeBase(git.base, end))) {
    refuse(`the range starts at ${start.slice(0, 12)}, after the merge base with ${git.base}: round 1 did not see every commit of the branch.`);
  }
  if (last !== first && !git.isAncestor(first.head_sha, last.head_sha)) {
    refuse(`round ${last.round} reviewed ${last.head_sha.slice(0, 12)}, which does not descend from round 1's ${first.head_sha.slice(0, 12)}.`);
  }
  if (!git.isAncestor(last.head_sha, git.head)) refuse(`the reviewed commit ${last.head_sha.slice(0, 12)} is not in HEAD.`);
  // The PR gate wants a commit of the PR: one master does not have yet (check-pr.mjs).
  if (git.isAncestor(last.head_sha, git.base)) {
    refuse(`the reviewed commit ${last.head_sha.slice(0, 12)} is already in ${git.base}, so it is not a commit of the PR.`);
  }
  const reservations = [];
  for (const r of rounds) {
    for (const item of r.result?.reservations ?? []) {
      if (!reservations.some((x) => x.id === item.id)) reservations.push(item);
    }
  }
  return { line: `Cross-review: ${english} ${state.work_id} ${last.head_sha}`, reservations, round: last.round };
}

// The runner refuses Claude Code as reviewer with workspace-write on native Windows (its sandbox
// does not exist there). Codex as author on this machine has to pick another way first.
export function codexReviewerNotice({ caller, platform, env }) {
  if (caller !== 'codex' || platform !== 'win32') return null;
  const sandbox = env.CROSS_REVIEW_SANDBOX ?? '';
  if (sandbox !== '' && sandbox !== 'workspace-write') return null;
  return [
    'Codex is the author, so Claude Code reviews, and on native Windows the runner refuses it with the',
    'default sandbox (workspace-write). Either run this from WSL2, or pass --sandbox danger-full-access',
    'to the runner with --repo pointing at a disposable worktree of the commit',
    '(git worktree add ../review-<id> <sha>). Never point danger-full-access at your own checkout.',
  ].join('\n');
}
