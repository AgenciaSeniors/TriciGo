// ============================================================
// A screen that asks for a native view handle gets none, instead of an error.
//
// react-native-web's findNodeHandle throws ("not supported on web"). The rider's
// address search retries the keyboard 600 and 1400 ms after it mounts
// (apps/client/src/lib/autoFocusInput.ts) through findNodeHandle; in jsdom the
// keyboard never shows, so a slow test (a busy machine) reached the retry and
// the throw escaped from a timer as an uncaught exception that failed the run
// (bookRide.screen.test.tsx, 2026-12-08). With no handle, the retry stops.
// ============================================================

import { describe, expect, it } from 'vitest';
import { createRef } from 'react';
import { TextInput, findNodeHandle } from 'react-native';
import { renderScreen } from '../dom';

describe('findNodeHandle', () => {
  it('returns no handle for a rendered input, and does not throw', async () => {
    const ref = createRef<TextInput>();
    await renderScreen(() => <TextInput ref={ref} />);
    expect(() => findNodeHandle(ref.current)).not.toThrow();
    expect(findNodeHandle(ref.current)).toBeNull();
  });
});
