// Preflight of store-release.yml. Runs without the store keys.
// CLI: node scripts/release/preflight.mjs <app> <platform>
// Reads GITHUB_REF, checks the `stores` environment (inside GitHub Actions, with GITHUB_TOKEN)
// and the release notes, and writes version= and legs= to GITHUB_OUTPUT.
//
// The environment check matters because GitHub creates a missing environment, with no
// protection, the first time a job names it. If preflight fails, the publish job never starts.
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { readNotes, notesPath } from './release-notes.mjs';

const APPS = ['client', 'driver'];
const PLATFORMS = ['ios', 'android'];
export const ENVIRONMENT = 'stores';
export const ALLOWED_BRANCHES = ['master', 'release/*'];

export function environmentProblems(env, policies) {
  if (!env) {
    return [`the GitHub environment "${ENVIRONMENT}" does not exist: create it as docs/runbooks/store-release.md says, before any run`];
  }
  const problems = [];
  const reviewers = (env.protection_rules ?? [])
    .filter((r) => r.type === 'required_reviewers')
    .flatMap((r) => r.reviewers ?? []);
  if (!reviewers.length) problems.push(`"${ENVIRONMENT}" has no required reviewer`);
  const policy = env.deployment_branch_policy;
  if (!policy || policy.custom_branch_policies !== true) {
    problems.push(`"${ENVIRONMENT}" must accept only selected branches (${ALLOWED_BRANCHES.join(', ')})`);
  } else {
    for (const p of policies ?? []) {
      if ((p.type ?? 'branch') !== 'branch' || !ALLOWED_BRANCHES.includes(p.name)) {
        problems.push(`"${ENVIRONMENT}" also accepts the ${p.type ?? 'branch'} pattern "${p.name}"`);
      }
    }
  }
  return problems;
}

async function readEnvironment({ repository, token, apiUrl = 'https://api.github.com', fetchImpl = globalThis.fetch }) {
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  const base = `${apiUrl}/repos/${repository}/environments/${ENVIRONMENT}`;
  const envRes = await fetchImpl(base, { headers });
  if (envRes.status === 404) return { env: null, policies: [] };
  if (!envRes.ok) throw new Error(`could not read the "${ENVIRONMENT}" environment: HTTP ${envRes.status}`);
  const env = await envRes.json();
  if (env.deployment_branch_policy?.custom_branch_policies !== true) return { env, policies: [] };
  const polRes = await fetchImpl(`${base}/deployment-branch-policies?per_page=100`, { headers });
  if (!polRes.ok) throw new Error(`could not read the branches of "${ENVIRONMENT}": HTTP ${polRes.status}`);
  return { env, policies: (await polRes.json()).branch_policies ?? [] };
}

export function isReleaseRef(ref) {
  return ref === 'refs/heads/master' || /^refs\/heads\/release\/[^/]+$/.test(ref);
}

export function selectLegs(app, platform) {
  const apps = app === 'both' ? APPS : [app];
  const platforms = platform === 'all' ? PLATFORMS : [platform];
  if (!apps.every((a) => APPS.includes(a))) throw new Error(`unknown app ${app}`);
  if (!platforms.every((p) => PLATFORMS.includes(p))) throw new Error(`unknown platform ${platform}`);
  return apps.flatMap((a) => platforms.map((p) => ({ app: a, platform: p })));
}

export function commonVersion(versions) {
  const values = [...new Set(Object.values(versions))];
  if (values.length !== 1) {
    throw new Error(`the apps have different versions: ${Object.entries(versions).map(([a, v]) => `${a} ${v}`).join(', ')}`);
  }
  if (!/^\d+\.\d+\.\d+$/.test(values[0])) throw new Error(`version ${values[0]} is not x.y.z`);
  return values[0];
}

async function main([app = 'both', platform = 'all']) {
  const ref = process.env.GITHUB_REF ?? '';
  if (!isReleaseRef(ref)) {
    console.error(`::error::Publishing runs only from master or release/<version>, not ${ref}`);
    process.exitCode = 1;
    return;
  }
  if (process.env.GITHUB_ACTIONS) {
    if (!process.env.GITHUB_TOKEN || !process.env.GITHUB_REPOSITORY) throw new Error('GITHUB_TOKEN and GITHUB_REPOSITORY must be set');
    const { env, policies } = await readEnvironment({
      repository: process.env.GITHUB_REPOSITORY, token: process.env.GITHUB_TOKEN, apiUrl: process.env.GITHUB_API_URL,
    });
    const problems = environmentProblems(env, policies);
    for (const p of problems) console.error(`::error::${p}`);
    if (problems.length) {
      process.exitCode = 1;
      return;
    }
  } else {
    console.log(`not in GitHub Actions: the "${ENVIRONMENT}" environment was not checked`);
  }
  const versions = Object.fromEntries(
    APPS.map((a) => [a, JSON.parse(readFileSync(`apps/${a}/app.json`, 'utf8')).expo.version]),
  );
  const version = commonVersion(versions);
  const legs = selectLegs(app, platform);
  let failed = false;
  for (const a of new Set(legs.map((l) => l.app))) {
    const { problems } = readNotes(a);
    for (const p of problems) {
      console.error(`::error file=${notesPath(a)}::${p}`);
      failed = true;
    }
  }
  if (failed) {
    process.exitCode = 1;
    return;
  }
  const out = process.env.GITHUB_OUTPUT;
  if (out) appendFileSync(out, `version=${version}\nlegs=${JSON.stringify(legs)}\n`);
  console.log(`version ${version}; legs ${legs.map((l) => `${l.app}/${l.platform}`).join(', ')}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`::error::${err.message}`);
    process.exitCode = 1;
  });
}
