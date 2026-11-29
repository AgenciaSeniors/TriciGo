// Types for ./config.mjs (plain JavaScript: see the note at the top of that file).
import type { Plugin, TestProjectInlineConfiguration } from 'vitest/config';

/** Turns `require('…png')` in a screen into `{ uri }`. */
export declare function assetRequirePlugin(): Plugin;

/** The `screens` vitest project of a React Native app; `appSrc` is the app's src folder. */
export declare function nativeScreenProject(appSrc: string): TestProjectInlineConfiguration;
