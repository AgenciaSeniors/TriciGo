/** A measure that answers late never moves a list the rider already moved (TG-34, Codex R1 of #2103). */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ScrollView, View } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { useRevealOnOpen } from '../useRevealOnOpen';

type Answer = (x: number, y: number, w: number, h: number, px: number, py: number) => void;
/** Answers that the phone has not given yet, oldest first. */
let waiting: (() => void)[];
let listHeight: number;
let scrollTo: Mock<() => void>;
let onMovedAgain: Mock<() => void>;
let hook: ReturnType<typeof useRevealOnOpen>;
let root: Root;

const place = (box: () => { top: number; height: number }) => ({
  measure: (answer: Answer) => waiting.push(() => answer(0, 0, 0, box().height, 0, box().top)),
});
const answerAll = () => { while (waiting.length) waiting.shift()!(); };

function Sheet() {
  hook = useRevealOnOpen(true, 0, { onMovedAgain });
  (hook.listRef as { current: unknown }).current = {
    ...place(() => ({ top: 0, height: listHeight })),
    getInnerViewRef: () => place(() => ({ top: 0, height: 1000 })),
    scrollTo,
  } as unknown as ScrollView;
  (hook.sectionRef as { current: unknown }).current = place(() => ({ top: 300, height: 100 })) as unknown as View;
  return null;
}

beforeEach(async () => {
  waiting = [];
  listHeight = 358;
  scrollTo = vi.fn<() => void>();
  onMovedAgain = vi.fn<() => void>();
  root = createRoot(document.createElement('div'));
  await act(async () => { root.render(<Sheet />); });
  answerAll();
  expect(scrollTo.mock.calls).toEqual([[{ y: 42, animated: true }]]);
  listHeight = 338;
});

afterEach(async () => { await act(async () => root.unmount()); });

describe('useRevealOnOpen when the list gets its final height', () => {
  it('brings the section into view again', () => {
    hook.listProps.onLayout();
    answerAll();
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 62, animated: true });
    expect(onMovedAgain).toHaveBeenCalledTimes(1);
  });

  it('leaves the list alone when the rider starts to drag before the measure answers', () => {
    hook.listProps.onLayout();
    hook.listProps.onScrollBeginDrag();
    answerAll();
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(onMovedAgain).not.toHaveBeenCalled();
  });
});
