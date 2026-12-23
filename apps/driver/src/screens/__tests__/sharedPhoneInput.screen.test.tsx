import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { Input } from '@tricigo/ui/Input';
import { getButton, getField, getByText, press, queryAllByText, renderScreen, typeInto } from '@tricigo/screen-test/dom';

it('hides the automatic prefix for pasted international numbers and restores it on deletion', async () => {
  function Phone() {
    const [value, setValue] = useState('');
    return <Input label="Phone" phoneCountryCode="+53" value={value} onChangeText={setValue} />;
  }
  await renderScreen(Phone);
  const field = getField('Phone');
  expect(getByText('+53')).toBeTruthy();
  await typeInto(field, '5555');
  expect(getByText('+53')).toBeTruthy();
  await typeInto(field, '  +12025550100');
  expect(queryAllByText('+53')).toHaveLength(0);
  expect(field.value).toBe('  +12025550100');
  await typeInto(field, '');
  expect(getByText('+53')).toBeTruthy();
});

it('keeps a selectable country code available with an international value', async () => {
  const choose = vi.fn();
  await renderScreen(() => (
    <Input placeholder="Phone" phoneCountryCode="+53" value="+12025550100" onPhoneCountryPress={choose} />
  ));
  expect(getField('Phone').value).toBe('+12025550100');
  await press(getButton('+53'));
  expect(choose).toHaveBeenCalledTimes(1);
});

it('replaces the visible hint with the error and restores it when the value is cleared', async () => {
  function Example() {
    const [value, setValue] = useState('');
    return <Input label="Phone" hint="Hint" error={value ? 'Error' : undefined} value={value} onChangeText={setValue} />;
  }
  await renderScreen(Example);
  const field = getField('Phone');
  expect(getByText('Hint')).toBeTruthy();
  await typeInto(field, 'x');
  expect(getByText('Error')).toBeTruthy();
  expect(queryAllByText('Hint')).toHaveLength(0);
  await typeInto(field, '');
  expect(getByText('Hint')).toBeTruthy();
  expect(queryAllByText('Error')).toHaveLength(0);
});

// Capture what the native field receives. A browser DOM cannot speak a native hint.
const native = vi.hoisted(() => ({ hint: undefined as string | undefined }));
vi.mock('react-native', async original => {
  const rn = await original<typeof import('react-native')>();
  return {
    ...rn,
    TextInput: (props: import('react-native').TextInputProps) => {
      native.hint = props.accessibilityHint;
      return <rn.TextInput {...props} />;
    },
  };
});

it('exposes the visible error as the accessible hint until the input recovers', async () => {
  function Example() {
    const [value, setValue] = useState('');
    return <Input label="Plate" hint="Example" error={value ? 'Invalid plate' : undefined} value={value} onChangeText={setValue} />;
  }
  await renderScreen(Example);
  const field = getField('Plate');
  expect(native.hint).toBe('Example');
  await typeInto(field, 'x');
  expect(getByText('Invalid plate')).toBeTruthy();
  expect(native.hint).toBe('Invalid plate');
  await typeInto(field, '');
  expect(native.hint).toBe('Example');
});

it('preserves an explicit hint provided by the caller', async () => {
  await renderScreen(() => <Input label="Plate" hint="Example" error="Invalid plate" accessibilityHint="Specific correction" />);
  expect(native.hint).toBe('Specific correction');
});
