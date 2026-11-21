#!/usr/bin/env node
// Compares the fingerprints written by native-fingerprint.mjs:
//   node scripts/ci/compare-fingerprints.mjs <dir> <app>...
// reads <dir>/base-<app>.json and <dir>/head-<app>.json for each app. Exit 1 when an app changed
// native code without bumping expo.version, 2 when a file is missing or unreadable. PR_BODY (the
// PR description) may carry a line "Not native because: <reason>", which turns that failure into a
// warning for reviewers to judge. .github/workflows/native-fingerprint.yml takes this file from
// master.
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { changedSources, judgeFingerprint, notNativeReason } from './lib/fingerprint-rules.mjs';

const [dir, ...apps] = process.argv.slice(2);
if (!dir || apps.length === 0) {
  console.error('usage: compare-fingerprints.mjs <dir> <app>...');
  process.exit(2);
}

function read(file) {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'));
    if (typeof value?.hash !== 'string' || !value.hash || !Array.isArray(value.sources)) {
      throw new Error('no hash or sources');
    }
    return value;
  } catch (error) {
    console.log(`::error::cannot read ${file}: ${error.message}`);
    process.exit(2);
  }
}

const notNative = notNativeReason(process.env.PR_BODY);
let failed = false;
const summary = ['## Native change vs version', ''];
for (const app of apps) {
  const base = read(join(dir, `base-${app}.json`));
  const head = read(join(dir, `head-${app}.json`));
  const verdict = judgeFingerprint(base, head, { notNative });
  console.log(`::${verdict.level}::${verdict.message}`);
  summary.push(`- ${verdict.message}`);
  if (base.hash !== head.hash) {
    const changed = changedSources(base.sources, head.sources);
    console.log(`${app}: changed sources:\n  ${changed.join('\n  ')}`);
    summary.push(`  - changed: ${changed.map((key) => `\`${key}\``).join(', ')}`);
  }
  if (!verdict.ok) failed = true;
}
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join('\n')}\n`);
process.exit(failed ? 1 : 0);
