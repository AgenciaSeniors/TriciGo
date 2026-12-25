import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '../../../../..');

describe('useSocialSignIn (TG-7)', () => {
  it('is the same file in the two apps', () => {
    const read = (app: string) => readFileSync(join(root, 'apps', app, 'src/lib/useSocialSignIn.ts'), 'utf8');
    expect(read('driver')).toBe(read('client'));
  });

  // Why a dismissal is not the end of the login: on Android the library calls the browser closed when
  // the app is active again, whether or not a link is on its way. If an update changes this, read again
  // the header of useSocialSignIn.ts.
  it('expo-web-browser still detects the close on Android by the app coming back', () => {
    const require = createRequire(import.meta.url);
    const source = readFileSync(join(dirname(require.resolve('expo-web-browser/package.json')), 'src/WebBrowser.ts'), 'utf8');
    expect(source).toContain("return Platform.OS !== 'android';");
    expect(source).toMatch(/state === 'active' && _onWebBrowserCloseAndroid/);
    expect(source).toMatch(/await appStateChangedToActive;\s+result = \{ type: WebBrowserResultType\.DISMISS \}/);
  });
});
