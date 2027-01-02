// What covers the top and the bottom of the page is measured in one place
// (lib/coveredEdges.ts), TG-394, TG-413, TG-424, TG-435, TG-448.
//
// jsdom has no layout: every box here has the height the test gives it. The same
// rules over the real pages are in scripts/qa/web-focus.spec.mjs.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { SiteTop } from '../components/SiteTop';
import { coverEdge, coveredHeight, showTallFocusFromStart } from '../lib/coveredEdges';

const src = join(process.cwd(), 'src');
const root = document.documentElement;
const covered = (edge: 'top' | 'bottom') => root.style.getPropertyValue(`--covered-${edge}`);

/** Every ResizeObserver callback, to run the way the browser does after a layout. */
let resized: Set<() => void>;
const resize = () => act(async () => resized.forEach((run) => run()));

/** An element with the box the test gives it. */
function box(tag: string, rect: { top?: number; height: number }) {
  const el = document.createElement(tag);
  el.getBoundingClientRect = () => {
    const { top = 0, height } = rect;
    return { top, height, bottom: top + height, left: 0, right: 100, width: 100, x: 0, y: top, toJSON: () => ({}) };
  };
  el.scrollIntoView = vi.fn();
  document.body.appendChild(el);
  return el;
}

/** The focus arriving with Tab: with a click it would not be :focus-visible. */
const focus = (el: HTMLElement) => {
  el.tabIndex = 0;
  (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
  el.focus();
  el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Tab', bubbles: true }));
};

let undo: Array<() => void> = [];
const cover = (edge: 'top' | 'bottom', el: HTMLElement) => {
  const stop = coverEdge(edge, el);
  undo.push(stop);
  return stop;
};

beforeEach(() => {
  resized = new Set();
  vi.stubGlobal('ResizeObserver', class {
    private readonly run: () => void;
    constructor(run: () => void) { this.run = run; }
    observe() { resized.add(this.run); }
    disconnect() { resized.delete(this.run); }
  });
});

afterEach(() => {
  undo.forEach((stop) => stop());
  undo = [];
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  root.removeAttribute('style');
  window.history.replaceState(null, '', '/');
});

describe('the measured edges', () => {
  it('writes the real height of the header, and follows it when it grows', async () => {
    const header = { height: 69 };
    const stop = cover('top', box('header', header));
    expect(covered('top')).toBe('69px');
    expect(coveredHeight('top')).toBe(69);

    header.height = 134.6; // two rows with enlarged text
    await resize();
    expect(covered('top')).toBe('135px');

    stop();
    expect(covered('top')).toBe('');
    expect(coveredHeight('top')).toBe(0);
    expect(resized.size).toBe(0);
  });

  it('counts the gap between a floating notice and the bottom of the window', () => {
    const notice = box('section', { height: 200 });
    notice.style.position = 'fixed';
    notice.style.bottom = '16px';
    cover('bottom', notice);
    expect(covered('bottom')).toBe('216px');
    expect(covered('top')).toBe('');
  });

  it('with two notices at once, the taller one counts', () => {
    const stop = cover('bottom', box('section', { height: 300 }));
    cover('bottom', box('section', { height: 120 }));
    expect(covered('bottom')).toBe('300px');
    stop();
    expect(covered('bottom')).toBe('120px');
  });

  it('measures once where the browser has no ResizeObserver', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    cover('top', box('header', { height: 69 }));
    expect(covered('top')).toBe('69px');
  });
});

