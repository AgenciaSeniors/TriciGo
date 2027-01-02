// node scripts/list-open-pr-files.mjs <open-list.json> <open-prs.json>
// Run by .github/workflows/pr-gate.yml (taken from master). Reads the `gh pr list --json number,files`
// output, completes over REST every PR whose list may be cut or is missing (scripts/lib/open-pr-files.mjs)
// and writes [{ number, files }] for scripts/check-pr.mjs --open-prs. Needs GH_TOKEN and GITHUB_REPOSITORY.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { openPrFiles } from './lib/open-pr-files.mjs';

const [listFile, out] = process.argv.slice(2);
const repo = process.env.GITHUB_REPOSITORY;
if (!listFile || !out || !repo) {
  console.error('list-open-pr-files: usage: node scripts/list-open-pr-files.mjs <open-list.json> <open-prs.json> (GITHUB_REPOSITORY set)');
  process.exit(2);
}
const readAll = (number) =>
  execFileSync('gh', ['api', '--paginate', `repos/${repo}/pulls/${number}/files?per_page=100`, '--jq', '.[].filename'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\n')
    .filter(Boolean);
const { prs, readInFull } = openPrFiles(JSON.parse(readFileSync(listFile, 'utf8')), readAll);
writeFileSync(out, JSON.stringify(prs));
console.log(`open PRs read: ${prs.length} (${readInFull.length} read in full over REST${readInFull.length ? `: #${readInFull.join(', #')}` : ''})`);
