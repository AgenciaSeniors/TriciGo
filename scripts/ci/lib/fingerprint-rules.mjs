// What a change of the Expo native fingerprint means for one app. Both apps use
// runtimeVersion { policy: "appVersion" }: an OTA reaches every binary with the same expo.version,
// so native code that changes without a version bump would reach installed apps that lack it.

// Sources added to @expo/fingerprint's default skips, none of which changes the native code:
// - the version fields of the Expo config (a version bump alone is not a native change);
// - the package.json scripts (the ones a store build runs are hashed by lifecycleScriptsContents);
// - the .gitignore files;
// - the `extra` section of the Expo config, which every update carries in its own manifest.
export const SKIPPED_SOURCES = ['ExpoConfigVersions', 'PackageJsonScriptsAll', 'GitIgnore', 'ExpoConfigExtraSection'];

// SourceSkips: the enum @expo/fingerprint exports. Throws when the installed version lacks one of
// SKIPPED_SOURCES, so a renamed flag cannot silently stop being skipped.
export function sourceSkipMask(SourceSkips, defaultSkips) {
  let mask = defaultSkips;
  for (const name of SKIPPED_SOURCES) {
    if (typeof SourceSkips[name] !== 'number') {
      throw new Error(`@expo/fingerprint has no SourceSkips.${name}`);
    }
    mask |= SourceSkips[name];
  }
  return mask;
}

// Files that would let a checkout change how it is measured. The check refuses to run with them.
export const FINGERPRINT_CONFIG_FILES = ['fingerprint.config.js', 'fingerprint.config.cjs', '.fingerprintignore'];

// Contents sources that every fingerprint of these apps must have, with a hash. @expo/fingerprint
// swallows its own errors (a failed autolinking resolution becomes an empty list), so without this
// a failure on both sides would compare equal.
export const REQUIRED_CONTENTS = [
  'expoConfig',
  'expoAutolinkingConfig:android',
  'expoAutolinkingConfig:ios',
  'rncoreAutolinkingConfig:android',
  'rncoreAutolinkingConfig:ios',
];

export function missingRequiredSources(sources = []) {
  const present = new Set(sources.filter((s) => s.type === 'contents' && s.hash).map((s) => s.id));
  return REQUIRED_CONTENTS.filter((id) => !present.has(id));
}

function sortJson(value) {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortJson(value[key])]));
  }
  return value;
}

function dropKey(value, key) {
  if (Array.isArray(value)) return value.map((v) => dropKey(v, key));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([k]) => k !== key).map(([k, v]) => [k, dropKey(v, key)]));
  }
  return value;
}

// eas.json is hashed whole by @expo/fingerprint; the workflow ignores it and hashes this instead:
// the build profiles without `resourceClass` (the size of the build machine) and without the
// EXPO_PUBLIC_* values (inlined into the JS, which an OTA replaces). `submit` and `cli` are dropped.
export function easBuildNativeContents(eas) {
  const build = dropKey(eas?.build ?? {}, 'resourceClass');
  for (const profile of Object.values(build)) {
    if (profile?.env) {
      profile.env = Object.fromEntries(Object.entries(profile.env).filter(([k]) => !k.startsWith('EXPO_PUBLIC_')));
    }
  }
  return JSON.stringify(sortJson(build));
}

// The package.json scripts a store build runs: npm lifecycle hooks and the EAS Build hooks.
const LIFECYCLE_SCRIPT = /^(preinstall|install|postinstall|prepare|eas-build-.+)$/;

export function lifecycleScriptsContents(pkg) {
  const scripts = Object.entries(pkg?.scripts ?? {}).filter(([k]) => LIFECYCLE_SCRIPT.test(k));
  return JSON.stringify(Object.fromEntries(scripts.sort(([a], [b]) => (a < b ? -1 : 1))));
}

