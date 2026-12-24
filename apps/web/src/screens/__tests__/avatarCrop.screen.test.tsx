// ============================================================
// /profile/edit, "Cambiar foto": the crop of the avatar (TG-17).
//
// It could only be used with a mouse or one finger: the keyboard never got to
// it, a file the browser cannot open left a button that did nothing, a failed
// upload closed the crop and asked for "a smaller image" (it is always some
// 40 KB), and a PNG without background came out on black.
// ============================================================

import { act } from 'react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const USER = '11111111-1111-4111-8111-111111111111';
const PHONE = '+5355512345';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/profile/edit',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import EditProfilePage from '@/app/profile/edit/page';

let backend: FakeSupabase;
let uploads: number;
let uploadFails: boolean;
const drawing = { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() };
const toBlob = vi.fn((done: BlobCallback) => done(new Blob(['jpeg'], { type: 'image/jpeg' })));

beforeEach(async () => {
  uploads = 0;
  uploadFails = false;
  drawing.fillStyle = '';
  // jsdom has no canvas, no layout and no object URLs.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(drawing as unknown as RenderingContext);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(toBlob);
  URL.createObjectURL = vi.fn(() => 'blob:photo');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(console, 'error').mockImplementation(() => {});

  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [{ id: USER, phone: PHONE, full_name: 'Ana Pérez', level: 'bronce' }]));
  await backend.signIn({ id: USER, phone: PHONE });
  backend.onPath('/auth/v1/user', () =>
    json({ id: USER, aud: 'authenticated', role: 'authenticated', phone: PHONE.slice(1), user_metadata: { full_name: 'Ana Pérez' }, app_metadata: {} }));
  backend.onFunction('storage-upload', () => {
    uploads += 1;
    return uploadFails ? json({ error: 'boom' }, { status: 500 }) : json({ ok: true });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function dialog(): HTMLElement {
  const el = document.querySelector<HTMLElement>('[role="dialog"]');
  if (!el) throw new Error('no crop');
  return el;
}
const isOpen = () => document.querySelector('[role="dialog"]') !== null;
const image = () => dialog().querySelector('img')!;
const frame = () => image().parentElement!;
const zoom = () => dialog().querySelector<HTMLInputElement>('input[type="range"]')!;
/** left, top, width and height of the photo, in % of the frame. */
const box = () => ['left', 'top', 'width', 'height'].map((side) => Math.round(parseFloat(image().style.getPropertyValue(side))));

async function pick(size: { w: number; h: number } | null = { w: 800, h: 400 }) {
  await renderScreen(EditProfilePage);
  const button = await waitFor(() => getButton(tr('profile.change_photo')));
  button.focus();
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { configurable: true, value: [new File(['x'], 'yo.png', { type: 'image/png' })] });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  await waitFor(dialog);
  frame().getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 200, right: 200, bottom: 200, x: 0, y: 0, toJSON: () => ({}) });
  if (size) {
    Object.defineProperty(image(), 'naturalWidth', { configurable: true, value: size.w });
    Object.defineProperty(image(), 'naturalHeight', { configurable: true, value: size.h });
    await act(async () => { image().dispatchEvent(new Event('load')); });
  }
  return button;
}

async function key(name: string, options: KeyboardEventInit = {}) {
  await act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...options }));
  });
}

/** jsdom has no PointerEvent: a MouseEvent with its id is what React reads. */
async function pointer(type: string, id: number, x: number, y: number) {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
  Object.defineProperty(event, 'pointerId', { value: id });
  await act(async () => { frame().dispatchEvent(event); });
}

describe('with the keyboard', () => {
  it('starts in the dialog, stays in it, and goes back to the button', async () => {
    const button = await pick();
    expect(document.activeElement).toBe(dialog());
    await key('Tab');
    expect(document.activeElement).toBe(frame());
    await key('Tab', { shiftKey: true });
    expect(document.activeElement).toBe(getButton(tr('web:account.crop_use')));
    await key('Tab');
    expect(document.activeElement).toBe(frame());
    await key('Escape');
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(button);
    expect(uploads).toBe(0);
  });

  it('the arrows move the photo, up to its edge', async () => {
    await pick();
    expect(box()).toEqual([-50, 0, 200, 100]);
    frame().focus();
    await key('ArrowRight');
    expect(box()).toEqual([-45, 0, 200, 100]);
    for (let i = 0; i < 30; i += 1) await key('ArrowRight');
    expect(box()).toEqual([0, 0, 200, 100]);
    // Nothing above or below: the photo fills the frame exactly.
    await key('ArrowDown');
    expect(box()).toEqual([0, 0, 200, 100]);
  });

  it('says what the photo and the zoom are', async () => {
    await pick();
    expect(dialog().getAttribute('aria-labelledby')).toBe(dialog().querySelector('h2')!.id);
    expect(frame().getAttribute('aria-label')).toBe(tr('web:account.crop_photo'));
    expect(document.getElementById(frame().getAttribute('aria-describedby')!)!.textContent).toBe(tr('web:profile.crop_hint'));
    expect(zoom().labels![0]!.textContent).toBe(tr('web:profile.crop_zoom'));
    expect(zoom().getAttribute('aria-valuetext')).toBe('1.0×');
  });
});

