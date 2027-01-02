// ============================================================
// The Android store build runs R8 (TG-1): code is shrunk and class names are changed.
//
// Two things break without any error at build time:
//   - a library whose classes are reached by reflection or JNI, with no keep rule: the app
//     compiles and then crashes on the phone;
//   - the mapping file not reaching Sentry: every Android crash of that version is unreadable.
//
// Each app's src/__tests__/androidReleaseBuild.test.ts runs this suite. What it cannot prove is
// the app on a phone, or the upload itself, which needs a build with SENTRY_AUTH_TOKEN.
// ============================================================

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

type PluginEntry = string | [string, Record<string, unknown>?];

interface GradleMod {
  (config: Record<string, unknown>): Promise<{ modResults: { contents: string } }>;
}

/** Folder of an installed package, also when its `exports` hides package.json. */
function packageDir(appDir: string, name: string): string | undefined {
  for (let dir = appDir; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    if (dirname(dir) === dir) return undefined;
  }
}

/** The Android namespace a library declares, or undefined if it has no Android code. */
function androidNamespace(dir: string): string | undefined {
  const gradle = ['build.gradle', 'build.gradle.kts'].map((f) => join(dir, 'android', f)).find(existsSync);
  if (!gradle) return undefined;
  const match = readFileSync(gradle, 'utf8').match(/namespace\s*=?\s*["']([\w.]+)["']/);
  if (!match) throw new Error(`${gradle} declares no namespace`);
  return match[1];
}

/** The package prefixes kept whole: `-keep class a.b.** { *; }` gives `a.b`. */
export function keptPackages(rules: string): string[] {
  return [...rules.matchAll(/^-keep class ([\w.]+)\.\*\* \{ \*; \}$/gm)].map((m) => m[1] as string);
}

export function androidReleaseBuildSuite(appDir: string): void {
  const appRequire = createRequire(join(appDir, 'package.json'));
  const rules = readFileSync(join(appDir, 'build-config/proguard-rules.pro'), 'utf8');
  const plugins = (JSON.parse(readFileSync(join(appDir, 'app.json'), 'utf8')) as { expo: { plugins: PluginEntry[] } })
    .expo.plugins;
  const propsOf = (name: string) => {
    const entry = plugins.find((p) => (Array.isArray(p) ? p[0] : p) === name);
    return Array.isArray(entry) ? entry[1] : undefined;
  };

  describe('Android store build with R8', () => {
    it('R8 and the resource shrinker are on, with our keep rules', () => {
      expect(propsOf('expo-build-properties')?.android).toMatchObject({
        enableMinifyInReleaseBuilds: true,
        enableShrinkResourcesInReleaseBuilds: true,
      });
      expect(plugins).toContain('./plugins/with-proguard-rules');
    });

    it('every dependency with Android code has a keep rule', () => {
      const { dependencies } = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')) as {
        dependencies: Record<string, string>;
      };
      const kept = keptPackages(rules);
      const native = Object.keys(dependencies).flatMap((name) => {
        const dir = packageDir(appDir, name);
        const namespace = dir && androidNamespace(dir);
        return namespace ? [{ name, namespace }] : [];
      });
      // Guards the reader itself: with nothing found, the next check would pass empty.
      expect(native.length).toBeGreaterThan(20);
      const missing = native.filter(
        ({ namespace }) => !kept.some((prefix) => namespace === prefix || namespace.startsWith(`${prefix}.`)),
      );
      expect(missing).toEqual([]);
    });

    it('Sentry gets the mapping file, and nothing else of the native build', () => {
      expect(propsOf('@sentry/react-native/expo')?.experimental_android).toEqual({
        enableAndroidGradlePlugin: true,
        includeProguardMapping: true,
        autoUploadProguardMapping: true,
        uploadNativeSymbols: false,
        autoUploadNativeSymbols: false,
        includeNativeSources: false,
      });
    });

    it('the Sentry Gradle plugin still finds its anchors in the template of this Expo SDK', async () => {
      const expoDir = dirname(appRequire.resolve('expo/package.json'));
      const template = (path: string) =>
        execFileSync('tar', ['-xzOf', join(expoDir, 'template.tgz'), `package/${path}`], { encoding: 'utf8' });
      const sentryDir = dirname(appRequire.resolve('@sentry/react-native/package.json'));
      const { withSentryAndroidGradlePlugin } = appRequire(
        resolve(sentryDir, 'plugin/build/withSentryAndroidGradlePlugin.js'),
      ) as {
        withSentryAndroidGradlePlugin: (
          config: Record<string, unknown>,
          options: unknown,
        ) => { mods: { android: { projectBuildGradle: GradleMod; appBuildGradle: GradleMod } } };
      };
      const config = withSentryAndroidGradlePlugin(
        { name: 'app', slug: 'app' },
        propsOf('@sentry/react-native/expo')?.experimental_android,
      );
      const run = async (mod: GradleMod, path: string) =>
        (await mod({ modRequest: {}, modResults: { language: 'groovy', contents: template(path) } })).modResults.contents;

      expect(await run(config.mods.android.projectBuildGradle, 'android/build.gradle')).toContain(
        'classpath("io.sentry:sentry-android-gradle-plugin:',
      );
      const app = await run(config.mods.android.appBuildGradle, 'android/app/build.gradle');
      expect(app).toMatch(/^apply plugin: "io\.sentry\.android\.gradle"$/m);
      // Off in the APKs of CI and of the preview profile, which have no Sentry token.
      expect(app).toContain('autoUploadProguardMapping = shouldSentryAutoUpload()');
      expect(app).toContain('includeProguardMapping = true');
      expect(app).toContain('uploadNativeSymbols = false');
    });
  });
}
