// Every screen test gets SCREEN_TEST_TIMEOUT_MS from its vitest project, not
// vitest's 5 s. Under load a whole screen passed 5 s, and before #1468 that left
// the next screens empty (TG-156).
import { describe, expect, it } from 'vitest';

import { nativeScreenProject, SCREEN_TEST_TIMEOUT_MS } from '../config.mjs';
import { webScreenConfig } from '../web.mjs';

describe('the time budget of a screen test', () => {
  it('is 30 s', () => {
    expect(SCREEN_TEST_TIMEOUT_MS).toBe(30_000);
  });

  it.each([
    ['the apps (native)', () => nativeScreenProject('/app/src').test],
    ['the web and the panel', () => webScreenConfig('/app/src').test],
  ])('is set by the project of %s', (_name, project) => {
    expect(project()?.testTimeout).toBe(30_000);
  });
});
