// What a change of the Expo native fingerprint means for one app. Both apps use
// runtimeVersion { policy: "appVersion" }: an OTA reaches every binary with the same expo.version,
// so native code that changes without a version bump would reach installed apps that lack it.

// Sources that never change the binary, added to @expo/fingerprint's defaults: the version fields
// of the Expo config (a version bump alone is not a native change), the package.json scripts and
// the .gitignore files.
export const SKIPPED_SOURCES = ['ExpoConfigVersions', 'PackageJsonScriptsAll', 'GitIgnore'];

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

// base, head: { app, version, hash }. Returns { ok, level, message }.
export function judgeFingerprint(base, head) {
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
  if (order === 0) {
    return {
      ok: false,
      level: 'error',
      message: `${app}: the native fingerprint changed and expo.version is still ${head.version}. Bump expo.version in apps/${app}/app.json (an OTA would reach installed ${head.version} binaries that lack this native code), or undo the native change.`,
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