// A path a store build compiles or packages: native folders, sources and build files.
const NATIVE_PATH = /(^|\/)(android|ios)\/|\.(java|kt|kts|gradle|m|mm|h|hpp|c|cc|cpp|swift|podspec|plist|pbxproj|xcprivacy)$|(^|\/)CMakeLists\.txt$|(^|\/)AndroidManifest\.xml$/;

// True when a pnpm patch touches a native path.
export function isNativePatch(text) {
  for (const match of String(text).matchAll(/^diff --git a\/(\S+) b\/(\S+)/gm)) {
    if (NATIVE_PATH.test(match[1]) || NATIVE_PATH.test(match[2])) return true;
  }
  return false;
}

// @expo/fingerprint only looks for patches in the app folder; this repo keeps them in the root
// `patches/`, listed under pnpm.patchedDependencies. readFile(relativePath) returns the text.
export function nativePatchesContents(patchedDependencies, readFile) {
  const list = [];
  for (const [dependency, path] of Object.entries(patchedDependencies ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const patch = readFile(path);
    if (isNativePatch(patch)) list.push({ dependency, patch });
  }
  return JSON.stringify(list);
}

const VERSION = /^\d+(\.\d+){0,2}$/;

export function compareVersions(a, b) {
  for (const v of [a, b]) {
    if (typeof v !== 'string' || !VERSION.test(v)) throw new Error(`"${v}" is not a version (x.y.z)`);
  }
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

// The reason a PR gives for a fingerprint change that is not native (a build helper that moved,
// for instance), on its own line of the description: `Not native because: <reason>`. Reviewers
// judge it, like `No tests because:`. At least 10 characters.
export function notNativeReason(body) {
  const match = /^Not native because:[ \t]*(.+?)[ \t]*$/m.exec(String(body ?? '').replace(/\r/g, ''));
  return match && match[1].length >= 10 ? match[1] : null;
}

// base, head: { app, version, hash }; notNative: the PR's reason, if any. Returns { ok, level, message }.
export function judgeFingerprint(base, head, { notNative = null } = {}) {
  const app = head.app;
  if (base.hash === head.hash) return { ok: true, level: 'notice', message: `${app}: no native change.` };
  let order;
  try {
    order = compareVersions(head.version, base.version);
  } catch (error) {
    return { ok: false, level: 'error', message: `${app}: the native fingerprint changed and expo.version cannot be compared: ${error.message}.` };
  }
  if (order > 0) {
    return {
      ok: true,
      level: 'warning',
      message: `${app}: native change with expo.version ${base.version} -> ${head.version}. Needs a store build before any OTA for ${head.version}.`,
    };
  }
  if (order === 0 && notNative) {
    return {
      ok: true,
      level: 'warning',
      message: `${app}: the native fingerprint changed and expo.version is still ${head.version}, accepted by the PR description: "Not native because: ${notNative}". Reviewers judge that reason.`,
    };
  }
  if (order === 0) {
    return {
      ok: false,
      level: 'error',
      message: `${app}: the native fingerprint changed and expo.version is still ${head.version}. Bump expo.version in apps/${app}/app.json (an OTA would reach installed ${head.version} binaries that lack this native code), or undo the native change. If nothing native changed, say why on its own line of the PR description: "Not native because: <reason>".`,
    };
  }
  return { ok: false, level: 'error', message: `${app}: the native fingerprint changed and expo.version went down (${base.version} -> ${head.version}).` };
}

const sourceKey = (s) => `${s.type}:${s.filePath ?? s.id ?? s.contentsId ?? '?'}`;

// Keys of the fingerprint sources that were added, removed or changed, sorted.
export function changedSources(baseSources = [], headSources = []) {
  const base = new Map(baseSources.map((s) => [sourceKey(s), s.hash]));
  const head = new Map(headSources.map((s) => [sourceKey(s), s.hash]));
  const keys = new Set([...base.keys(), ...head.keys()]);
  return [...keys].filter((key) => base.get(key) !== head.get(key)).sort();
}
