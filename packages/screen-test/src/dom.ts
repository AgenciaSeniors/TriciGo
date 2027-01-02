// ============================================================
// Screen tests — render a screen into jsdom and act on it like a person:
// find text and buttons by what they say, type into a field, press.
//
// Every action runs inside React's act(), so state updates, effects and the
// promises they start settle before the next line of the test.
// ============================================================

import { act, createElement, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Read before any test fakes the timers: the cleanup has to wait in real time.
const realSetTimeout = globalThis.setTimeout;
const realNow = Date.now;

/** act() scopes that have not ended yet. */
let openActs = 0;

/** act(), counted, so the cleanup can tell whether a test left one open. */
export async function inAct(callback: () => void | Promise<void>): Promise<void> {
  openActs++;
  try {
    await act(async () => {
      await callback();
    });
  } finally {
    openActs--;
  }
}

/** How long the cleanup waits for a test that ran past its timeout. The hook's own budget is 10 s. */
const ABANDONED_ACT_LIMIT_MS = 4000;

/**
 * A test that runs past its timeout keeps running after vitest moves on, and its
 * act() stays open. React queues the next test's render inside that act() instead
 * of drawing it, so the next screen comes out empty and every test after it fails
 * (verifyCode.screen.test.tsx under CI load). Waits, in real time, until no act()
 * is open at the end of a macrotask, or ABANDONED_ACT_LIMIT_MS passes. When every
 * test awaited its actions, this is one 0 ms timer.
 */
async function waitForOpenActs(): Promise<void> {
  const deadline = realNow() + ABANDONED_ACT_LIMIT_MS;
  do {
    await new Promise((resolve) => realSetTimeout(resolve, openActs === 0 ? 0 : 10));
  } while (openActs > 0 && realNow() < deadline);
}

export interface RenderedScreen {
  container: HTMLElement;
  unmount(): Promise<void>;
}

const mounted: RenderedScreen[] = [];

export async function renderScreen<P extends object>(Screen: ComponentType<P>, props?: P): Promise<RenderedScreen> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  let root: Root | null = createRoot(container);
  const rendered: RenderedScreen = {
    container,
    async unmount() {
      if (!root) return;
      const r = root;
      root = null;
      await inAct(() => r.unmount());
      container.remove();
    },
  };
  // Before the render, so the cleanup unmounts a screen whose render never finished.
  mounted.push(rendered);
  await inAct(() => {
    root!.render(createElement(Screen, (props ?? {}) as P));
  });
  return rendered;
}

/**
 * Unmount whatever the test left rendered, after any act() a timed-out test left
 * open has ended. The screen-test setup calls it after each test.
 */
export async function cleanupScreens(): Promise<void> {
  await waitForOpenActs();
  while (mounted.length) await mounted.pop()!.unmount();
  document.body.innerHTML = '';
}

/**
 * Lets pending promises (a request to the fake backend goes through several)
 * and timers scheduled with 0 ms run. Works with real and with fake timers.
 */
