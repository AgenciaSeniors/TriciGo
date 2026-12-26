// TG-405. The inset protects the panel, but a form taller than the space
// above the IME must also be scrollable. Actual reach is a device check.
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Keyboard, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { getButton, getField, press, renderScreen, typeInto } from '@tricigo/screen-test/dom';
import { BottomSheet } from '@tricigo/ui/BottomSheet';

const originalOS = Platform.OS;
const listeners = new Map<string, Set<(event: unknown) => void>>();

beforeEach(() => {
  (Platform as { OS: string }).OS = 'android';
  vi.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, callback: (event: unknown) => void) => {
    const handlers = listeners.get(name) ?? new Set();
    handlers.add(callback);
    listeners.set(name, handlers);
    return { remove: () => handlers.delete(callback) };
  }) as never);
});

afterEach(() => {
  (Platform as { OS: string }).OS = originalOS;
  listeners.clear();
  vi.restoreAllMocks();
});

async function keyboard(up: boolean) {
  const event = { endCoordinates: { width: 360, height: 275, screenX: 0, screenY: 525 } };
  await act(async () => listeners.get(up ? 'keyboardDidShow' : 'keyboardDidHide')?.forEach(fn => fn(event)));
}

function scrollers(node: HTMLElement) {
  const result: HTMLElement[] = [];
  for (let el = node.parentElement; el && el.dataset.testid !== 'bottom-sheet-panel'; el = el.parentElement) {
    if (/^(auto|scroll)$/.test(getComputedStyle(el).overflowY)) result.push(el);
  }
  return result;
}

it.each(['container', 'siblings'])('keeps %s fields and action in one scroll view across keyboard cycles', async layout => {
  const save = vi.fn();
  const controls = [
    <TextInput key="input" multiline placeholder="Notes" />,
    <ScrollView key="choices" nestedScrollEnabled keyboardShouldPersistTaps="handled">
      <TextInput placeholder="Search" />
    </ScrollView>,
    <Pressable key="save" accessibilityRole="button" accessibilityLabel="Save" onPress={save}>
      <Text>Save</Text>
    </Pressable>,
  ];
  await renderScreen(() => (
    <BottomSheet visible avoidKeyboard>
      {layout === 'container' ? <View>{controls}</View> : controls}
    </BottomSheet>
  ));
  const field = getField('Notes');
  const panel = field.closest<HTMLElement>('[data-testid="bottom-sheet-panel"]')!;
  const base = panel.style.paddingBottom;
  await act(async () => field.focus());
  await typeInto(field, 'Draft');
  await keyboard(true);
  expect(parseFloat(panel.style.paddingBottom)).toBeGreaterThanOrEqual(275);
  const scrolls = scrollers(getButton('Save'));
  expect(scrolls).toHaveLength(1);
  const scroll = scrolls[0]!;
  expect(scroll.contains(field)).toBe(true);
  expect(getComputedStyle(scroll).flexShrink).toBe('1');
  expect(getComputedStyle(scroll).flexGrow).toBe('0');
  expect(scrollers(getField('Search'))).toHaveLength(2);
  expect(document.activeElement).toBe(field);
  await keyboard(false);
  expect(panel.style.paddingBottom).toBe(base);
  await keyboard(true);
  expect(getField('Notes')).toBe(field);
  expect(field.value).toBe('Draft');
  expect(scrollers(getButton('Save'))[0]).toBe(scroll);
  await press(getButton('Save'));
  expect(save).toHaveBeenCalledTimes(1);
});

it('keeps a caller-owned form scroller without an extra vertical parent', async () => {
  await renderScreen(() => (
    <BottomSheet visible avoidKeyboard>
      <ScrollView testID="existing-form" keyboardShouldPersistTaps="handled">
        <TextInput placeholder="Notes" />
      </ScrollView>
    </BottomSheet>
  ));
  await keyboard(true);
  const scrolls = scrollers(getField('Notes'));
  expect(scrolls).toHaveLength(1);
  expect(scrolls[0]?.dataset.testid).toBe('existing-form');
});

it.each(['ios', 'android'])('leaves the layout of a sheet with no form alone on %s', async os => {
  (Platform as { OS: string }).OS = os;
  await renderScreen(() => (
    <BottomSheet visible>
      <TextInput placeholder="Notes" />
    </BottomSheet>
  ));
  await keyboard(true);
  expect(scrollers(getField('Notes'))).toHaveLength(0);
});

// Review of #2096: three rows of categories and three trips put "Enviar" below the panel of a small iPhone.
it('scrolls a form on iOS too, with the same field before and after the keyboard', async () => {
  (Platform as { OS: string }).OS = 'ios';
  await renderScreen(() => (
    <BottomSheet visible avoidKeyboard>
      <View>
        <TextInput placeholder="Notes" />
        <Pressable accessibilityRole="button" accessibilityLabel="Save"><Text>Save</Text></Pressable>
      </View>
    </BottomSheet>
  ));
  const field = getField('Notes');
  const scrolls = scrollers(getButton('Save'));
  expect(scrolls).toHaveLength(1);
  expect(scrolls[0]!.contains(field)).toBe(true);
  expect(getComputedStyle(scrolls[0]!).flexShrink).toBe('1');
  await keyboard(true);
  expect(getField('Notes')).toBe(field);
});

it('still supplies vertical scrolling when the direct scroll view is horizontal', async () => {
  await renderScreen(() => (
    <BottomSheet visible avoidKeyboard>
      <ScrollView horizontal testID="choices">
        <TextInput placeholder="Choice" />
      </ScrollView>
    </BottomSheet>
  ));
  await keyboard(true);
  const choices = document.querySelector<HTMLElement>('[data-testid="choices"]')!;
  expect(scrollers(choices)).toHaveLength(1);
});

// TG-491: "Pagar con tarjeta" was at the end of a form taller than the sheet.
it('keeps the footer under what scrolls, and above the keyboard', async () => {
  await renderScreen(() => (
    <BottomSheet visible avoidKeyboard footer={<Pressable accessibilityRole="button" accessibilityLabel="Pay"><Text>Pay</Text></Pressable>}>
      <TextInput placeholder="Amount" />
    </BottomSheet>
  ));
  const pay = getButton('Pay');
  const panel = pay.closest<HTMLElement>('[data-testid="bottom-sheet-panel"]')!;
  expect(scrollers(pay)).toHaveLength(0);
  expect(scrollers(getField('Amount'))).toHaveLength(1);
  // After the form, so a screen reader reads it last, and inside the padding the keyboard takes.
  expect(getField('Amount').compareDocumentPosition(pay) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await keyboard(true);
  expect(getButton('Pay')).toBe(pay);
  expect(panel.contains(pay)).toBe(true);
  expect(parseFloat(panel.style.paddingBottom)).toBeGreaterThanOrEqual(275);
});
