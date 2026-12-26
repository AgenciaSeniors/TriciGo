// node scripts/store-screenshots/build.mjs <client|driver> <output folder>
// The app as a web page, against a server that does not exist: shoot.mjs answers for it.
// --dev, because a production build writes "web" over every Platform.OS before metro.config.js is asked.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const [app, out] = process.argv.slice(2);
if (!['client', 'driver'].includes(app) || !out) { console.error('usage: build.mjs <client|driver> <output folder>'); process.exit(2); }
const cwd = path.join(here, '..', '..', 'apps', app);
const { status } = spawnSync(process.execPath, [path.join(here, '..', '..', 'node_modules', 'expo', 'bin', 'cli'), 'export', '--platform', 'web', '--dev', '--output-dir', path.resolve(out)], {
  cwd,
  stdio: 'inherit',
  env: {
    ...process.env,
    CAPTURE_APP: app,
    EXPO_OVERRIDE_METRO_CONFIG: path.join(here, 'metro.config.js'),
    EXPO_PUBLIC_SUPABASE_URL: 'http://localhost:8490',
    EXPO_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_store_pictures',
    EXPO_PUBLIC_SENTRY_DSN: '',
    EXPO_PUBLIC_POSTHOG_API_KEY: '',
    EXPO_PUBLIC_DEMO_MODE: 'false',
    EXPO_NO_TELEMETRY: '1',
    CI: '1',
  },
});
process.exit(status ?? 1);