describe('with a finger', () => {
  it('a drag moves it by what the finger moved', async () => {
    await pick();
    await pointer('pointerdown', 1, 100, 100);
    await pointer('pointermove', 1, 140, 100);
    await pointer('pointerup', 1, 140, 100);
    expect(box()).toEqual([-30, 0, 200, 100]);
    // The finger is up: moving over the photo does nothing.
    await pointer('pointermove', 1, 200, 100);
    expect(box()).toEqual([-30, 0, 200, 100]);
  });

  it('a tap brings that point to the middle', async () => {
    await pick();
    await pointer('pointerdown', 1, 160, 100);
    await pointer('pointerup', 1, 160, 100);
    expect(box()).toEqual([-80, 0, 200, 100]);
  });

  it('two fingers zoom without a jump', async () => {
    await pick();
    await pointer('pointerdown', 1, 80, 100);
    await pointer('pointerdown', 2, 120, 100);
    await pointer('pointermove', 1, 60, 100);
    await pointer('pointermove', 2, 140, 100);
    expect(zoom().getAttribute('aria-valuetext')).toBe('2.0×');
    await pointer('pointerup', 2, 140, 100);
    await pointer('pointerup', 1, 60, 100);
    expect(box()).toEqual([-150, -50, 400, 200]);
  });

  it('two fingers zoom on what is under them', async () => {
    await pick();
    // Around the right edge of the frame: that part of the photo stays there.
    await pointer('pointerdown', 1, 180, 100);
    await pointer('pointerdown', 2, 200, 100);
    await pointer('pointermove', 1, 170, 100);
    await pointer('pointermove', 2, 210, 100);
    expect(box()).toEqual([-195, -50, 400, 200]);
  });
});

describe('what it saves', () => {
  it('the square inside the frame, on white', async () => {
    await pick();
    frame().focus();
    await key('ArrowLeft');
    await press(getButton(tr('web:account.crop_use')));
    await waitFor(() => expect(screenText()).toContain(tr('profile.photo_updated')));
    expect(drawing.fillStyle).toBe('#fff');
    expect(drawing.fillRect.mock.invocationCallOrder[0]).toBeLessThan(drawing.drawImage.mock.invocationCallOrder[0]!);
    expect(drawing.drawImage).toHaveBeenCalledWith(expect.anything(), 220, 0, 400, 400, 0, 0, 384, 384);
    expect(uploads).toBe(1);
    expect(isOpen()).toBe(false);
  });

  it('a failed upload says so in the crop, and the second try works', async () => {
    uploadFails = true;
    await pick();
    await press(getButton(tr('web:account.crop_use')));
    await waitFor(() => expect(dialog().querySelector('[role="alert"]')?.textContent).toBe(tr('web:account.photo_failed')));
    expect(box()).toEqual([-50, 0, 200, 100]);

    uploadFails = false;
    await press(getButton(tr('web:account.crop_use')));
    await waitFor(() => expect(screenText()).toContain(tr('profile.photo_updated')));
    expect(uploads).toBe(2);
    expect(isOpen()).toBe(false);
  });

  it('while it uploads, a second press or Escape does nothing', async () => {
    let answer!: (response: Response) => void;
    backend.onFunction('storage-upload', () => {
      uploads += 1;
      return new Promise<Response>((resolve) => { answer = resolve; });
    });
    await pick();
    await press(getButton(tr('web:account.crop_use')));
    await waitFor(() => expect(uploads).toBe(1));
    await press(getButton(tr('web:account.photo_saving')));
    await key('Escape');
    expect(isOpen()).toBe(true);
    expect(isDisabled(getButton(tr('cancel')))).toBe(true);
    expect(uploads).toBe(1);
    await act(async () => { answer(json({ ok: true })); });
    await waitFor(() => expect(isOpen()).toBe(false));
  });
});

describe('a file that is not a photo for this browser', () => {
  it('closes the crop and says which ones work', async () => {
    await pick(null);
    expect(isDisabled(getButton(tr('web:account.crop_use')))).toBe(true);
    await act(async () => { image().dispatchEvent(new Event('error')); });
    expect(isOpen()).toBe(false);
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(tr('web:account.photo_unreadable'));
  });

  it('a drawing without a size too', async () => {
    await pick({ w: 0, h: 0 });
    expect(isOpen()).toBe(false);
    expect(screenText()).toContain(tr('web:account.photo_unreadable'));
  });
});

it('a saved photo that does not load is the initial', async () => {
  await pick();
  await press(getButton(tr('web:account.crop_use')));
  const avatar = () => document.querySelector('[data-testid="profile-avatar"]')!;
  const photo = await waitFor(() => {
    const img = avatar().querySelector('img');
    if (!img) throw new Error('no photo');
    return img;
  });
  await act(async () => { photo.dispatchEvent(new Event('error')); });
  expect(avatar().textContent).toBe('A');
});
