import { expect, it, vi } from 'vitest';
import { AccountUnread } from '@tricigo/ui/AccountUnread';
import { renderScreen } from '@tricigo/screen-test/dom';

// «No pudimos cargar tu cuenta» in the light theme had the phone's clock white on white (TG-501).
const seen = vi.hoisted(() => ({ theme: 'light', clock: '' }));
vi.mock('nativewind', () => ({ useColorScheme: () => ({ colorScheme: seen.theme }) }));
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  StatusBar: ({ barStyle }: { barStyle: string }) => { seen.clock = barStyle; return null; },
}));

it.each([
  ['light', false, 'dark-content'],
  ['dark', false, 'light-content'],
  ['light', true, 'light-content'],
] as const)('the clock is read in the %s theme, with forceDark %s', async (theme, forceDark, clock) => {
  Object.assign(seen, { theme, clock: '' });
  await renderScreen(() => <AccountUnread onRetry={async () => {}} onSignOut={async () => true} forceDark={forceDark} />);
  expect(seen.clock).toBe(clock);
});
