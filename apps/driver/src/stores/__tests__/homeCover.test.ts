import { beforeEach, describe, expect, it, vi } from 'vitest';

const alert = vi.hoisted(() => vi.fn());
vi.mock('react-native', () => ({ Alert: { alert } }));

import { alertOverHome, useHomeCoverStore } from '../homeCover.store';

const covered = () => Object.keys(useHomeCoverStore.getState().covers).length > 0;
type Shown = [string, string, { text?: string; onPress?: () => void }[], { cancelable?: boolean; onDismiss?: () => void }];
const shown = () => alert.mock.calls.at(-1) as Shown;

describe('alertOverHome (TG-110)', () => {
  beforeEach(() => { alert.mockReset(); useHomeCoverStore.setState({ covers: {} }); });

  it('covers the home until any of its buttons is pressed, and does what the button did', () => {
    const allow = vi.fn();
    alertOverHome('Title', 'Body', [{ text: 'Later' }, { text: 'Allow', onPress: allow }]);
    expect(covered()).toBe(true);
    expect(shown().slice(0, 2)).toEqual(['Title', 'Body']);
    expect(shown()[2].map((b) => b.text)).toEqual(['Later', 'Allow']);
    shown()[2][0]!.onPress!();
    expect(covered()).toBe(false);

    alertOverHome('Title', 'Body', [{ text: 'Later' }, { text: 'Allow', onPress: allow }]);
    shown()[2][1]!.onPress!();
    expect(covered()).toBe(false);
    expect(allow).toHaveBeenCalledTimes(1);
  });

  it('a dismissed alert uncovers it too', () => {
    const onDismiss = vi.fn();
    alertOverHome('Title', 'Body', [{ text: 'Ok' }], { cancelable: true, onDismiss });
    expect(shown()[3].cancelable).toBe(true);
    shown()[3].onDismiss!();
    expect(covered()).toBe(false);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('two alerts: the home stays covered until both are answered; one that fails covers nothing', () => {
    alertOverHome('One', '', [{ text: 'Ok' }]);
    const one = shown();
    alertOverHome('Two', '', [{ text: 'Ok' }]);
    one[2][0]!.onPress!();
    expect(covered()).toBe(true);
    shown()[2][0]!.onPress!();
    expect(covered()).toBe(false);
    alert.mockImplementationOnce(() => { throw new Error('no activity'); });
    expect(() => alertOverHome('Three', '', [])).toThrow('no activity');
    expect(covered()).toBe(false);
  });
});
