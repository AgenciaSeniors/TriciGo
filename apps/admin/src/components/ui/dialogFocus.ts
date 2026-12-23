/**
 * The keyboard rules of every window of the panel, in one place (TG-423):
 *  - Tab and Shift+Tab stay inside the window on top, also when the focused control gets disabled
 *    (a send on its way) or nothing has the focus;
 *  - Escape closes it, unless it is busy;
 *  - what was typed in it is not lost by accident (`tryToLeave`);
 *  - when it closes, the focus goes back to the control that opened it.
 *
 * AdminDialog registers its own window. ModalFocusGuard registers the ones a page still draws by
 * hand, so they follow the same rules.
 */

const FOCUSABLE = [
  'a[href]', 'button', 'input:not([type="hidden"])', 'select', 'textarea', 'summary', 'iframe',
  '[contenteditable="true"]', '[tabindex]',
].join(',');

/** Drawn on <body> above a window: an ActionsMenu, the notices. The focus may be there. */
const LAYER_ABOVE = '[role="menu"], [data-above-dialogs]';

export interface WindowExit {
  /** Closes it, as its own «Cancelar» does. */
  leave: () => void;
  /** Says that what was typed would be lost (true), and takes it back (false). */
  warn?: (on: boolean) => void;
  /** Something is on its way: nothing closes the window until it ends. */
  busy?: () => boolean;
}

interface OpenWindow extends WindowExit {
  node: HTMLElement;
  opener: HTMLElement | null;
  /** Something was typed or chosen in it since it opened. */
  typed: boolean;
  /** It already said so, and nothing was typed after that. */
  warned: boolean;
}

const windows: OpenWindow[] = [];
/** The last controls the person used, newest last: one of them opened the next window. */
let used: HTMLElement[] = [];
let watching = false;

/** Tab can stop on it: enabled, in the tab order and visible. */
function reachable(el: HTMLElement): boolean {
  if (el.tabIndex < 0 || el.matches(':disabled') || el.closest('[inert]')) return false;
  // jsdom has no layout and no checkVisibility: there the styles written on the element decide.
  if (typeof el.checkVisibility === 'function') return el.checkVisibility({ visibilityProperty: true });
  const style = getComputedStyle(el);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

export function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(reachable);
}

function topWindow(): OpenWindow | undefined {
  return windows[windows.length - 1];
}

function inLayerAbove(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(LAYER_ABOVE));
}

function keepTabInside(event: KeyboardEvent, node: HTMLElement) {
  const active = document.activeElement;
  if (inLayerAbove(active)) return;
  const items = focusableIn(node);
  const first = items[0];
  const last = items[items.length - 1];
  if (!first || !last) {
    event.preventDefault();
    node.focus();
    return;
  }
  const at = items.indexOf(active as HTMLElement);
  // Between the edges the browser's own Tab is right; at an edge, or when the focus is nowhere in
  // the window, it is not.
  const next = event.shiftKey ? (at <= 0 ? last : null) : (at === -1 || at === items.length - 1 ? first : null);
  if (!next) return;
  event.preventDefault();
  next.focus();
}

function remember(event: Event) {
  const target = event.target instanceof Element ? event.target.closest<HTMLElement>(FOCUSABLE) : null;
  if (!target || used[used.length - 1] === target) return;
  used = [...used.filter((el) => el !== target && el.isConnected), target].slice(-6);
}

function onFocusIn(event: FocusEvent) {
  remember(event);
  // Something behind the window took the focus (a radio group's own Tab, a script): bring it back.
  const top = topWindow();
  const target = event.target;
  if (!top || !(target instanceof Node) || top.node.contains(target) || inLayerAbove(target)) return;
  (focusableIn(top.node)[0] ?? top.node).focus();
}

function onTab(event: KeyboardEvent) {
  const top = topWindow();
  if (!top || event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
  keepTabInside(event, top.node);
}

/**
 * The one rule for leaving a window by accident: with something typed in it, the first try only
 * says so, and a second press of Escape leaves. A click outside is never that second time. Where the
 * focus is says nothing about it: Tab also reaches «Cancelar».
 */
function tryToLeave(w: OpenWindow, deliberate: boolean) {
  if (w.busy?.()) return;
  if (!w.typed || (deliberate && w.warned)) {
    w.leave();
    return;
  }
  w.warned = true;
  w.warn?.(true);
}

/** A window that draws its own backdrop calls it when the backdrop is clicked. */
export function clickedOutside(node: HTMLElement | null) {
  const clicked = windows.find((w) => w.node === node);
  if (clicked) tryToLeave(clicked, false);
}

function onEscape(event: KeyboardEvent) {
  // Held down, the key keeps coming: that is still the first press.
  if (event.repeat) return;
  const top = topWindow();
  // A menu or a list open inside the window takes its own Escape; so does an input method.
  if (!top || event.key !== 'Escape' || event.defaultPrevented || event.isComposing || inLayerAbove(event.target)) return;
  tryToLeave(top, true);
}

/**
 * Starts noting which control was used last. The shell calls it when the panel opens, so the
 * opener is known even where a click does not move the focus (Safari).
 */
export function watchDialogs() {
  if (watching) return;
  watching = true;
  document.addEventListener('focusin', onFocusIn, true);
  document.addEventListener('click', remember, true);
  // Capture: a field that stops its own keys must not open a way out of the window.
  document.addEventListener('keydown', onTab, true);
  // Bubble: what is inside the window can take Escape first.
  document.addEventListener('keydown', onEscape);
}

/** Where the focus goes when the opener is gone (its row was deleted): the page, not its top. */
function pageContent(): HTMLElement | null {
  return document.getElementById('main-content');
}

export function isOpenWindow(node: HTMLElement): boolean {
  return windows.some((w) => w.node === node);
}

/** Registers an open window. Call the returned function when it closes. */
export function openWindow(node: HTMLElement, exit: WindowExit): () => void {
  watchDialogs();
  const active = document.activeElement;
  const opener = active instanceof HTMLElement && active !== document.body && !node.contains(active)
    ? active
    : [...used].reverse().find((el) => el.isConnected && !node.contains(el)) ?? null;
  const entry: OpenWindow = { ...exit, node, opener, typed: false, warned: false };
  windows.push(entry);
  const takeBack = () => {
    if (!entry.warned) return;
    entry.warned = false;
    entry.warn?.(false);
  };
  const onInput = () => {
    entry.typed = true;
    takeBack();
  };
  node.addEventListener('input', onInput, true);

  return () => {
    const at = windows.indexOf(entry);
    if (at === -1) return;
    windows.splice(at, 1);
    node.removeEventListener('input', onInput, true);
    takeBack();
    const now = document.activeElement;
    // The focus is already somewhere useful: another window, a menu, a control the page chose.
    if (now instanceof HTMLElement && now !== document.body && !node.contains(now)) return;
    if (opener?.isConnected && reachable(opener)) opener.focus();
    else pageContent()?.focus({ preventScroll: true });
  };
}
