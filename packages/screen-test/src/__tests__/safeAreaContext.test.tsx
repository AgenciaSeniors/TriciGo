import { beforeEach, describe, expect, it } from 'vitest';
import { SafeAreaView } from '../stubs/safe-area-context';
import { renderScreen } from '../dom';
import { setSafeAreaInsets } from '../safeAreaInsets';
import { screenSafeAreaPadding } from '../layout';

beforeEach(() => setSafeAreaInsets({ top: 20, right: 30, bottom: 48, left: 10 }));

describe('SafeAreaView combines style padding and edge modes', () => {
  it.each([
    ['off', 16], ['additive', 64], ['maximum', 48],
  ] as const)('%s with paddingBottom 16', async (bottom, expected) => {
    await renderScreen(() => <SafeAreaView edges={{ bottom }} style={{ paddingBottom: 16 }} />);
    expect(screenSafeAreaPadding().bottom).toBe(expected);
  });

  it('flattens nested style arrays and combines every edge independently', async () => {
    await renderScreen(() => <SafeAreaView
      edges={{ top: 'off', right: 'additive', bottom: 'maximum', left: 'maximum' }}
      style={[{ padding: 4, paddingVertical: 12, paddingHorizontal: 8 }, false, [{ paddingBottom: 64, paddingRight: 16 }]]}
    />);
    expect(screenSafeAreaPadding()).toEqual({ top: 12, right: 46, bottom: 64, left: 10 });
  });

  it('an edge omitted from the array preserves the existing padding', async () => {
    await renderScreen(() => <SafeAreaView edges={['top']} style={{ padding: 16 }} />);
    expect(screenSafeAreaPadding()).toEqual({ top: 36, right: 16, bottom: 16, left: 16 });
  });

  it('defaults to additive on every edge', async () => {
    await renderScreen(() => <SafeAreaView style={[{ padding: 4 }, { paddingVertical: 8 }]} />);
    expect(screenSafeAreaPadding()).toEqual({ top: 28, right: 34, bottom: 56, left: 14 });
  });
});
