// TG-155 review (TG155-B-01): skeleton bars stay visible on the panel background and on an
// elevated card, in both themes, and also at the low point of the pulse (opacity 0.5).
import { describe, expect, it } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { AdminTableSkeleton } from '@/components/ui/AdminTableSkeleton';
import { SettingsSkeleton } from '@/components/panel/SettingsHeader';
import { backgroundsOf, blend, colorOf, contrast, over, themedClass, type Theme } from '@/lib/__tests__/themeColors';

const FULL = 1.5;
const PULSE_LOW = 1.25;

/** The bars: leaf blocks that carry a background. */
const bars = () => [...document.querySelectorAll('div')].filter((el) => el.children.length === 0 && /\bbg-/.test(el.className));

function check(theme: Theme, where: string) {
  const found = bars();
  expect(found.length, where).toBeGreaterThan(0);
  for (const bar of found) {
    const own = themedClass(bar.className, 'bg-', theme)!;
    const under = blend(theme, backgroundsOf(bar.parentElement!, theme));
    const { rgb, alpha } = colorOf(theme, own);
    const full = over(rgb, alpha, under);
    expect(contrast(full, under), `${where} ${theme} ${own}`).toBeGreaterThanOrEqual(FULL);
    expect(contrast(over(full, 0.5, under), under), `${where} ${theme} ${own} at the pulse's low`).toBeGreaterThanOrEqual(PULSE_LOW);
  }
}

describe.each(['light', 'dark'] as const)('skeleton bars, %s theme', (theme) => {
  it('the table skeleton on the panel background (as /reports draws it)', async () => {
    await renderScreen(() => <div className="bg-surface-sunken"><AdminTableSkeleton rows={4} columns={3} /></div>);
    expect(bars().length).toBe(3 + 12);
    check(theme, 'page');
  });

  it('the table skeleton inside a card', async () => {
    await renderScreen(() => <div className="admin-card"><AdminTableSkeleton rows={4} columns={3} /></div>);
    check(theme, 'card');
  });

  it('the settings skeleton', async () => {
    await renderScreen(() => <SettingsSkeleton rows={3} />);
    check(theme, 'settings');
  });
});
