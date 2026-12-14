// ============================================================
// Screen tests — read the layout that decides where a screen ends at the
// bottom: the safe-area padding of the Screen, and the padding at the end of
// each scroll view's content (TG-99).
//
// react-native-web renders a ScrollView (and a FlatList) as an element that
// scrolls, with one child: the content container, which carries
// contentContainerStyle.
// ============================================================

function px(value: string): number {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

/** The padding the outermost SafeAreaView (the Screen) puts on each edge. */
export function screenSafeAreaPadding(root: ParentNode = document.body): {
  top: number;
  right: number;
  bottom: number;
  left: number;
} {
  const view = root.querySelector<HTMLElement>('[data-testid="safe-area-view"]');
  if (!view) throw new Error('no SafeAreaView on screen');
  const style = window.getComputedStyle(view);
  return {
    top: px(style.paddingTop),
    right: px(style.paddingRight),
    bottom: px(style.paddingBottom),
    left: px(style.paddingLeft),
  };
}

function scrolls(el: HTMLElement): boolean {
  const { overflowY, overflow } = window.getComputedStyle(el);
  return ['auto', 'scroll'].includes(overflowY) || ['auto', 'scroll'].includes(overflow);
}

/** Every element that scrolls vertically, outermost first. */
export function verticalScrollViews(root: ParentNode = document.body): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('div')).filter((el) => {
    if (!scrolls(el)) return false;
    const { overflowX, flexDirection } = window.getComputedStyle(el);
    // A horizontal ScrollView scrolls in x and lays out its content in a row.
    return !(['auto', 'scroll'].includes(overflowX) && flexDirection === 'row');
  });
}

/** The one vertical scroll view on screen; throws if there are none or several. */
export function onlyVerticalScrollView(root: ParentNode = document.body): HTMLElement {
  const views = verticalScrollViews(root);
  const [view] = views;
  if (views.length !== 1 || !view) throw new Error(`expected one vertical scroll view, found ${views.length}`);
  return view;
}

/** The padding at the end of a scroll view's content (its content container's paddingBottom). */
export function contentEndPadding(scrollView: HTMLElement): number {
  const content = scrollView.firstElementChild;
  if (!(content instanceof HTMLElement)) throw new Error('scroll view without content');
  return px(window.getComputedStyle(content).paddingBottom);
}

/** The scroll view that holds `text`: the closest ancestor of the text that scrolls. */
export function scrollViewHolding(text: string, root: ParentNode = document.body): HTMLElement {
  const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.includes(text)) continue;
    for (let el = node.parentElement; el; el = el.parentElement) {
      if (scrolls(el)) return el;
    }
    throw new Error(`"${text}" is not inside a scroll view`);
  }
  throw new Error(`"${text}" is not on screen`);
}
