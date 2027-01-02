// Types for ./web.mjs (plain JavaScript: see the note at the top of ./config.mjs).
import type { ViteUserConfig } from 'vitest/config';

/** The vitest config of a Next.js app (web, panel); `appSrc` is the app's src folder. */
export declare function webScreenConfig(appSrc: string): ViteUserConfig;
