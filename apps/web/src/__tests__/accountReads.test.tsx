// ============================================================
// How an account page reads and saves (TG-17): lib/useRead and
// lib/useLatestSave.
//
// The pages had their own copy of this each, and they failed in the same
// ways: a failed read shown as an empty list, an old answer over a newer one,
// the data of the previous account, a switch left on a value never saved.
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { useLatestSave } from '../lib/useLatestSave';
import { useRead, useReadEvery, type Read } from '../lib/useRead';

interface Pending<T> { resolve(value: T): void; reject(): void; owner?: string }

/** A server whose answers arrive when the test says, in any order. */
function slowServer<T>() {
  const asked: (Pending<T> & { value?: unknown })[] = [];
  const ask = (value?: unknown) => new Promise<T>((resolve, reject) => {
    asked.push({ value, resolve, reject: () => reject(new Error('no connection')) });
  });
  return { asked, ask };
}

const settle = (run: () => void) => act(async () => { run(); });

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('useRead', () => {
  let read: Read<string[]>;
  let setOwner: (owner: string | null) => void;

  async function open(ask: (owner: string) => Promise<string[]>, options?: { refresh?: boolean }) {
    const { useState } = await import('react');
    await renderScreen(() => {
      const [owner, set] = useState<string | null>('ana');
      setOwner = set;
      read = useRead(owner, ask, options);
      return null;
    });
  }

  it('says that it failed, never that there is nothing, and reads again', async () => {
    const server = slowServer<string[]>();
    await open(server.ask);
    expect(read).toMatchObject({ data: undefined, failed: false, busy: true });
    await settle(() => server.asked[0]!.reject());
    expect(read).toMatchObject({ data: undefined, failed: true, busy: false });
    await settle(() => { void read.reload(); });
    // The error stays in its place while it reads again.
    expect(read).toMatchObject({ failed: true, busy: true });
    await settle(() => server.asked[1]!.resolve([]));
    expect(read).toMatchObject({ data: [], failed: false, busy: false });
  });

  it('reads again by itself when the connection comes back, only after a failure', async () => {
    const server = slowServer<string[]>();
    await open(server.ask);
    await settle(() => { window.dispatchEvent(new Event('online')); });
    expect(server.asked).toHaveLength(1);
    await settle(() => server.asked[0]!.reject());
    await settle(() => { window.dispatchEvent(new Event('online')); });
    expect(server.asked).toHaveLength(2);
    await settle(() => server.asked[1]!.resolve(['x']));
    await settle(() => { window.dispatchEvent(new Event('online')); });
    expect(server.asked).toHaveLength(2);
  });

  it('keeps the newest answer, whatever the order', async () => {
    const server = slowServer<string[]>();
    await open(server.ask);
    await settle(() => { void read.reload(); });
    await settle(() => server.asked[1]!.resolve(['new']));
    await settle(() => server.asked[0]!.resolve(['old']));
    expect(read.data).toEqual(['new']);
  });

  it('shows nothing of the previous account, not even for a moment', async () => {
    const server = slowServer<string[]>();
    await open(server.ask);
    await settle(() => { void read.reload(); });
    await settle(() => server.asked[1]!.resolve(['of ana']));
    await settle(() => setOwner('beto'));
    expect(read).toMatchObject({ data: undefined, failed: false });
    expect(server.asked[2]!.value).toBe('beto');
    // Ana's first answer, late.
    await settle(() => server.asked[0]!.resolve(['of ana']));
    expect(read.data).toBeUndefined();
    await settle(() => server.asked[2]!.resolve(['of beto']));
    expect(read.data).toEqual(['of beto']);
  });

  it('does not let an answer on its way undo what the page just saved', async () => {
    const server = slowServer<string[]>();
    await open(server.ask);
    await settle(() => server.asked[0]!.resolve(['a', 'b']));
    await settle(() => { void read.reload(); });
    await settle(() => read.change((now) => now.filter((x) => x !== 'a')));
    await settle(() => server.asked[1]!.resolve(['a', 'b']));
    expect(read).toMatchObject({ data: ['b'], busy: false });
  });

  it('with refresh, reads quietly when the tab comes back, and a failure keeps what shows', async () => {
    const server = slowServer<string[]>();
    await open(server.ask, { refresh: true });
    await settle(() => server.asked[0]!.resolve(['a']));
    await settle(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(read.data).toEqual(['a']);
    await settle(() => server.asked[1]!.reject());
    // It is the last one known, until it can be read again.
    expect(read).toMatchObject({ data: ['a'], failed: false, stale: true });
    await settle(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await settle(() => server.asked[2]!.resolve(['b']));
    expect(read).toMatchObject({ data: ['b'], failed: false, stale: false });
  });

  it('says what came of each read, also of one that no longer counts', async () => {
    const server = slowServer<string[]>();
    await open(server.ask);
    const outcomes: string[] = [];
    const again = () => settle(() => { void read.reload().then((outcome) => outcomes.push(outcome)); });
    await again();
    await again();
    await settle(() => server.asked[1]!.resolve(['old']));
    await settle(() => server.asked[2]!.resolve(['a']));
    await again();
    await settle(() => server.asked[3]!.reject());
    await again();
    await settle(() => read.change((now) => [...now, 'b']));
    await settle(() => server.asked[4]!.reject());
    expect(outcomes).toEqual(['dropped', 'shown', 'failed', 'dropped']);
    expect(read.data).toEqual(['a', 'b']);
  });
});

describe('a page that reads on its own, on a slow line', () => {
  let read: Read<string[]>;
  async function open(ask: (owner: string) => Promise<string[]>, ms: number | null = null) {
    await renderScreen(() => {
      read = useRead('ana', ask, { refresh: true });
      useReadEvery(read, ms);
      return null;
    });
  }
  const look = () => settle(() => { window.dispatchEvent(new Event('focus')); });

  it('a look does not drop the answer that was coming, and the newer one still counts', async () => {
    const server = slowServer<string[]>();
    await open(server.ask);
    await look();
    await look();
    await settle(() => server.asked[0]!.resolve(['a']));
    expect(read).toMatchObject({ data: ['a'], busy: true });
    await settle(() => server.asked[2]!.resolve(['c']));
    expect(read).toMatchObject({ data: ['c'], busy: false });
    await settle(() => server.asked[1]!.resolve(['b']));
    expect(read.data).toEqual(['c']);
  });

  it('has failed only when none is left to bring it', async () => {
    const server = slowServer<string[]>();
    await open(server.ask);
    await look();
    await settle(() => server.asked[1]!.reject());
    expect(read).toMatchObject({ failed: false, busy: true });
    await settle(() => server.asked[0]!.reject());
    expect(read).toMatchObject({ failed: true, busy: false });
  });

  it('after something the person did, an answer from before it does not count', async () => {
    const server = slowServer<string[]>();
    await open(server.ask);
    await look();
    await settle(() => { void read.reload(); });
    await settle(() => server.asked[1]!.resolve(['before']));
    expect(read.data).toBeUndefined();
    await settle(() => server.asked[2]!.resolve(['after']));
    expect(read.data).toEqual(['after']);
  });

  it('asks again after the answer, and never while one is on its way', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const server = slowServer<string[]>();
      await open(server.ask, 10_000);
      await settle(() => { vi.advanceTimersByTime(35_000); });
      expect(server.asked).toHaveLength(1);
      await settle(() => server.asked[0]!.resolve(['a']));
      await settle(() => { vi.advanceTimersByTime(9_000); });
      expect(server.asked).toHaveLength(1);
      await settle(() => { vi.advanceTimersByTime(1_000); });
      expect(server.asked).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('useLatestSave', () => {
  async function open() {
    const server = slowServer<void>();
    const reverted: string[] = [];
    let save!: ReturnType<typeof useLatestSave<string>>;
    await renderScreen(() => {
      save = useLatestSave<string>(server.ask, (saved) => reverted.push(saved));
      return null;
    });
    return { server, reverted, push: (value: string, before: string) => settle(() => { void save.push(value, before); }), state: () => save.state };
  }

  it('sends one at a time and, of what changed meanwhile, only the last', async () => {
    const { server, push, state, reverted } = await open();
    await push('b', 'a');
    await push('c', 'b');
    await push('d', 'c');
    expect(server.asked.map((s) => s.value)).toEqual(['b']);
    await settle(() => server.asked[0]!.resolve());
    expect(server.asked.map((s) => s.value)).toEqual(['b', 'd']);
    expect(state()).toBe('saving');
    await settle(() => server.asked[1]!.resolve());
    expect(state()).toBe('saved');
    expect(reverted).toEqual([]);
  });

  it('goes back to what the server has when the last one fails', async () => {
    const { server, push, state, reverted } = await open();
    await push('b', 'a');
    await push('c', 'b');
    await settle(() => server.asked[0]!.resolve());
    await settle(() => server.asked[1]!.reject());
    expect(reverted).toEqual(['b']);
    expect(state()).toBe('failed');
    // And it can be tried again.
    await push('c', 'b');
    await settle(() => server.asked[2]!.resolve());
    expect(state()).toBe('saved');
  });

  it('forgets a failure that a later save fixed', async () => {
    const { server, push, state, reverted } = await open();
    await push('b', 'a');
    await push('c', 'b');
    await settle(() => server.asked[0]!.reject());
    await settle(() => server.asked[1]!.resolve());
    expect(reverted).toEqual([]);
    expect(state()).toBe('saved');
  });
});
