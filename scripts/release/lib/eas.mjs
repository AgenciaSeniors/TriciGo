// Picks the EAS build to publish: finished, production profile, this commit and version.
// Any such build is taken, also one started from a PC: the build list eas-cli prints does not
// say whether it included uncommitted changes (docs/runbooks/store-release.md says how to avoid that).
// CLI:
//   node scripts/release/lib/eas.mjs pick --platform ios --version 1.8.1 --commit <sha> < builds.json
//     prints the build as JSON; exits 3 when there is none (the workflow then builds).
//   node scripts/release/lib/eas.mjs project --app client --out <dir>
//     writes a minimal app.json and package.json, enough for `eas build:list` without installing
//     the repository's dependencies (the publish job, which holds the store keys, installs nothing).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

export function pickBuild(builds, { platform, version, commit }) {
  const matches = builds
    .filter(
      (b) =>
        b.status === 'FINISHED' &&
        b.buildProfile === 'production' &&
        b.platform === platform.toUpperCase() &&
        b.appVersion === version &&
        b.gitCommitHash === commit &&
        b.artifacts?.applicationArchiveUrl,
    )
    .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
  const b = matches[0];
  if (!b) return null;
  return {
    id: b.id,
    platform,
    version: b.appVersion,
    buildNumber: String(b.appBuildVersion),
    commit: b.gitCommitHash,
    archiveUrl: b.artifacts.applicationArchiveUrl,
  };
}

// Only what eas-cli needs to find the EAS project: no plugins, so no package is loaded.
export function minimalProject(appJson) {
  const e = appJson.expo;
  const projectId = e.extra?.eas?.projectId;
  if (!e.slug || !e.owner || !projectId) throw new Error('app.json needs expo.slug, expo.owner and expo.extra.eas.projectId');
  return {
    appJson: { expo: { name: e.name, slug: e.slug, owner: e.owner, version: e.version, extra: { eas: { projectId } } } },
    packageJson: { name: `store-release-${e.slug}`, version: '1.0.0', private: true },
  };
}

function main(argv) {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      platform: { type: 'string' }, version: { type: 'string' }, commit: { type: 'string' },
      app: { type: 'string' }, out: { type: 'string' },
    },
  });
  if (positionals[0] === 'project') {
    const { appJson, packageJson } = minimalProject(JSON.parse(readFileSync(`apps/${values.app}/app.json`, 'utf8')));
    mkdirSync(values.out, { recursive: true });
    writeFileSync(join(values.out, 'app.json'), JSON.stringify(appJson, null, 2));
    writeFileSync(join(values.out, 'package.json'), JSON.stringify(packageJson, null, 2));
    return;
  }
  if (positionals[0] !== 'pick') throw new Error('usage: eas.mjs pick|project ...');
  const parsed = JSON.parse(readFileSync(0, 'utf8'));
  const builds = Array.isArray(parsed) ? parsed : [parsed];
  const picked = pickBuild(builds, values);
  if (!picked) process.exit(3);
  process.stdout.write(`${JSON.stringify(picked)}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
