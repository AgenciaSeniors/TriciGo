import { expect, it, vi } from 'vitest';
import type { PressableProps } from 'react-native';
import { i18n } from '@tricigo/i18n';
import { getButton, press, renderScreen } from '@tricigo/screen-test/dom';
import { ProfileRow } from '@/components/profile/ProfileRow';

// Inspect the native contract, since the DOM shim does not speak values or hints.
const native = vi.hoisted(() => ({ current: {} as PressableProps }));
vi.mock('react-native', async original => {
  const rn = await original<typeof import('react-native')>();
  return {
    ...rn,
    Pressable: (props: PressableProps) => {
      native.current = props;
      return <rn.Pressable {...props} />;
    },
  };
});

it.each([
  ['es', 'spanish'],
  ['en', 'english'],
  ['pt', 'portuguese'],
])('keeps the current language separate from the settings button name in %s', async (locale, key) => {
  await i18n.changeLanguage(locale);
  const t = i18n.getFixedT(locale, 'common');
  const label = t('profile.preferred_language');
  const subtitle = t('profile.preferred_language_desc');
  const value = t(`profile.${key}`);
  const onPress = vi.fn();
  await renderScreen(() => (
    <ProfileRow icon="language-outline" label={label} subtitle={subtitle} value={value} onPress={onPress} />
  ));
  expect(native.current.accessibilityLabel).toBe(label);
  expect(native.current.accessibilityValue?.text).toBe(value);
  expect(native.current.accessibilityHint).toBe(subtitle);
  await press(getButton(label));
  expect(onPress).toHaveBeenCalledTimes(1);
});

it('keeps a subtitle when the button has no value', async () => {
  await renderScreen(() => (
    <ProfileRow icon="information-circle" label="Details" subtitle="Learn more" onPress={vi.fn()} />
  ));
  expect(native.current.accessibilityHint).toBe('Learn more');
  expect(native.current.accessibilityValue).toBeUndefined();
});

it.each([null, <></>])('does not expose a value replaced by the right slot (%#)', async right => {
  await renderScreen(() => (
    <ProfileRow icon="language-outline" label="Language" value="Hidden" right={right} onPress={vi.fn()} />
  ));
  expect(getButton('Language').textContent).not.toContain('Hidden');
  expect(native.current.accessibilityValue).toBeUndefined();
  expect(native.current.accessibilityHint).toBeUndefined();
});

it('omits empty strings', async () => {
  await renderScreen(() => (
    <ProfileRow icon="language-outline" label="Language" subtitle="" value="" onPress={vi.fn()} />
  ));
  expect(native.current.accessibilityValue).toBeUndefined();
  expect(native.current.accessibilityHint).toBeUndefined();
});
