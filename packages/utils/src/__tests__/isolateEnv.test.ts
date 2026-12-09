// tools/vitest/isolate-env.ts, the setup file of the unit tests: every test file
// starts from the empty environment CI has, whatever the developer's shell holds.
import { describe, expect, it } from 'vitest';
import { clearAppEnv, isAppEnvKey } from '../../../../tools/vitest/isolate-env';

describe('clearAppEnv', () => {
  it('removes the app configuration and keeps everything else', () => {
    const env: Record<string, string | undefined> = {
      EXPO_PUBLIC_SUPABASE_URL: 'https://x.supabase.co',
      EXPO_PUBLIC_DEMO_MODE: 'true',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_x',
      NEXT_PUBLIC_MAPBOX_TOKEN: 'pk.x',
      SUPABASE_URL: 'https://x.supabase.co',
      SUPABASE_ANON_KEY: 'k',
      SUPABASE_SERVICE_ROLE_KEY: 'k',
      PATH: '/usr/bin',
      NODE_ENV: 'test',
      CI: 'true',
      SUPABASE_ACCESS_TOKEN: 'cli-token',
      MY_EXPO_PUBLIC_THING: 'not a prefix',
    };
    clearAppEnv(env);
    expect(env).toEqual({
      PATH: '/usr/bin',
      NODE_ENV: 'test',
      CI: 'true',
      SUPABASE_ACCESS_TOKEN: 'cli-token',
      MY_EXPO_PUBLIC_THING: 'not a prefix',
    });
  });

  it('runs before this file: no app variable from the shell reaches the tests', () => {
    expect(Object.keys(process.env).filter(isAppEnvKey)).toEqual([]);
  });
});
