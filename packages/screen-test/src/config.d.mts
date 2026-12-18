// Types for ./config.mjs (plain JavaScript: see the note at the top of that file).
import type { Plugin, TestProjectInlineConfiguration } from 'vitest/config';

/** Time budget of one screen test, in ms (vitest's default is 5000). */
export declare const SCREEN_TEST_TIMEOUT_MS: number;

/** Turns `require('…png')` in a screen into `{ uri }`. */
export declare function assetRequirePlugin(): Plugin;

/** The `screens` vitest project of a React Native app; `appSrc` is the app's src folder. */
export declare function nativeScreenProject(appSrc: string): TestProjectInlineConfiguration;
