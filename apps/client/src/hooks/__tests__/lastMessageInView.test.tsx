// useLastMessageInView (@tricigo/ui): a chat stays at its last message, and somebody who went up to
// read older ones is not moved by the keyboard.
import { expect, it, vi } from 'vitest';
import { useLastMessageInView } from '@tricigo/ui/useLastMessageInView';
import { renderScreen } from '@tricigo/screen-test/dom';

type Handlers = ReturnType<typeof useLastMessageInView>;

async function mount(list: unknown): Promise<Handlers> {
  let handlers!: Handlers;
  const ref = { current: list } as never;
  function Probe() { handlers = useLastMessageInView(ref); return null; }
  await renderScreen(Probe);
  return handlers;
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
  chat.onScrollEndDrag(dragEnded(300));
  chat.onLayout();
  expect(scrollToEnd).not.toHaveBeenCalled();
  chat.onContentSizeChange();
  chat.onLayout();
  expect(scrollToEnd).toHaveBeenCalledTimes(2);
});

it('coming back to the end by hand counts as being there', async () => {
  const scrollToEnd = vi.fn();
  const chat = await mount({ getNativeScrollRef: () => ({ scrollToEnd }) });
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
