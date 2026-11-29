// Screen tests — runs before every screen test of the Next.js apps (apps/web,
// apps/admin): see webScreenConfig in ./web.mjs.
import { afterEach, beforeEach, vi } from 'vitest';
import { i18n, initI18n } from '@tricigo/i18n';
import { cleanupScreens } from './dom';

// The web's demo build is off in production, as in the apps (src/config/demo.ts).
process.env.NEXT_PUBLIC_DEMO_MODE = 'false';

if (!i18n.isInitialized) initI18n('es');

beforeEach(async () => {
  await i18n.changeLanguage('es');
});

afterEach(async () => {
  await cleanupScreens();
  vi.clearAllMocks();
  vi.useRealTimers();
});
