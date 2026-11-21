#!/usr/bin/env node
// Prints the Expo native fingerprint of one app of a checkout, as JSON:
//   node scripts/ci/native-fingerprint.mjs <checkout-dir> <client|driver>
//   -> {"app","version","hash","sources":[...]}
// @expo/fingerprint and @expo/config are resolved from that checkout's own node_modules, so the
// base and the head of a PR are each measured with their own dependencies. The version is read
// from the resolved Expo config (app.json through app.config.js), as the build reads it.
// .github/workflows/native-fingerprint.yml takes this file from master.
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [dir, app] = process.argv.slice(2);
if (!dir || !['client', 'driver'].includes(app)) {
  console.error('usage: native-fingerprint.mjs <checkout-dir> <client|driver>');
  process.exit(2);
}
const appDir = resolve(dir, 'apps', app);
const require = createRequire(join(appDir, 'package.json'));
// The rules live next to this script, so they come from the same place (master in CI).
const { sourceSkipMask } = await import(pathToFileURL(join(import.meta.dirname, 'lib', 'fingerprint-rules.mjs')).href);
const { createFingerprintAsync, DEFAULT_SOURCE_SKIPS, SourceSkips } = require('@expo/fingerprint');
const { getConfig } = require('@expo/config');

const fingerprint = await createFingerprintAsync(appDir, {
  sourceSkips: sourceSkipMask(SourceSkips, DEFAULT_SOURCE_SKIPS),
});
const version = getConfig(appDir, { skipSDKVersionRequirement: true }).exp.version;
process.stdout.write(`${JSON.stringify({ app, version, hash: fingerprint.hash, sources: fingerprint.sources })}\n`);
