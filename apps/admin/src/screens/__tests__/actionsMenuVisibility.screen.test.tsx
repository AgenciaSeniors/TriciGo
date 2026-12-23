import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { getButton, press, renderScreen } from '@tricigo/screen-test/dom';
import { ActionsMenu } from '@/components/ui/ActionsMenu';

async function navigate(key: string) {
  await act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
}

async function openMenu(height: number) {
  const onSelect = vi.fn();
  await renderScreen(() => (
    <ActionsMenu label="Actions" items={[
      { key: 'a', label: 'First', onSelect },
      { key: 'b', label: 'Last', onSelect },
    ]} />
  ));
  await press(getButton('Actions'));
  const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
  const items = menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
  // jsdom has no layout. Supply the menu's inner height and the two rows relative to it.
  Object.defineProperty(menu, 'clientHeight', { value: height });
  items.forEach((item, index) => {
    Object.defineProperties(item, {
      offsetTop: { value: 8 + index * 72 },
      offsetHeight: { value: 72 },
    });
  });
  return { menu, items, onSelect };
}

it('reveals the focused row in a short menu in both directions without invoking an action', async () => {
  const { menu, items, onSelect } = await openMenu(100);
  for (const key of ['End', 'ArrowUp']) {
    await navigate(key);
    expect(document.activeElement).toBe(items[1]);
    expect(menu.scrollTop).toBe(52);
    await navigate(key === 'End' ? 'Home' : 'ArrowDown');
    expect(document.activeElement).toBe(items[0]);
    expect(menu.scrollTop).toBe(8);
  }
  expect(onSelect).not.toHaveBeenCalled();
});

it('keeps the scroll position when the new focus is already visible', async () => {
  const { menu, items, onSelect } = await openMenu(160);
  await navigate('End');
  expect(document.activeElement).toBe(items[1]);
  expect(menu.scrollTop).toBe(0);
  expect(onSelect).not.toHaveBeenCalled();
});
