// node --test scripts/ci/fingerprint-rules.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  changedSources,
  compareVersions,
  easBuildNativeContents,
  isNativePatch,
  judgeFingerprint,
  lifecycleScriptsContents,
  missingRequiredSources,
  nativePatchesContents,
  notNativeReason,
  patchedMeasuringTools,
  sourceSkipMask,
} from './lib/fingerprint-rules.mjs';

test('patchedMeasuringTools names a pnpm patch of the measuring tools', () => {
  assert.deepEqual(patchedMeasuringTools({ '@expo/dom-webview@55.0.3': 'p', '@expo/fingerprint@0.16.6': 'q', '@expo/config': 'r' }), [
    '@expo/fingerprint@0.16.6',
    '@expo/config',
  ]);
  assert.deepEqual(patchedMeasuringTools({ '@expo/config-plugins@10.0.0': 'p' }), []);
  assert.deepEqual(patchedMeasuringTools(undefined), []);
});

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
  const SourceSkips = { None: 0, ExpoConfigVersions: 1, PackageJsonScriptsAll: 1024, GitIgnore: 2048, ExpoConfigExtraSection: 4096, ExpoConfigAll: 256 };
  assert.equal(sourceSkipMask(SourceSkips, 512), 512 | 1 | 1024 | 2048 | 4096);
});

test('a native change without a bump passes with a warning when the PR says why it is not native', () => {
  const r = judgeFingerprint(fp('1.8.0', 'h1'), fp('1.8.0', 'h2'), { notNative: 'only ajv moved, used by config plugins at build' });
  assert.equal(r.ok, true);
  assert.equal(r.level, 'warning');
  assert.match(r.message, /Not native because: only ajv moved/);
});

test('the reason does not excuse a version that goes down', () => {
  assert.equal(judgeFingerprint(fp('1.8.0', 'h1'), fp('1.7.0', 'h2'), { notNative: 'a long enough reason' }).ok, false);
});

test('notNativeReason reads the line of the PR description', () => {
  assert.equal(notNativeReason('## Tests\r\nNot native because: only ajv moved\r\n'), 'only ajv moved');
  assert.equal(notNativeReason('Not native because: short'), null);
  assert.equal(notNativeReason('Not native because:'), null);
  assert.equal(notNativeReason('<!-- Not native because: <reason> -->'), null);
  assert.equal(notNativeReason(undefined), null);
});

test('notNativeReason ignores a line nobody sees', () => {
  assert.equal(notNativeReason('<!--\nNot native because: hidden inside a comment\n-->\n'), null);
  assert.equal(notNativeReason('```\nNot native because: inside a code block here\n```\n'), null);
  assert.equal(notNativeReason('<!-- open comment\nNot native because: never closed comment\n'), null);
  assert.equal(notNativeReason('```\ncode\n```\nNot native because: after the block, visible\n'), 'after the block, visible');
});

test('easBuildNativeContents keeps what can change the binary', () => {
  const eas = {
    cli: { version: '>= 12' },
    submit: { production: { ios: { appleId: 'x' } } },
    build: {
      base: { node: '20', resourceClass: 'large', env: { EXPO_PUBLIC_URL: 'a', SENTRY_ORG: 'o' }, android: { resourceClass: 'm', buildType: 'apk' } },
      production: { extends: 'base', channel: 'production' },
    },
  };
  const out = JSON.parse(easBuildNativeContents(eas));
  assert.deepEqual(out, {
    base: { android: { buildType: 'apk' }, env: { SENTRY_ORG: 'o' }, node: '20' },
    production: { channel: 'production', extends: 'base' },
  });
  const changed = structuredClone(eas);
  changed.submit.production.ios.appleId = 'y';
  changed.build.base.env.EXPO_PUBLIC_URL = 'b';
  changed.build.base.resourceClass = 'medium';
  assert.equal(easBuildNativeContents(changed), easBuildNativeContents(eas));
  changed.build.production.channel = 'beta';
  assert.notEqual(easBuildNativeContents(changed), easBuildNativeContents(eas));
});

test('lifecycleScriptsContents keeps only the scripts a store build runs', () => {
  const pkg = { scripts: { lint: 'eslint .', postinstall: 'patch', 'eas-build-pre-install': 'x', dev: 'expo start' } };
  assert.equal(lifecycleScriptsContents(pkg), '{"eas-build-pre-install":"x","postinstall":"patch"}');
  assert.equal(lifecycleScriptsContents({}), '{}');
});

test('isNativePatch: native unless every path is JavaScript, TypeScript or docs', () => {
  const d = (path) => `diff --git a/${path} b/${path}\n`;
  for (const path of [
    'ios/DomWebView.swift',
    'android/build.gradle',
    'ReactAndroid/proguard-rules.pro',
    'ReactAndroid/gradle.properties',
    'ReactAndroid/src/main/res/values/strings.xml',
    'scripts/cocoapods/utils.rb',
    'ReactCommon/cmake-utils/folly-flags.cmake',
    'Libraries/Vibration/NativeVibration.js',
    'src/specs/ViewNativeComponent.ts',
    'package.json',
  ]) {
    assert.equal(isNativePatch(d(path)), true, path);
  }
  assert.equal(isNativePatch(d('build/index.js')), false);
  assert.equal(isNativePatch(d('lib/index.d.ts') + d('README.md') + d('build/index.js.map')), false);
  assert.equal(isNativePatch('diff --git a/lib/index.js b/lib/index.js\n+// see android/README\n'), false);
  assert.equal(isNativePatch('not a patch'), true);
});

test('nativePatchesContents lists the native patches only, in order', () => {
  const files = {
    'patches/a.patch': 'diff --git a/ios/A.swift b/ios/A.swift\n+x\n',
    'patches/b.patch': 'diff --git a/build/b.js b/build/b.js\n+y\n',
  };
  const out = JSON.parse(nativePatchesContents({ 'z@1': 'patches/a.patch', 'b@1': 'patches/b.patch' }, (p) => files[p]));
  assert.deepEqual(out, [{ dependency: 'z@1', patch: files['patches/a.patch'] }]);
  assert.equal(nativePatchesContents(undefined, () => ''), '[]');
});

test('missingRequiredSources names what @expo/fingerprint failed to read', () => {
  const all = ['expoConfig', 'expoAutolinkingConfig:android', 'expoAutolinkingConfig:ios', 'rncoreAutolinkingConfig:android', 'rncoreAutolinkingConfig:ios']
    .map((id) => ({ type: 'contents', id, hash: 'h' }));
  assert.deepEqual(missingRequiredSources(all), []);
  assert.deepEqual(missingRequiredSources(all.slice(1)), ['expoConfig']);
  const nullHash = all.map((s) => (s.id === 'expoAutolinkingConfig:ios' ? { ...s, hash: null } : s));
  assert.deepEqual(missingRequiredSources(nullHash), ['expoAutolinkingConfig:ios']);
});

test('sourceSkipMask refuses an installed version that lacks a skip', () => {
  assert.throws(() => sourceSkipMask({ ExpoConfigVersions: 1 }, 0), /PackageJsonScriptsAll/);
});
