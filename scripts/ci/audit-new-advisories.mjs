#!/usr/bin/env node
// Fails when this PR's lockfile brings a high or critical advisory that master's lockfile does not
// have (scripts/ci/lib/audit-diff.mjs):
//   node scripts/ci/audit-new-advisories.mjs --base origin/master [--accepted <file>]
//   node scripts/ci/audit-new-advisories.mjs --base-report <json> --head-report <json> [--accepted <file>]
// The second form compares two saved `pnpm audit --prod --json` reports (the tests use it).
// --accepted defaults to security/audit-accepted.json: [{ "id", "module", "reason", "until" }], at
// most a year away. In CI the list comes from master, so an acceptance lands in its own PR before
// the dependency that needs it. With --base, a PR that changes `auditConfig` (package.json or
// pnpm-workspace.yaml) fails before auditing: it would hide advisories from its own audit.
// Exit 0 nothing new, 1 something new or auditConfig changed, 2 the audit could not run.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { git, mergeBase, readBlobs } from '../lib/git-read.mjs';
import { auditConfigProblems, newAdvisories, validateAccepted } from './lib/audit-diff.mjs';

const REGISTRY = 'https://registry.npmjs.org/';

function fail(message) {
  console.error(`audit: ${message}`);
  process.exit(2);
}

function readJson(path, what) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    return fail(`cannot read ${what} ${path}: ${error.message.split('\n')[0]}`);
  }
}

// The `pnpm audit --prod --json` report of a checkout, or null when pnpm gave none (twice). The
// registry and the audit level are passed on the command line, which wins over any .npmrc of the
// PR. Each call gets three minutes: four calls must fit in the job's time limit.
function audit(dir) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const r = spawnSync('pnpm', ['audit', '--prod', '--json', '--audit-level', 'low', '--registry', REGISTRY], {
      cwd: dir,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      timeout: 3 * 60 * 1000,
      shell: process.platform === 'win32',
    });
    try {
      const report = JSON.parse(r.stdout);
      if (report && report.advisories) return report;
    } catch {
      // retried once
    }
  }
  return null;
}

const { values } = parseArgs({
  strict: true,
  allowPositionals: false,
  options: {
    base: { type: 'string' },
    accepted: { type: 'string' },
    'base-report': { type: 'string' },
    'head-report': { type: 'string' },
  },
});

const today = new Date().toISOString().slice(0, 10);
const accepted = readJson(values.accepted ?? 'security/audit-accepted.json', 'the accepted list');
const invalid = validateAccepted(accepted, today);
if (invalid.length) fail(invalid.join(' '));

let baseReport;
let headReport;
if (values['base-report'] !== undefined || values['head-report'] !== undefined) {
  if (values['base-report'] === undefined || values['head-report'] === undefined) fail('--base-report and --head-report go together');
  baseReport = readJson(values['base-report'], 'the base report');
  headReport = readJson(values['head-report'], 'the head report');
} else {
  if (!values.base) fail('--base is required');
  // A PR that changes auditConfig is refused before auditing: it would hide advisories.
  const fork = mergeBase(values.base, 'HEAD');
  const read = (ref) => readBlobs(ref, ['package.json', 'pnpm-workspace.yaml']);
  const [baseFiles, headFiles] = [read(fork), read('HEAD')];
  const parse = (text) => (text === undefined ? null : JSON.parse(text));
  const configProblems = auditConfigProblems({
    basePackage: parse(baseFiles.get('package.json')),
    headPackage: parse(headFiles.get('package.json')),
    baseWorkspace: baseFiles.get('pnpm-workspace.yaml'),
    headWorkspace: headFiles.get('pnpm-workspace.yaml'),
  });
  if (configProblems.length) {
    for (const problem of configProblems) console.log(`::error::${problem}`);
    process.exit(1);
  }
  const baseDir = mkdtempSync(join(tmpdir(), 'audit-base-'));
  rmSync(baseDir, { recursive: true, force: true });
  try {
    git(['worktree', 'add', '--detach', baseDir, fork]);
  } catch (error) {
    fail(`cannot check out the base: ${String(error.stderr || error.message).trim().split('\n')[0]}`);
  }
  try {
    baseReport = audit(baseDir);
    headReport = audit(process.cwd());
  } finally {
    try {
      git(['worktree', 'remove', '--force', baseDir]);
    } catch {
      // a leftover temporary worktree is harmless; `git worktree prune` clears it
    }
  }
  if (!baseReport || !headReport) fail(`pnpm audit gave no report for the ${baseReport ? 'PR' : 'base'}`);
}

const result = newAdvisories(baseReport, headReport, accepted, today);
for (const notice of result.notices) console.log(`::notice::${notice}`);
for (const error of result.errors) console.log(`::error::New advisory: ${error}`);
console.log(result.errors.length ? `${result.errors.length} new high or critical advisory(ies).` : 'No new high or critical advisory.');
process.exit(result.errors.length ? 1 : 0);
