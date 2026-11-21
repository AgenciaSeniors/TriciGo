// node --test scripts/ci/fingerprint-rules.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changedSources, compareVersions, judgeFingerprint, sourceSkipMask } from './lib/fingerprint-rules.mjs';

const fp = (version, hash, sources = []) => ({ app: 'client', version, hash, sources });

test('compareVersions orders x.y.z numerically', () => {
  assert.equal(compareVersions('1.10.0', '1.9.9'), 1);
  assert.equal(compareVersions('1.8.0', '1.8.0'), 0);
  assert.equal(compareVersions('1.8', '1.8.1'), -1);
});

test('compareVersions refuses a version that is not x.y.z', () => {
  assert.throws(() => compareVersions('1.8.0-beta', '1.8.0'), /not a version/);
  assert.throws(() => compareVersions('1.8.0', undefined), /not a version/);
});

test('same fingerprint: no native change', () => {
  const r = judgeFingerprint(fp('1.8.0', 'h1'), fp('1.8.0', 'h1'));
  assert.equal(r.ok, true);
  assert.equal(r.level, 'notice');
});

test('same fingerprint and a version bump: still no native change', () => {
  assert.equal(judgeFingerprint(fp('1.8.0', 'h1'), fp('1.8.1', 'h1')).ok, true);
});

test('native change without a version bump fails', () => {
  const r = judgeFingerprint(fp('1.8.0', 'h1'), fp('1.8.0', 'h2'));
  assert.equal(r.ok, false);
  assert.equal(r.level, 'error');
  assert.match(r.message, /expo\.version is still 1\.8\.0/);
  assert.match(r.message, /apps\/client\/app\.json/);
});

test('native change with a version bump passes with a warning', () => {
  const r = judgeFingerprint(fp('1.8.0', 'h1'), fp('1.9.0', 'h2'));
  assert.equal(r.ok, true);
  assert.equal(r.level, 'warning');
  assert.match(r.message, /store build/);
});

test('a version that goes down fails', () => {
  const r = judgeFingerprint(fp('1.8.0', 'h1'), fp('1.7.9', 'h2'));
  assert.equal(r.ok, false);
  assert.match(r.message, /went down/);
});

test('a version that cannot be read fails instead of passing', () => {
  const r = judgeFingerprint(fp('1.8.0', 'h1'), fp('', 'h2'));
  assert.equal(r.ok, false);
  assert.match(r.message, /not a version/);
});

test('changedSources names what was added, removed or changed', () => {
  const base = [
    { type: 'file', filePath: 'app.json', hash: 'a' },
    { type: 'dir', filePath: 'plugins', hash: 'b' },
    { type: 'contents', id: 'expoAutolinkingConfig:android', hash: 'c' },
  ];
  const head = [
    { type: 'file', filePath: 'app.json', hash: 'a2' },
    { type: 'dir', filePath: 'plugins', hash: 'b' },
    { type: 'contents', id: 'packageJson:scripts', hash: 'd' },
  ];
  assert.deepEqual(changedSources(base, head), [
    'contents:expoAutolinkingConfig:android',
    'contents:packageJson:scripts',
    'file:app.json',
  ]);
});

test('sourceSkipMask adds the skipped sources to the defaults', () => {
  const SourceSkips = { None: 0, ExpoConfigVersions: 1, PackageJsonScriptsAll: 1024, GitIgnore: 2048, ExpoConfigAll: 256 };
  assert.equal(sourceSkipMask(SourceSkips, 512), 512 | 1 | 1024 | 2048);
});

test('sourceSkipMask refuses an installed version that lacks a skip', () => {
  assert.throws(() => sourceSkipMask({ ExpoConfigVersions: 1 }, 0), /PackageJsonScriptsAll/);
});
