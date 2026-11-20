#!/usr/bin/env node
// Fails when this PR's lockfile brings a high or critical advisory that master's lockfile does not
// have (scripts/ci/lib/audit-diff.mjs):
//   node scripts/ci/audit-new-advisories.mjs --base origin/master [--accepted <file>]
//   node scripts/ci/audit-new-advisories.mjs --base-report <json> --head-report <json> [--accepted <file>]
// The second form compares two saved `pnpm audit --prod --json` reports (the tests use it).
// --accepted defaults to security/audit-accepted.json: [{ "id", "reason", "until" }]. In CI the
// list comes from master, so an acceptance lands in its own PR before the dependency that needs it.
// Exit 0 nothing new, 1 something new, 2 the audit could not run (registry down, bad file).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { git, mergeBase } from '../lib/git-read.mjs';
import { newAdvisories, validateAccepted } from './lib/audit-diff.mjs';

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

// The `pnpm audit --prod --json` report of a checkout, or null when pnpm gave none (twice).
function audit(dir) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const r = spawnSync('pnpm', ['audit', '--prod', '--json'], {
      cwd: dir,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      timeout: 5 * 60 * 1000,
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

const accepted = readJson(values.accepted ?? 'security/audit-accepted.json', 'the accepted list');
const invalid = validateAccepted(accepted);
if (invalid.length) fail(invalid.join(' '));

let baseReport;
let headReport;
if (values['base-report'] !== undefined || values['head-report'] !== undefined) {
  if (values['base-report'] === undefined || values['head-report'] === undefined) fail('--base-report and --head-report go together');
  baseReport = readJson(values['base-report'], 'the base report');
  headReport = readJson(values['head-report'], 'the head report');
} else {
  if (!values.base) fail('--base is required');
  const baseDir = mkdtempSync(join(tmpdir(), 'audit-base-'));
  rmSync(baseDir, { recursive: true, force: true });
  try {
    git(['worktree', 'add', '--detach', baseDir, mergeBase(values.base, 'HEAD')]);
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

const result = newAdvisories(baseReport, headReport, accepted, new Date().toISOString().slice(0, 10));
for (const notice of result.notices) console.log(`::notice::${notice}`);
for (const error of result.errors) console.log(`::error::New advisory: ${error}`);
console.log(result.errors.length ? `${result.errors.length} new high or critical advisory(ies).` : 'No new high or critical advisory.');
process.exit(result.errors.length ? 1 : 0);
