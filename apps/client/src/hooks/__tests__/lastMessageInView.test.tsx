// useLastMessageInView (@tricigo/ui): a chat stays at its last message, and somebody who went up to
// read older ones is not moved by the keyboard.
import { act, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useLastMessageInView } from '@tricigo/ui/useLastMessageInView';
import { cleanupScreens, renderScreen } from '@tricigo/screen-test/dom';

type Handlers = ReturnType<typeof useLastMessageInView> & {
  /** Another message is the last one, and the list grows with it. */
  messageArrives: () => void;
  /** Another message is the last one, too far below for the list to draw its row: its size stays. */
  messageArrivesFarBelow: () => void;
};

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

async function mount(list: unknown): Promise<Handlers> {
  let now!: ReturnType<typeof useLastMessageInView>;
  let write!: (next: (count: number) => number) => void;
  const ref = { current: list } as never;
  function Probe() {
    const [count, setCount] = useState(0);
    write = setCount;
    now = useLastMessageInView(ref, `m${count}`);
    return null;
  }
  await renderScreen(Probe);
  return {
    onContentSizeChange: () => now.onContentSizeChange(),
    onLayout: () => now.onLayout(),
    onScrollBeginDrag: () => now.onScrollBeginDrag(),
    onScrollEndDrag: (event) => now.onScrollEndDrag(event),
    onMomentumScrollBegin: () => now.onMomentumScrollBegin(),
    onMomentumScrollEnd: (event) => now.onMomentumScrollEnd(event),
    messageArrives: () => { act(() => write((count) => count + 1)); now.onContentSizeChange(); },
    messageArrivesFarBelow: () => { act(() => write((count) => count + 1)); },
  };
}
/** Where a drag ended: `above` points over the end of a 1000-point chat seen through 400. */
const dragEnded = (above: number) => ({
  nativeEvent: { contentOffset: { x: 0, y: 600 - above }, contentSize: { width: 300, height: 1000 }, layoutMeasurement: { width: 300, height: 400 } },
}) as never;

it('goes to the real end when a message arrives and when the list gets shorter', async () => {
  const scrollToEnd = vi.fn();
  const estimated = vi.fn();
  const chat = await mount({ getNativeScrollRef: () => ({ scrollToEnd }), scrollToEnd: estimated });
  chat.onContentSizeChange();
  chat.onLayout();
  expect(scrollToEnd.mock.calls).toEqual([[{ animated: true }], [{ animated: false }]]);
  expect(estimated).not.toHaveBeenCalled();
});

it('the keyboard does not move somebody who is reading older messages; a new message does', async () => {
  const scrollToEnd = vi.fn();
  const chat = await mount({ getNativeScrollRef: () => ({ scrollToEnd }) });
  chat.onScrollBeginDrag();
  chat.onScrollEndDrag(dragEnded(300));
  chat.onLayout();
  expect(scrollToEnd).not.toHaveBeenCalled();
  chat.onContentSizeChange();
  chat.onLayout();
  expect(scrollToEnd).toHaveBeenCalledTimes(2);
});

it('Android: the end of a scroll of ours is not somebody reading, so the keyboard does not cover the last message', async () => {
  const scrollToEnd = vi.fn();
  const chat = await mount({ getNativeScrollRef: () => ({ scrollToEnd }) });
  chat.onContentSizeChange();
  // It ended at the tenth message, with two more below by then.
  chat.onMomentumScrollEnd(dragEnded(200));
  await vi.advanceTimersByTimeAsync(1000);
  scrollToEnd.mockClear();
  chat.onLayout();
  expect(scrollToEnd).toHaveBeenCalledTimes(1);
});

it('coming back to the end by hand counts as being there', async () => {
  const scrollToEnd = vi.fn();
  const chat = await mount({ getNativeScrollRef: () => ({ scrollToEnd }) });
  chat.onScrollBeginDrag();
  chat.onScrollEndDrag(dragEnded(300));
  chat.onMomentumScrollEnd(dragEnded(20));
  chat.onLayout();
  expect(scrollToEnd).toHaveBeenCalledTimes(1);
});

it('without the scroll view of the phone it asks the list', async () => {
  const scrollToEnd = vi.fn();
  const chat = await mount({ getNativeScrollRef: () => null, scrollToEnd });
  chat.onLayout();
  expect(scrollToEnd).toHaveBeenCalledWith({ animated: false });
});

/** Android: a scroll runs before the rows of the same moment are on screen, so it goes to the end there was. */
function androidList() {
  let onScreen = 0;
  const list = { offset: 0, draw: (height: number) => { setTimeout(() => { onScreen = height; }, 16); }, scrollToEnd: () => { list.offset = onScreen; } };
  return list;
}

it('Android: the last rows come after the scroll, and the last message ends up in view', async () => {
  const list = androidList();
  const chat = await mount({ getNativeScrollRef: () => list });
  // Ten rows, the first a list draws, and then the other two.
  list.draw(1000); chat.onContentSizeChange();
  await vi.advanceTimersByTimeAsync(50);
  list.draw(1200); chat.onContentSizeChange();
  expect(list.offset).toBe(1000);
  await vi.advanceTimersByTimeAsync(400);
  expect(list.offset).toBe(1200);
});

it('a finger on the list, or leaving the chat, cancels the second scroll', async () => {
  const scrollToEnd = vi.fn();
  const chat = await mount({ getNativeScrollRef: () => ({ scrollToEnd }) });
  chat.onContentSizeChange();
  chat.onScrollBeginDrag();
  await vi.advanceTimersByTimeAsync(1000);
  expect(scrollToEnd).toHaveBeenCalledTimes(1);

  chat.messageArrives();
  await cleanupScreens();
  await vi.advanceTimersByTimeAsync(1000);
  expect(scrollToEnd).toHaveBeenCalledTimes(2);
});

