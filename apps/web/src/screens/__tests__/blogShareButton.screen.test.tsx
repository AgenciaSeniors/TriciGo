import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanupScreens, getButton, isDisabled, press, renderScreen } from '@tricigo/screen-test/dom';
import { BlogShareButton } from '../../components/BlogShareButton';

const post = { title: 'Un viaje', url: 'https://example.test/blog/un-viaje' };
const status = () => document.querySelector('[role="status"]')?.textContent;

async function renderShare(share: (() => Promise<void>) | undefined, writeText: () => Promise<void>) {
  const nav = Object.create(window.navigator);
  Object.defineProperties(nav, { share: { value: share }, clipboard: { value: { writeText } } });
  vi.stubGlobal('navigator', nav);
  await renderScreen(BlogShareButton, post);
  return getButton('Compartir');
}

afterEach(async () => {
  await cleanupScreens();
  vi.unstubAllGlobals();
});

it('reserves space for the sticky header and the focus outline when tabbing back from the footer', async () => {
  const button = await renderShare(undefined, vi.fn());
  expect(button.style.scrollMarginBlockStart).toBe('min(6rem, 35vh)');
  expect(button.style.scrollMarginBlockEnd).toBe('4px');
});

it('keeps a second press from copying the URL behind an open share sheet', async () => {
  let cancel!: () => void;
  const open = new Promise<void>((_, reject) => {
    cancel = () => reject(new DOMException('Canceled', 'AbortError'));
  });
  const share = vi.fn<() => Promise<void>>()
    .mockReturnValueOnce(open)
    .mockRejectedValueOnce(new DOMException('Already sharing', 'InvalidStateError'));
  const writeText = vi.fn(async () => {});
  const button = await renderShare(share, writeText);

  await press(button);
  await press(button);
  await act(async () => cancel());
  expect(writeText).not.toHaveBeenCalled();
  expect(share).toHaveBeenCalledTimes(1);
  expect(status()).toBe('');
  expect(isDisabled(button)).toBe(false);

  share.mockReset().mockResolvedValue(undefined);
  await press(button);
  expect(share).toHaveBeenCalledWith(post);
  expect(writeText).not.toHaveBeenCalled();
});

it.each(['absent', 'failed'])('does not repeat a pending copy with the share API %s', async mode => {
  let fail!: () => void;
  const copy = new Promise<void>((_, reject) => {
    fail = () => reject(new Error('Denied'));
  });
  const writeText = vi.fn<() => Promise<void>>().mockReturnValueOnce(copy).mockResolvedValue(undefined);
  const share = mode === 'absent' ? undefined : vi.fn().mockRejectedValue(new Error('Unavailable'));
  const button = await renderShare(share, writeText);

  await press(button);
  await press(button);
  expect.soft(writeText).toHaveBeenCalledTimes(1);
  expect.soft(isDisabled(button)).toBe(true);
  if (share) expect.soft(share).toHaveBeenCalledTimes(1);
  await act(async () => fail());
  expect(status()).toContain(post.url);
  expect(isDisabled(button)).toBe(false);

  await press(button);
  expect(writeText).toHaveBeenCalledTimes(2);
  expect(writeText).toHaveBeenLastCalledWith(post.url);
  expect(status()).toBe('Enlace copiado.');
  expect(isDisabled(button)).toBe(false);
});