export async function flush(): Promise<void> {
  await inAct(async () => {
    for (let i = 0; i < 3; i++) {
      if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
      else await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
}

/** Moves fake timers forward (vi.useFakeTimers()) and lets the screen react. */
export async function advance(ms: number): Promise<void> {
  await inAct(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await flush();
}

/**
 * Waits, with real timers, until `check` stops throwing, and returns what it
 * returned. For screens that need several requests and a timer or two before
 * they show what the test looks for. On timeout it throws the last error.
 */
export async function waitFor<T>(check: () => T, timeoutMs = 5000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  for (;;) {
    try {
      return check();
    } catch (error) {
      lastError = error;
    }
    if (Date.now() > deadline) throw lastError;
    await inAct(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
  }
}

function normalize(s: string | null | undefined): string {
  return (s ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * A text as screenText() would give it. Use it on what Intl writes before looking
 * for it on screen: depending on the machine, "1:27 a. m." has a no-break space.
 */
export function asScreenText(text: string): string {
  return normalize(text);
}

/** Text the person can read on screen: the whole document, modals and portals included. */
export function screenText(): string {
  return normalize(document.body.textContent);
}

function matches(text: string, expected: string | RegExp): boolean {
  return typeof expected === 'string' ? text === normalize(expected) : expected.test(text);
}

/**
 * The innermost elements whose own text is `expected` (a string must match the
 * whole text, after collapsing spaces).
 */
export function queryAllByText(expected: string | RegExp): HTMLElement[] {
  const all = Array.from(document.body.querySelectorAll<HTMLElement>('*'));
  const hits = all.filter((el) => matches(normalize(el.textContent), expected));
  return hits.filter((el) => !hits.some((other) => other !== el && el.contains(other)));
}

export function getByText(expected: string | RegExp): HTMLElement {
  const hits = queryAllByText(expected);
  if (hits.length === 0) {
    throw new Error(`No element with text ${String(expected)}. Screen text: «${screenText()}»`);
  }
  return hits[0]!;
}

/** Buttons (role="button", <button>) whose text or accessible name is `name`. */
export function queryAllButtons(name: string | RegExp): HTMLElement[] {
  const buttons = Array.from(document.body.querySelectorAll<HTMLElement>('[role="button"], button'));
  return buttons.filter(
    (b) => matches(normalize(b.textContent), name) || matches(normalize(b.getAttribute('aria-label')), name),
  );
}

export function getButton(name: string | RegExp): HTMLElement {
  const hits = queryAllButtons(name);
  if (hits.length !== 1) {
    throw new Error(`Expected one button named ${String(name)}, found ${hits.length}. Screen text: «${screenText()}»`);
  }
  return hits[0]!;
}

/** True when the button does not respond to a press (react-native-web sets aria-disabled; DOM buttons set disabled). */
export function isDisabled(el: HTMLElement): boolean {
  return el.getAttribute('aria-disabled') === 'true' || (el as HTMLButtonElement).disabled === true;
}

export async function press(el: HTMLElement): Promise<void> {
  await inAct(() => {
    el.click();
  });
  await flush();
}

/**
 * A finger that goes down, stays and lifts: onPressIn, onPressOut and onPress.
 * press() only clicks, which react-native-web turns into onPress alone. Needs
 * real timers: a Pressable waits 50 ms before it says it is pressed.
 */
export async function holdAndRelease(el: HTMLElement, ms = 80): Promise<void> {
  const mouse = (type: string, buttons: number) =>
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons }));
  await inAct(async () => {
    mouse('mousedown', 1);
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
  await inAct(() => {
    mouse('mouseup', 0);
    el.click();
  });
  await flush();
}

/** Text fields: <input> and <textarea>, by placeholder or accessible name (aria-label or its <label>). */
export function getField(name: string | RegExp): HTMLInputElement | HTMLTextAreaElement {
  const fields = Array.from(document.body.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea'));
  const hits = fields.filter(
    (f) => matches(normalize(f.getAttribute('placeholder')), name) || matches(normalize(f.getAttribute('aria-label')), name)
      || Array.from(f.labels ?? []).some((label) => matches(normalize(label.textContent), name)),
  );
  if (hits.length !== 1) {
    throw new Error(`Expected one field named ${String(name)}, found ${hits.length}.`);
  }
  return hits[0]!;
}

/** A <select> by its accessible name. */
export function getSelect(name: string | RegExp): HTMLSelectElement {
  const hits = Array.from(document.body.querySelectorAll<HTMLSelectElement>('select')).filter((s) =>
    matches(normalize(s.getAttribute('aria-label')), name),
  );
  if (hits.length !== 1) {
    throw new Error(`Expected one select named ${String(name)}, found ${hits.length}.`);
  }
  return hits[0]!;
}

/** Pick an option of a <select> as the person would, by its value. */
export async function selectOption(select: HTMLSelectElement, value: string): Promise<void> {
  if (!Array.from(select.options).some((o) => o.value === value)) {
    throw new Error(`The select has no option ${value}: ${Array.from(select.options).map((o) => o.value).join(', ')}`);
  }
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
  await inAct(() => {
    setter.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush();
}

/**
 * Replace the field's value as if the person typed it. React tracks the value
 * set through the property, so it is set with the prototype's setter and an
 * input event is dispatched, which is what React listens to.
 */
export async function typeInto(field: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
  await inAct(() => {
    setter.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await flush();
}