it('while a finger moves the list, or it still glides, a change of its height does not take it to the end', async () => {
  const scrollToEnd = vi.fn();
  const chat = await mount({ getNativeScrollRef: () => ({ scrollToEnd }) });
  chat.onScrollBeginDrag();
  // "Escribiendo…" shows up under the list.
  chat.onLayout();
  expect(scrollToEnd).not.toHaveBeenCalled();
  // The finger leaves near the end, and the list goes on up.
  chat.onScrollEndDrag(dragEnded(20));
  chat.onMomentumScrollBegin();
  chat.onLayout();
  await vi.advanceTimersByTimeAsync(1000);
  chat.onMomentumScrollEnd(dragEnded(300));
  await vi.advanceTimersByTimeAsync(1000);
  chat.onLayout();
  expect(scrollToEnd).not.toHaveBeenCalled();
});

it('a change of height during a drag that ends at the last message shows it again', async () => {
  const scrollToEnd = vi.fn();
  const chat = await mount({ getNativeScrollRef: () => ({ scrollToEnd }) });
  chat.onScrollBeginDrag();
  chat.onLayout();
  chat.onScrollEndDrag(dragEnded(10));
  expect(scrollToEnd).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(400);
  expect(scrollToEnd).toHaveBeenCalledWith({ animated: false });
});

it('a message that comes during a drag does not hide where the person let go', async () => {
  const scrollToEnd = vi.fn();
  const chat = await mount({ getNativeScrollRef: () => ({ scrollToEnd }) });
  chat.onScrollBeginDrag();
  chat.onContentSizeChange();
  chat.onScrollEndDrag(dragEnded(300));
  await vi.advanceTimersByTimeAsync(1000);
  chat.onLayout();
  // Only the one of the new message, as before.
  expect(scrollToEnd).toHaveBeenCalledTimes(1);
});

it('a glide whose end is never told does not leave the keyboard over the last message', async () => {
  const scrollToEnd = vi.fn();
  const chat = await mount({ getNativeScrollRef: () => ({ scrollToEnd }) });
  chat.onScrollBeginDrag();
  chat.onScrollEndDrag(dragEnded(10));
  chat.onMomentumScrollBegin();
  await vi.advanceTimersByTimeAsync(3100);
  chat.onLayout();
  expect(scrollToEnd).toHaveBeenCalledWith({ animated: false });
});

it('a long chat: the rows that are drawn while somebody goes up do not take them back to the end', async () => {
  const scrollToEnd = vi.fn();
  const chat = await mount({ getNativeScrollRef: () => ({ scrollToEnd }) });
  chat.onContentSizeChange();
  await vi.advanceTimersByTimeAsync(1000);
  scrollToEnd.mockClear();
  chat.onScrollBeginDrag();
  chat.onContentSizeChange();
  chat.onScrollEndDrag(dragEnded(300));
  chat.onMomentumScrollBegin();
  chat.onContentSizeChange();
  chat.onMomentumScrollEnd(dragEnded(900));
  chat.onContentSizeChange();
  await vi.advanceTimersByTimeAsync(1000);
  expect(scrollToEnd).not.toHaveBeenCalled();
  // Somebody writes: now it does go down.
  chat.messageArrives();
  expect(scrollToEnd).toHaveBeenCalledTimes(1);
});

// iPhone, 150 messages and the person at the first one: nothing moved, and the next drag threw them to the end.
it('a long chat: a message whose row is not drawn takes the person down when it arrives, not at their next drag', async () => {
  const scrollToEnd = vi.fn();
  const chat = await mount({ getNativeScrollRef: () => ({ scrollToEnd }) });
  chat.onContentSizeChange();
  await vi.advanceTimersByTimeAsync(1000);
  chat.onScrollBeginDrag();
  chat.onScrollEndDrag(dragEnded(600));
  scrollToEnd.mockClear();
  chat.messageArrivesFarBelow();
  await vi.advanceTimersByTimeAsync(1000);
  expect(scrollToEnd.mock.calls[0]).toEqual([{ animated: true }]);
  // Up again: the rows that come on screen are not news.
  chat.onScrollBeginDrag();
  chat.onScrollEndDrag(dragEnded(300));
  scrollToEnd.mockClear();
  chat.onContentSizeChange();
  await vi.advanceTimersByTimeAsync(1000);
  expect(scrollToEnd).not.toHaveBeenCalled();
});

it('a message whose row is drawn at once goes down once, not twice', async () => {
  const scrollToEnd = vi.fn();
  const chat = await mount({ getNativeScrollRef: () => ({ scrollToEnd }) });
  chat.onContentSizeChange();
  await vi.advanceTimersByTimeAsync(1000);
  scrollToEnd.mockClear();
  chat.messageArrives();
  await vi.advanceTimersByTimeAsync(1000);
  // The one of the message, and the second look when its rows are on screen.
  expect(scrollToEnd.mock.calls).toEqual([[{ animated: true }], [{ animated: false }]]);
});

it('a message that grows a line at the end stays whole in view', async () => {
  const scrollToEnd = vi.fn();
  const chat = await mount({ getNativeScrollRef: () => ({ scrollToEnd }) });
  chat.onContentSizeChange();
  await vi.advanceTimersByTimeAsync(1000);
  scrollToEnd.mockClear();
  chat.onContentSizeChange();
  expect(scrollToEnd).toHaveBeenCalledTimes(1);
});
