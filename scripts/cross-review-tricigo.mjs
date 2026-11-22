#!/usr/bin/env node
// The TriciGo cross-review: the commands around the runner of the personal `cross-review` skill.
// The skills .claude/skills/cross-review-tricigo and cross-plan-tricigo say when and how to use it.
//
//   node scripts/cross-review-tricigo.mjs context --work-id <id> --note <file> --out <file>
//        [--kind code|plan] [--plan-file <file>] [--areas <id,id|none>] [--tests <file>]
//        [--caller claude|codex] [--base origin/master] [--round 2 --state <state.json>]
//   node scripts/cross-review-tricigo.mjs line --state <state.json> [--base origin/master] [--strict]
//   node scripts/cross-review-tricigo.mjs runner [--caller claude|codex]
//
// `context` writes the file the reviewer gets (the note, the review areas and their checklists,
// the commands to run) and prints the exact runner commands. A code review always reviews the
// commits of the branch: the tree must be clean and the range is <merge base>..<head sha>.
// `line` turns an approved code review recorded by the runner into the line for the PR description.
// Any error prints one line to stderr and exits 2.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { planRehearsals } from './ci/lib/rehearsal-plan.mjs';
import { changedFiles, commitExists, git, isAncestor, listTree, mergeBase, readBlobs } from './lib/git-read.mjs';
import {
  CrossReviewError,
  buildContext,
  codexReviewerNotice,
  rehearsalCommands,
  validationCommands,
  verdictLine,
} from './lib/cross-review-tricigo.mjs';
import { AREAS_FILE } from './lib/review-areas.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const GENERAL = 'docs/review/general.md';
const MIGRATION = /^supabase\/migrations\/\d+[a-z]?_[^/]+\.sql$/;

function fail(message) {
  console.error(`cross-review-tricigo: ${message}`);
  process.exit(2);
}

function runnerPath(caller) {
  if (process.env.TRICIGO_CROSS_REVIEW_RUNNER) return process.env.TRICIGO_CROSS_REVIEW_RUNNER;
  const folder = caller === 'claude' ? '.claude' : '.agents';
  return join(homedir(), folder, 'skills', 'cross-review', 'scripts', 'cross_review.py');
}

function requireRunner(caller) {
  const path = runnerPath(caller);
  if (!existsSync(path)) {
    fail(`the cross-review runner is not installed at ${path}. Install the personal cross-review skill for ${caller === 'claude' ? 'Claude Code' : 'Codex'} (see .claude/skills/cross-review-tricigo/SKILL.md, "Prerequisites").`);
  }
  return path;
}

function readText(path, what) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    fail(`cannot read ${what} ${path}`);
  }
}

function areasOfRange(from, to) {
  const r = spawnSync(process.execPath, [join(HERE, 'review-areas.mjs'), '--base', from, '--head', to, '--json'], { encoding: 'utf8' });
  if (r.status !== 0) fail(`review-areas failed: ${(r.stderr || r.stdout).trim().split('\n')[0]}`);
  return JSON.parse(r.stdout).areas;
}

// A path in a printed command, safe to paste in bash and in PowerShell. Forward slashes on
// Windows: Claude Code's shell there is Git Bash, which eats the backslashes of an unquoted path;
// Python, git and PowerShell take either. Anything beyond plain path characters goes in single
// quotes, which both shells read literally; a path holding a single quote cannot be printed safely.
const sh = (value) => {
  const path = process.platform === 'win32' ? value.replace(/\\/g, '/') : value;
  if (/^[A-Za-z0-9_\/.:@%+=,-]+$/.test(path)) return path;
  if (path.includes("'")) fail(`the path ${path} holds a single quote; use a folder and file name without one`);
  return `'${path}'`;
};
const python = process.platform === 'win32' ? 'python' : 'python3';

function gitAdapter(base) {
  const known = (sha) => {
    if (!commitExists(sha)) throw new CrossReviewError(`${String(sha).slice(0, 12)} is not a commit of this repository.`);
    return sha;
  };
  return {
    base,
    head: git(['rev-parse', 'HEAD']).trim(),
    isAncestor: (a, b) => commitExists(a) && commitExists(b) && isAncestor(a, b),
    mergeBase: (a, b) => mergeBase(a, known(b)),
  };
}

