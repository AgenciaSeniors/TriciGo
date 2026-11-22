// Preflight of store-release.yml. Runs without secrets.
// CLI: node scripts/release/preflight.mjs <app> <platform>
// Reads GITHUB_REF, checks the release notes, and writes version= and legs= to GITHUB_OUTPUT.
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { readNotes, notesPath } from './release-notes.mjs';

const APPS = ['client', 'driver'];
const PLATFORMS = ['ios', 'android'];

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

function main([app = 'both', platform = 'all']) {
  const ref = process.env.GITHUB_REF ?? '';
  if (!isReleaseRef(ref)) {
    console.error(`::error::Publishing runs only from master or release/<version>, not ${ref}`);
    process.exit(1);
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
  if (failed) process.exit(1);
  const out = process.env.GITHUB_OUTPUT;
  if (out) appendFileSync(out, `version=${version}\nlegs=${JSON.stringify(legs)}\n`);
  console.log(`version ${version}; legs ${legs.map((l) => `${l.app}/${l.platform}`).join(', ')}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(`::error::${err.message}`);
    process.exit(1);
  }
}
