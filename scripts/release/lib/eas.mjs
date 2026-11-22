// Picks the EAS build to publish: finished, production profile, this commit and version.
// Any such build is taken, also one started from a PC: EAS does not report whether it
// included uncommitted changes (docs/runbooks/store-release.md says how to avoid that).
// CLI: node scripts/release/lib/eas.mjs pick --platform ios --version 1.8.1 --commit <sha> < builds.json
// Prints the build as JSON; exits 3 when there is none (the workflow then builds).
import { readFileSync } from 'node:fs';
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

function main(argv) {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { platform: { type: 'string' }, version: { type: 'string' }, commit: { type: 'string' } },
  });
  if (positionals[0] !== 'pick') throw new Error('usage: eas.mjs pick --platform --version --commit < builds.json');
  const parsed = JSON.parse(readFileSync(0, 'utf8'));
  const builds = Array.isArray(parsed) ? parsed : [parsed];
  const picked = pickBuild(builds, values);
  if (!picked) process.exit(3);
  process.stdout.write(`${JSON.stringify(picked)}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
