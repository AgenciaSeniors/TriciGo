#!/usr/bin/env node
// Writes the Expo native fingerprint of one app of a checkout to a JSON file:
//   node scripts/ci/native-fingerprint.mjs <checkout-dir> <client|driver> <out-file>
//   -> {"app","version","hash","sources":[...]}
// @expo/fingerprint and @expo/config are loaded from that checkout's own node_modules: the
// fingerprint hashes the modules loaded while reading the config, so the tools have to sit where
// the checkout's own build would load them. A pnpm patch of those tools is refused instead. The
// version is read from the resolved Expo config (app.json through app.config.js), as the build
// reads it. The result goes to a file, not stdout, so nothing a config plugin prints can corrupt
// it. .github/workflows/native-fingerprint.yml takes this file from master.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import {
  FINGERPRINT_CONFIG_FILES,
  easBuildNativeContents,
  lifecycleScriptsContents,
  missingRequiredSources,
  nativePatchesContents,
  patchedMeasuringTools,
  sourceSkipMask,
} from './lib/fingerprint-rules.mjs';

const [dir, app, outFile] = process.argv.slice(2);
if (!dir || !['client', 'driver'].includes(app) || !outFile) {
  console.error('usage: native-fingerprint.mjs <checkout-dir> <client|driver> <out-file>');
  process.exit(2);
}
const root = resolve(dir);
const appDir = join(root, 'apps', app);
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const rootPackage = readJson(join(root, 'package.json'));

const own = FINGERPRINT_CONFIG_FILES.filter((name) => existsSync(join(appDir, name)));
if (own.length) {
  console.log(`::error::apps/${app} has ${own.join(', ')}: it would change how the check measures the app. The check owns those settings (scripts/ci/native-fingerprint.mjs).`);
  process.exit(1);
}
const patchedTools = patchedMeasuringTools(rootPackage.pnpm?.patchedDependencies);
if (patchedTools.length) {
  console.log(`::error::pnpm patches ${patchedTools.join(', ')}, which the check uses to measure the apps.`);
  process.exit(1);
}

const tools = createRequire(join(appDir, 'package.json'));
const { createFingerprintAsync, DEFAULT_SOURCE_SKIPS, SourceSkips } = tools('@expo/fingerprint');
const { getConfig } = tools('@expo/config');

const contents = (id, text) => ({ type: 'contents', id, contents: text, reasons: ['scripts/ci/native-fingerprint.mjs'] });
const extraSources = [
  contents('easBuildNative', easBuildNativeContents(existsSync(join(appDir, 'eas.json')) ? readJson(join(appDir, 'eas.json')) : {})),
  contents('appLifecycleScripts', lifecycleScriptsContents(readJson(join(appDir, 'package.json')))),
  // EAS installs at the monorepo root, so the root's hooks run in a store build too.
  contents('rootLifecycleScripts', lifecycleScriptsContents(rootPackage)),
  contents('rootNativePatches', nativePatchesContents(rootPackage.pnpm?.patchedDependencies, (path) => readFileSync(join(root, path), 'utf8'))),
];

const fingerprint = await createFingerprintAsync(appDir, {
  sourceSkips: sourceSkipMask(SourceSkips, DEFAULT_SOURCE_SKIPS),
  ignorePaths: ['eas.json'],
  extraSources,
  silent: true,
});
const missing = missingRequiredSources(fingerprint.sources);
if (missing.length) {
  console.log(`::error::@expo/fingerprint could not read ${missing.join(', ')} for apps/${app}: the fingerprint would miss native changes.`);
  process.exit(1);
}
const version = getConfig(appDir, { skipSDKVersionRequirement: true }).exp.version;
writeFileSync(outFile, `${JSON.stringify({ app, version, hash: fingerprint.hash, sources: fingerprint.sources })}\n`);
console.log(`${app}: expo.version ${version}, fingerprint ${fingerprint.hash}`);