try {
  const { values, positionals } = parseArgs({
    strict: true,
    allowPositionals: true,
    options: {
      'work-id': { type: 'string' },
      note: { type: 'string' },
      out: { type: 'string' },
      kind: { type: 'string' },
      'plan-file': { type: 'string' },
      areas: { type: 'string' },
      tests: { type: 'string' },
      caller: { type: 'string' },
      base: { type: 'string' },
      round: { type: 'string' },
      state: { type: 'string' },
      strict: { type: 'boolean' },
    },
  });
  const command = positionals[0];
  if (positionals.length !== 1) fail('usage: cross-review-tricigo.mjs <context|line|runner> [options]');
  const caller = values.caller ?? (process.env.CLAUDECODE ? 'claude' : 'codex');
  if (!['claude', 'codex'].includes(caller)) fail(`--caller must be claude or codex, got "${caller}"`);
  const base = values.base ?? 'origin/master';
  if (base === '' || base.startsWith('-')) fail(`--base must be a git ref, got "${base}"`);

  if (command === 'runner') {
    const path = runnerPath(caller);
    if (!existsSync(path)) fail(`the cross-review runner is not installed at ${path}`);
    console.log(path);
    process.exit(0);
  }

  if (command === 'line') {
    if (!values.state) fail('--state is required');
    let state;
    try {
      state = JSON.parse(readText(values.state, 'the state file'));
    } catch (error) {
      if (error instanceof SyntaxError) fail(`${values.state} is not JSON`);
      throw error;
    }
    const adapter = gitAdapter(base);
    const { line, reservations } = verdictLine(state, adapter);
    console.log(line);
    if (reservations.length > 0) {
      console.log('');
      console.log('Reservations (paste the accepted ones under the line):');
      for (const r of reservations) console.log(`- ${r.id} (${r.severity}): ${r.title}`);
    }
    // The gate flags a file of a review area the branch changed after the reviewed commit.
    const reviewed = line.split(' ').at(-1);
    if (reviewed !== adapter.head) {
      const fork = mergeBase(base, adapter.head);
      const branchFiles = new Set(changedFiles(fork, adapter.head, { renames: false }).map((c) => c.path));
      const late = [...new Set(areasOfRange(reviewed, adapter.head).flatMap((a) => a.files))].filter((f) => branchFiles.has(f)).sort();
      if (late.length > 0) {
        const message = `files of a review area changed after the reviewed commit ${reviewed.slice(0, 12)}: ${late.join(', ')}. The PR gate will ask for a new round.`;
        if (values.strict) fail(message);
        console.error(`warning: ${message}`);
      }
    }
    process.exit(0);
  }

  if (command !== 'context') fail(`unknown command "${command}"; use context, line or runner`);
  for (const name of ['work-id', 'note', 'out']) if (!values[name]) fail(`--${name} is required`);
  const kind = values.kind ?? 'code';
  if (!['code', 'plan'].includes(kind)) fail(`--kind must be code or plan, got "${kind}"`);
  const round = values.round ?? '1';
  if (!['1', '2'].includes(round)) fail(`--round must be 1 or 2, got "${round}"`);
  if (round === '2' && !values.state) fail('--round 2 needs --state, the state.json of round 1');
  const workId = values['work-id'];
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(workId)) fail(`--work-id must be one token of letters, digits, dots, dashes and underscores, got "${workId}"`);
  const runner = requireRunner(caller);
  const root = git(['rev-parse', '--show-toplevel']).trim();
  const note = readText(values.note, 'the note');
  const out = resolve(values.out);

  let areas;
  let target;
  let commands = [];
  let problems = [];
  let planText;
  let range;
  let checklistRef;
  if (kind === 'code') {
    if (git(['status', '--porcelain', '--untracked-files=no']).trim() !== '') {
      fail('the tree has uncommitted changes; commit them first: a code review reviews commits, and the verdict names the reviewed commit');
    }
    const head = git(['rev-parse', 'HEAD']).trim();
    const fork = mergeBase(base, head);
    if (fork === head) fail(`HEAD has no commits of its own on top of ${base}; there is nothing to review`);
    areas = areasOfRange(base, head);
    const paths = changedFiles(fork, head, { renames: false }).map((c) => c.path);
    const nativeFiles = areas.find((a) => a.id === 'native')?.files ?? [];
    commands = validationCommands(paths, { tmpDir: tmpdir().replace(/\\/g, '/'), nativeFiles });
    const headFiles = new Set([...listTree(head, 'supabase/migrations'), ...listTree(head, 'supabase/tests')]);
    const firstLines = readBlobs(head, [...headFiles].filter((p) => MIGRATION.test(p)));
    const rehearsal = rehearsalCommands(
      planRehearsals(changedFiles(fork, head, { renames: true }), headFiles, (p) => (firstLines.get(p) ?? '').split(/\r?\n/)[0] ?? null),
    );
    commands.push(...rehearsal.commands);
    problems = rehearsal.problems;
    const count = git(['rev-list', '--count', `${fork}..${head}`]).trim();
    target = `The ${count} commit(s) ${fork}..${head} on top of ${base}, reviewed with --scope range.`;
    range = `${fork}..${head}`;
    if (round === '2') {
      const state = JSON.parse(readText(values.state, 'the state file'));
      const first = state.rounds?.[0]?.head_sha;
      if (!/^[0-9a-f]{40}$/.test(first ?? '')) fail(`${values.state} has no round 1 with a reviewed sha`);
      if (!isAncestor(first, head)) fail(`round 1 reviewed ${first.slice(0, 12)}, which is not in HEAD; round 2 reviews the fix on top of it`);
      range = `${first}..${head}`;
      target = `Round 2: the fix commits ${range}, on top of the round 1 review of ${first.slice(0, 12)}.`;
    }
    checklistRef = head;
  } else {
    if (!values['plan-file']) fail('--plan-file is required for a plan review');
    if (values.areas === undefined) fail('--areas is required for a plan review: the areas the plan will touch, comma-separated, or none');
    const config = JSON.parse(readFileSync(AREAS_FILE, 'utf8'));
    const ids = values.areas === 'none' ? [] : values.areas.split(',').map((s) => s.trim()).filter(Boolean);
    const unknown = ids.filter((id) => !(id in config.areas));
    if (unknown.length > 0) fail(`unknown area ${unknown.join(', ')}; the areas are ${Object.keys(config.areas).join(', ')}`);
    areas = ids.map((id) => ({ id, title: config.areas[id].title, checklist: config.areas[id].checklist, files: [] }));
    planText = readText(values['plan-file'], 'the plan');
    target = `The plan in ${values['plan-file']} (no code yet; the areas were named with --areas).`;
    checklistRef = 'HEAD';
  }

  const lists = [GENERAL, ...areas.map((a) => a.checklist)];
  const checklists = readBlobs(checklistRef, [...new Set(lists)]);
  for (const path of lists) if (!checklists.has(path)) fail(`${path} is missing at ${checklistRef}`);
  writeFileSync(out, buildContext({ workId, kind, note, planText, target, areas, checklists, commands, problems }));

  console.log(`Context written to ${out}`);
  console.log(`Review areas: ${areas.length ? areas.map((a) => a.id).join(', ') : 'none'}`);
  if (problems.length > 0) console.log(`Problems the checks already see: ${problems.length} (listed in the context)`);
  const notice = codexReviewerNotice({ caller, platform: process.platform, env: process.env });
  if (notice) console.log(`\n${notice}`);
  const tests = values.tests ? ` --test-evidence ${sh(resolve(values.tests))}` : '';
  console.log('\nRun in the background (minutes to half an hour), then wait in the foreground:');
  if (round === '1') {
    const scope = kind === 'code' ? ` --scope range --range ${range}` : '';
    console.log(`  ${python} ${sh(runner)} start --caller ${caller} --repo ${sh(root)} --work-id ${workId} --kind ${kind}${scope} --context-file ${sh(out)}${tests}`);
    console.log(`  ${python} ${sh(runner)} wait --repo ${sh(root)} --work-id ${workId} --rodada 1`);
  } else {
    const extra = kind === 'code' ? ` --range ${range}` : ` --plan-file ${sh(resolve(values['plan-file']))}`;
    console.log(`  ${python} ${sh(runner)} verify --caller ${caller} --repo ${sh(root)} --state ${sh(resolve(values.state))} --context-file ${sh(out)}${tests}${extra}`);
    console.log(`  ${python} ${sh(runner)} wait --state ${sh(resolve(values.state))} --rodada 2`);
  }
  if (kind === 'code') console.log(`\nAfter an approval: node scripts/cross-review-tricigo.mjs line --state <state.json>`);
} catch (error) {
  if (error instanceof CrossReviewError) fail(error.message);
  const stderr = error?.stderr ? String(error.stderr).trim() : '';
  fail((stderr || error?.message || String(error)).split('\n')[0]);
}
