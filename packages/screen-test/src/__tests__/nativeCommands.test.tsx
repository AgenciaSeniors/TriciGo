// ============================================================
// Commands sent to a native view by its tag. react-native-web has neither half:
// its findNodeHandle throws and its UIManager has no dispatchViewManagerCommand.
// The rider's address search uses both from a timer to ask for the keyboard
// again, so an error there failed no test: vitest reported it as unhandled and
// the run went red, only on a loaded machine (TG-94 cross-review, TG94-V2-02).
// ============================================================

import { createRef } from 'react';
import { describe, expect, it } from 'vitest';
import { findNodeHandle, TextInput, UIManager, View } from 'react-native';
import { renderScreen } from '../dom';

describe('native commands', () => {
  it('gives each mounted view its own tag, the same one every time', async () => {
    const first = createRef<TextInput>();
    const second = createRef<TextInput>();
    await renderScreen(() => (
      <View>
        <TextInput ref={first} />
        <TextInput ref={second} />
      </View>
    ));

    const tag = findNodeHandle(first.current);
    expect(tag).toEqual(expect.any(Number));
    expect(findNodeHandle(first.current)).toBe(tag);
    expect(findNodeHandle(second.current)).not.toBe(tag);
    expect(findNodeHandle(tag)).toBe(tag);
  });

  it('has no tag for a view that is not mounted', () => {
    expect(findNodeHandle(null)).toBeNull();
  });

  it('records a command sent to a tag', () => {
    UIManager.dispatchViewManagerCommand(2, 'focus', []);
    expect(UIManager.dispatchViewManagerCommand).toHaveBeenCalledWith(2, 'focus', []);
  });

  it('the next test starts with no commands, and one without a tag throws as on a phone', () => {
    expect(UIManager.dispatchViewManagerCommand).not.toHaveBeenCalled();
    expect(() => UIManager.dispatchViewManagerCommand(null, 'focus', [])).toThrow('found null reactTag');
  });
});
