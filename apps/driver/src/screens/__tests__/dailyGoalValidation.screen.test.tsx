import { expect, it } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { i18n } from '@tricigo/i18n';
import { getButton, getField, press, queryAllByText, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { EarningsGoalCard } from '@/components/earnings/EarningsGoalCard';

const key = '@tricigo/earnings_goal';
const label = (name: string) => i18n.t(`earnings.${name}`, { ns: 'driver' });
const field = () => getField(label('goal_input'));
const save = () => press(getButton(label('save_goal')));

it.each(['-50', '12,5', '12.5', '1e3', 'CUP 300', '', '0', '1000000'])(
  'keeps the previous goal and the editable draft for %j',
  async (draft) => {
    await AsyncStorage.setItem(key, '750');
    await renderScreen(EarningsGoalCard, { currentEarnings: 0 });
    await press(getButton(label('change_goal')));
    await typeInto(field(), draft);
    await save();
    expect(await AsyncStorage.getItem(key)).toBe('750');
    expect(field().value).toBe(draft);
    expect(queryAllByText(label('goal_invalid'))).toHaveLength(1);
    await press(getButton(label('cancel')));
    await press(getButton(label('change_goal')));
    expect(field().value).toBe('750');
    expect(queryAllByText(label('goal_invalid'))).toHaveLength(0);
  },
);

it.each(['es', 'en', 'pt'])('recovers from a bad first goal and accepts both limits in %s', async (language) => {
  await i18n.changeLanguage(language);
  await AsyncStorage.removeItem(key);
  await renderScreen(EarningsGoalCard, { currentEarnings: 0 });
  await press(getButton(label('set_goal')));
  await typeInto(field(), '-25');
  await save();
  expect(await AsyncStorage.getItem(key)).toBeNull();
  expect(label('goal_invalid')).toContain('999999');
  expect(queryAllByText(label('goal_invalid'))).toHaveLength(1);
  await typeInto(field(), '1');
  expect(queryAllByText(label('goal_invalid'))).toHaveLength(0);
  await save();
  expect(await AsyncStorage.getItem(key)).toBe('1');
  await press(getButton(label('change_goal')));
  await typeInto(field(), '999999');
  await save();
  expect(await AsyncStorage.getItem(key)).toBe('999999');
});

// iPhone at 194 % (2027-01-01): a text in a row does not shrink on its own, and ran out of its card.
it.each([[null, 'set_goal'], ['750', 'daily_goal']] as const)('with large text the name of the goal wraps inside its card (goal %s)', async (goal, name) => {
  if (goal) await AsyncStorage.setItem(key, goal);
  await renderScreen(EarningsGoalCard, { currentEarnings: 0 });
  await waitFor(() => expect(queryAllByText(new RegExp(label(name)))).toHaveLength(1));
  expect(getComputedStyle(queryAllByText(new RegExp(label(name)))[0]!).flexShrink).toBe('1');
});
