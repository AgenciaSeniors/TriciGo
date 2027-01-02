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

// ------------------------------------------------------------
// Firing onLayout (TG-8). jsdom has no layout and no ResizeObserver, so
// react-native-web never calls a View's onLayout. installFakeLayout() gives
// react-native-web a ResizeObserver it can use; layoutView() then says where an
// element is (its y in its parent and its height) and fires its onLayout the
// way react-native-web does (UIManager.measure, after a timeout of 0).
// ------------------------------------------------------------

type LayoutCallback = (entries: Array<{ target: Element }>) => void;
const layoutState: { callbacks: LayoutCallback[] } = (globalThis as { __fakeLayout?: { callbacks: LayoutCallback[] } }).__fakeLayout
  ?? ((globalThis as { __fakeLayout?: { callbacks: LayoutCallback[] } }).__fakeLayout = { callbacks: [] });

/** Call before the first render of the file: react-native-web keeps the first ResizeObserver it gets. */
export function installFakeLayout(): void {
  const w = window as unknown as { ResizeObserver?: unknown };
  if (w.ResizeObserver) return;
  w.ResizeObserver = class FakeResizeObserver {
    constructor(callback: LayoutCallback) { layoutState.callbacks.push(callback); }
    observe() { /* layoutView() decides when */ }
    unobserve() { /* nothing to stop */ }
    disconnect() { /* nothing to stop */ }
  };
}

/** Put `el` at `y` in its parent with `height`, and fire its onLayout. Await it inside act(). */
export async function layoutView(el: Element, box: { y: number; height: number; x?: number; width?: number }): Promise<void> {
  const define = (key: string, value: unknown) => Object.defineProperty(el, key, { configurable: true, value });
  define('offsetTop', box.y);
  define('offsetLeft', box.x ?? 0);
  define('offsetHeight', box.height);
  define('offsetWidth', box.width ?? 360);
  define('offsetParent', null);
  for (const cb of layoutState.callbacks) cb([{ target: el }]);
  await new Promise((resolve) => setTimeout(resolve, 0));
}
