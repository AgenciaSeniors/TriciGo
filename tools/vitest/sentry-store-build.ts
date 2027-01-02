// ============================================================
// Store builds upload their JS source maps to Sentry (TG-55).
//
// The OTA path uploads its maps from eas-update.yml. A store build (EAS Build) bundles the JS
// inside Gradle and Xcode, so only the Sentry Expo config plugin can upload that bundle's map:
// it applies sentry.gradle to android/app/build.gradle, wraps the Xcode "Bundle React Native
// code and images" phase with sentry-xcode.sh, and writes sentry.properties. Without it the
// errors of a version installed from the stores arrive minified until its first OTA.
//
// Each app's src/__tests__/sentryStoreBuild.test.ts runs this suite. What it cannot prove is
// the upload itself, which needs a real build with SENTRY_AUTH_TOKEN set in EAS.
// ============================================================

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** The Sentry organization and project the mobile DSN reports to; eas-update.yml uploads there. */
const SENTRY_ORG = 'agencia-senores';
const SENTRY_PROJECT = 'tricigo-mobile';
const SENTRY_URL = 'https://sentry.io/';
const PLUGIN = '@sentry/react-native/expo';

type PluginEntry = string | [string, Record<string, unknown>?];

interface EasProfile {
  extends?: string;
  environment?: string;
  env?: Record<string, string>;
}

/** A build profile of eas.json with `extends` applied, env merged as EAS merges it. */
function resolveProfile(build: Record<string, EasProfile>, name: string, seen = new Set<string>()): EasProfile {
  const profile = build[name];
  if (!profile || seen.has(name)) return {};
  seen.add(name);
  const base = profile.extends ? resolveProfile(build, profile.extends, seen) : {};
  return { ...base, ...profile, env: { ...(base.env ?? {}), ...(profile.env ?? {}) } };
}

/** A file of the native project template that `expo prebuild` starts from (expo/template.tgz). */
function templateFile(appDir: string, path: string): string {
  const expoDir = resolve(createRequire(join(appDir, 'package.json')).resolve('expo/package.json'), '..');
  return execFileSync('tar', ['-xzOf', join(expoDir, 'template.tgz'), `package/${path}`], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
}

export function sentryStoreBuildSuite(appDir: string): void {
  const appRequire = createRequire(join(appDir, 'package.json'));
  const repoRoot = resolve(appDir, '../..');

  describe('Sentry source maps from store builds (TG-55)', () => {
    it('the resolved Expo config carries the Sentry plugin, pointed at the mobile project', () => {
      const { getConfig } = appRequire('@expo/config') as {
        getConfig: (dir: string, options: { skipSDKVersionRequirement: boolean }) => { exp: { plugins?: PluginEntry[] } };
      };
      const plugins = getConfig(appDir, { skipSDKVersionRequirement: true }).exp.plugins ?? [];
      const entries = plugins.filter((p) => (Array.isArray(p) ? p[0] : p) === PLUGIN);
      expect(entries).toHaveLength(1);
      const entry = entries[0];
      const props = Array.isArray(entry) ? entry[1] : undefined;
      // The token never goes in app.json: it would end up inside the app package. EAS passes it
      // to the build as the SENTRY_AUTH_TOKEN environment variable.
      expect(props).toMatchObject({ organization: SENTRY_ORG, project: SENTRY_PROJECT, url: SENTRY_URL });
      expect(props).not.toHaveProperty('authToken');
      expect(() => appRequire.resolve(PLUGIN)).not.toThrow();
    });

    it('the plugin still finds its anchors in the native template of this Expo SDK', () => {
      const sentryDir = resolve(appRequire.resolve('@sentry/react-native/package.json'), '..');
      const { modifyAppBuildGradle } = appRequire(join(sentryDir, 'plugin/build/withSentryAndroid.js')) as {
        modifyAppBuildGradle: (gradle: string) => string;
      };
      const { modifyExistingXcodeBuildScript } = appRequire(join(sentryDir, 'plugin/build/withSentryIOS.js')) as {
        modifyExistingXcodeBuildScript: (script: { shellScript: string }) => void;
      };

      const gradle = modifyAppBuildGradle(templateFile(appDir, 'android/app/build.gradle'));
      expect(gradle).toMatch(/^apply from: new File\(.*"sentry\.gradle"\)\n\nandroid \{/m);

      // Parse the Xcode project as the plugin does (the `xcode` package of @expo/config-plugins).
      const configPluginsDir = resolve(appRequire.resolve('@expo/config-plugins/package.json'), '..');
      const xcode = createRequire(join(configPluginsDir, 'package.json'))('xcode') as {
        project: (path: string) => {
          parseSync: () => {
            pbxItemByComment: (comment: string, section: string) => { shellScript: string } | null;
          };
        };
      };
      const dir = mkdtempSync(join(tmpdir(), 'tg55-pbxproj-'));
      try {
        const pbxproj = join(dir, 'project.pbxproj');
        writeFileSync(pbxproj, templateFile(appDir, 'ios/HelloWorld.xcodeproj/project.pbxproj'));
        const phase = xcode
          .project(pbxproj)
          .parseSync()
          .pbxItemByComment('Bundle React Native code and images', 'PBXShellScriptBuildPhase');
        expect(phase).not.toBeNull();
        if (!phase) return;
        modifyExistingXcodeBuildScript(phase);
        const script = JSON.parse(phase.shellScript) as string;
        expect(script).toContain("/scripts/sentry-xcode.sh'");
        expect(script).toMatch(/sentry-xcode\.sh'"` `"\$NODE_BINARY" --print .*\/scripts\/react-native-xcode\.sh'"`/);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it('a production build uploads and fails when the upload fails; a preview build skips it', () => {
      const eas = JSON.parse(readFileSync(join(appDir, 'eas.json'), 'utf8')) as { build: Record<string, EasProfile> };
      const production = resolveProfile(eas.build, 'production');
      // SENTRY_AUTH_TOKEN comes from the EAS environment of this profile, never from eas.json.
      expect(production.environment).toBe('production');
      expect(production.env).not.toHaveProperty('SENTRY_AUTH_TOKEN');
      expect(production.env).not.toHaveProperty('SENTRY_DISABLE_AUTO_UPLOAD');
      expect(production.env).not.toHaveProperty('SENTRY_ALLOW_FAILURE');
      // Internal APKs run without the token; sentry-cli would fail the Gradle build.
      expect(resolveProfile(eas.build, 'preview').env?.SENTRY_DISABLE_AUTO_UPLOAD).toBe('true');
    });

    it('the OTA upload sends its maps to the same organization and project', () => {
      const workflow = readFileSync(join(repoRoot, '.github/workflows/eas-update.yml'), 'utf8');
      expect(workflow).toContain(`SENTRY_ORG: ${SENTRY_ORG}\n`);
      expect(workflow).toContain(`SENTRY_PROJECT: ${SENTRY_PROJECT}\n`);
      expect(workflow).toContain(`SENTRY_URL: ${SENTRY_URL}\n`);
    });
  });
}
