#!/usr/bin/env node
// Writes the Expo native fingerprint of one app of a checkout to a JSON file:
//   node scripts/ci/native-fingerprint.mjs <checkout-dir> <client|driver> <out-file> [<tools-dir>]
//   -> {"app","version","hash","sources":[...]}
// @expo/fingerprint and @expo/config are loaded from <tools-dir> (default: the checkout). The
// workflow passes the merge base for both sides, so a PR cannot change the measuring tool. The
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
  sourceSkipMask,
} from './lib/fingerprint-rules.mjs';

const [dir, app, outFile, toolsDir] = process.argv.slice(2);
if (!dir || !['client', 'driver'].includes(app) || !outFile) {
  console.error('usage: native-fingerprint.mjs <checkout-dir> <client|driver> <out-file> [<tools-dir>]');
  process.exit(2);
}
const root = resolve(dir);
const appDir = join(root, 'apps', app);

const own = FINGERPRINT_CONFIG_FILES.filter((name) => existsSync(join(appDir, name)));
if (own.length) {
  console.log(`::error::apps/${app} has ${own.join(', ')}: it would change how the check measures the app. The check owns those settings (scripts/ci/native-fingerprint.mjs).`);
  process.exit(1);
}

const tools = createRequire(join(resolve(toolsDir ?? dir), 'apps', app, 'package.json'));
const { createFingerprintAsync, DEFAULT_SOURCE_SKIPS, SourceSkips } = tools('@expo/fingerprint');
const { getConfig } = tools('@expo/config');

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const contents = (id, text) => ({ type: 'contents', id, contents: text, reasons: ['scripts/ci/native-fingerprint.mjs'] });
const rootPackage = readJson(join(root, 'package.json'));
const extraSources = [
  contents('easBuildNative', easBuildNativeContents(existsSync(join(appDir, 'eas.json')) ? readJson(join(appDir, 'eas.json')) : {})),
  contents('appLifecycleScripts', lifecycleScriptsContents(readJson(join(appDir, 'package.json')))),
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
