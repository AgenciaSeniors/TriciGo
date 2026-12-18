import { expect, it, vi } from 'vitest';
import type { PressableProps } from 'react-native';
import { getButton, press, renderScreen } from '@tricigo/screen-test/dom';
import { MenuRow } from '@tricigo/ui/MenuRow';
import { ServiceIconButton } from '@tricigo/ui';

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

it.each([false, true])('names the service button and reports its active state (%s)', async active => {
  const onPress = vi.fn();
  await renderScreen(() => (
    <ServiceIconButton icon={{ uri: 'vehicle.png' }} name="Moto" onPress={onPress} active={active} />
  ));
  expect(native.current.accessibilityRole).toBe('button');
  expect(native.current.accessibilityLabel).toBe('Moto');
  expect(!!native.current.accessibilityState?.selected).toBe(active);
  await press(getButton('Moto'));
  expect(onPress).toHaveBeenCalledTimes(1);
});

it('exposes a row value separately from its name and description', async () => {
  const onPress = vi.fn();
  await renderScreen(() => (
    <MenuRow icon="resize-outline" label="Distance" subtitle="Pickup radius" value="5 km" onPress={onPress} />
  ));
  expect(native.current.accessibilityLabel).toBe('Distance');
  expect(native.current.accessibilityValue?.text).toBe('5 km');
  expect(native.current.accessibilityHint).toBe('Pickup radius');
  await press(getButton('Distance'));
  expect(onPress).toHaveBeenCalledTimes(1);
});

it('omits a value replaced by a custom control and an absent description', async () => {
  await renderScreen(() => (
    <MenuRow icon="resize-outline" label="Distance" right={<></>} value="Hidden" />
  ));
  expect(native.current.accessibilityValue).toBeUndefined();
  expect(native.current.accessibilityHint).toBeUndefined();
});