describe('when what covers an edge changes', () => {
  it('shows the focused control whole again, without animation', async () => {
    const header = { height: 69 };
    cover('top', box('header', header));
    const link = box('a', { top: 90, height: 25 });
    focus(link);
    header.height = 105; // the offline warning appears
    await resize();
    expect(link.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', behavior: 'instant' });
  });

  it.each([
    ['shows a control taller than the room left from its start', 1, [[{ block: 'start', behavior: 'instant' }]]],
    ['leaves one that fits to the browser', 0, []],
  ])('%s', async (_name, extra, calls) => {
    cover('top', box('header', { height: 69 }));
    const control = box('a', { height: window.innerHeight - 69 + extra });
    focus(control);
    // jsdom forgets that the focus came with the keyboard by the next frame.
    vi.spyOn(control, 'matches').mockReturnValue(true);
    showTallFocusFromStart();
    await new Promise<void>((done) => requestAnimationFrame(() => done()));
    expect(vi.mocked(control.scrollIntoView).mock.calls).toEqual(calls);
  });

  it('leaves the page where it is when the reader has scrolled away from the focus', async () => {
    const header = { height: 69 };
    cover('top', box('header', header));
    const above = box('a', { top: -300, height: 25 });
    focus(above);
    header.height = 105;
    await resize();
    const below = box('a', { top: window.innerHeight + 40, height: 25 });
    focus(below);
    header.height = 69;
    await resize();
    expect(above.scrollIntoView).not.toHaveBeenCalled();
    expect(below.scrollIntoView).not.toHaveBeenCalled();
  });

  it('leaves the page where it is when the focus is in the header itself', async () => {
    const header = { height: 69 };
    const bar = box('header', header);
    const toggle = box('button', { top: 12, height: 44 });
    bar.appendChild(toggle);
    cover('top', bar);
    focus(toggle);
    header.height = 618; // the open menu
    await resize();
    expect(toggle.scrollIntoView).not.toHaveBeenCalled();
  });

  it('keeps an anchor in place when the header turns out to be taller than expected', async () => {
    window.history.replaceState(null, '', '/terms#4-cuenta-y-seguridad');
    root.style.scrollPaddingTop = '77px';
    const section = { top: 77, height: 400 };
    const target = box('section', section);
    target.id = '4-cuenta-y-seguridad';
    const header = { height: 69 };
    cover('top', box('header', header));
    expect(target.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(target.scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'instant' });

    section.top = 420; // the reader went on reading
    header.height = 135;
    await resize();
    expect(target.scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it.each(['#%E0%A4%A', '#', '#no-such-section'])('an address that ends in %s breaks nothing', (hash) => {
    window.history.replaceState(null, '', `/terms${hash}`);
    expect(() => cover('top', box('header', { height: 69 }))).not.toThrow();
    expect(covered('top')).toBe('69px');
  });
});

describe('the top of the site', () => {
  it('is measured as one piece, with the offline warning', async () => {
    const height = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: 105 } as DOMRect);
    await renderScreen(() => (
      <SiteTop>
        <p>Sin conexión</p>
        <header>TriciGo</header>
      </SiteTop>
    ));
    expect(document.querySelector('.site-top')?.textContent).toBe('Sin conexiónTriciGo');
    expect(covered('top')).toBe('105px');
    height.mockRestore();
  });

  it('is in the HTML the server sends', () => {
    expect(renderToString(<SiteTop><header>TriciGo</header></SiteTop>)).toBe('<div class="site-top"><header>TriciGo</header></div>');
  });
});

// Each page used to correct the header on its own, with a different number (min(6rem, 35vh), 5rem,
// 6px) that added up to the scroll-padding of the whole site.
describe('no page corrects the header on its own', () => {
  const SHARED = ['app/globals.css', 'lib/coveredEdges.ts'];
  /** Air around its own buttons, not the height of the header. */
  const OWN_AIR = ['components/ConfirmDialog.tsx'];
  /**
   * Its margins leave room for the fixed request bar, which nothing measures. The one at the top also
   * adds up to the padding for the header. #2065 takes them away: until then it can have them or not.
   */
  const LEAVING = 'components/guest-ride.css';

  it('only the shared rules have a scroll margin or padding', () => {
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .map((file) => file.replaceAll('\\', '/'))
      .filter((file) => /\.(tsx?|css)$/.test(file) && !file.includes('__tests__'));
    expect(files.length).toBeGreaterThan(100);
    const own = files.filter((file) => /scroll-?(margin|padding)/i.test(readFileSync(join(src, file), 'utf8')));
    expect(own.filter((file) => file !== LEAVING).sort()).toEqual([...SHARED, ...OWN_AIR].sort());
  });
});
