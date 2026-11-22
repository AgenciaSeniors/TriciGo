import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickBuild } from '../lib/eas.mjs';

const build = (over = {}) => ({
  id: 'b1', status: 'FINISHED', platform: 'IOS', buildProfile: 'production', distribution: 'STORE',
  appVersion: '1.8.1', appBuildVersion: '45', gitCommitHash: 'abc',
  artifacts: { applicationArchiveUrl: 'https://expo.dev/artifacts/eas/x.ipa' }, ...over,
});
const want = { platform: 'ios', version: '1.8.1', commit: 'abc' };

test('pickBuild returns the finished production build of this commit and version', () => {
  assert.deepEqual(pickBuild([build()], want), {
    id: 'b1', platform: 'ios', version: '1.8.1', buildNumber: '45', commit: 'abc',
    archiveUrl: 'https://expo.dev/artifacts/eas/x.ipa',
  });
});

test('pickBuild ignores other commits, versions, profiles, platforms and unfinished builds', () => {
  for (const over of [
    { gitCommitHash: 'zzz' }, { appVersion: '1.8.0' }, { buildProfile: 'preview' },
    { platform: 'ANDROID' }, { status: 'ERRORED' }, { artifacts: {} },
  ]) {
    assert.equal(pickBuild([build(over)], want), null, JSON.stringify(over));
  }
});

test('pickBuild takes the newest when two match', () => {
  const picked = pickBuild(
    [build({ id: 'old', createdAt: '2026-11-21T10:00:00Z' }), build({ id: 'new', createdAt: '2026-11-22T10:00:00Z' })],
    want,
  );
  assert.equal(picked.id, 'new');
});

test('minimalProject keeps only what eas-cli needs to find the project, no plugins', async () => {
  const { minimalProject } = await import('../lib/eas.mjs');
  const real = {
    expo: {
      name: 'TriciGo', slug: 'tricigo-client', owner: 'edua2005', version: '1.8.1',
      plugins: ['expo-router', ['@rnmapbox/maps', {}]], ios: { bundleIdentifier: 'app.tricigo.client' },
      extra: { eas: { projectId: 'p1' }, other: 'x' },
    },
  };
  const { appJson, packageJson } = minimalProject(real);
  assert.deepEqual(appJson, { expo: { name: 'TriciGo', slug: 'tricigo-client', owner: 'edua2005', version: '1.8.1', extra: { eas: { projectId: 'p1' } } } });
  assert.equal(packageJson.private, true);
  assert.equal('dependencies' in packageJson, false);
  assert.throws(() => minimalProject({ expo: { slug: 's', owner: 'o' } }), /projectId/);
});
