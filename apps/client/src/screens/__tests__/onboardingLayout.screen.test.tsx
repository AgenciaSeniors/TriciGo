import { afterEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { contentEndPadding, onlyVerticalScrollView } from '@tricigo/screen-test/layout';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { OnboardingOverlay } from '@/components/OnboardingOverlay';
import { themeStore } from '@/stores/theme.store';

function label(key: string) {
  return tr('onboarding.' + key, { ns: 'rider' });
}

describe('the first-run tour on a short screen', () => {
  afterEach(() => {
    themeStore.getState().setMode('system');
  });

  it.each(['light', 'dark'] as const)('keeps Skip and Next in one inset scroll area in %s mode', async (mode) => {
    themeStore.getState().setMode(mode);
    setSafeAreaInsets({ top: 47, bottom: 34 });
    const complete = vi.fn();
    await renderScreen(() => <OnboardingOverlay onComplete={complete} />);
    const skip = await waitFor(() => getButton(label('skip')));
    const scroll = onlyVerticalScrollView();
    expect(scroll.contains(skip)).toBe(true);
    expect(scroll.contains(getButton(label('next')))).toBe(true);
    const content = getComputedStyle(scroll.firstElementChild!);
    expect(parseFloat(content.paddingTop)).toBeGreaterThanOrEqual(47);
    expect(contentEndPadding(scroll)).toBeGreaterThanOrEqual(34);
    expect(content.flexGrow).toBe('1');
    expect(getComputedStyle(skip).position).not.toBe('absolute');
    await press(skip);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('keeps Start reachable and completes only on the final tap', async () => {
    const complete = vi.fn();
    await renderScreen(() => <OnboardingOverlay onComplete={complete} />);
    for (let slide = 2; slide <= 4; slide++) {
      const next = await waitFor(() => getButton(label('next')));
      onlyVerticalScrollView().scrollTop = 120;
      await press(next);
      await waitFor(() => getByText(label('slide' + slide + '_title')));
      expect(onlyVerticalScrollView().scrollTop).toBe(0);
      // A tap while the step is changing is ignored (onboardingSteps).
      await new Promise((done) => setTimeout(done, 500));
    }
    const start = getButton(label('start'));
    expect(onlyVerticalScrollView().contains(start)).toBe(true);
    expect(complete).not.toHaveBeenCalled();
    await press(start);
    expect(complete).toHaveBeenCalledTimes(1);
  });
});
