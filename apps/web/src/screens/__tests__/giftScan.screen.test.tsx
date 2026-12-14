// ============================================================
// Scanning a gift QR on the web (TG-18, point 5).
//
// The web showed the gift QR but could not read one. Now, as in the app
// (GiftQrScanner + wallet/gift.tsx):
// - the gift page offers "Escanear QR", a full page load of /wallet/gift/scan
//   (the only page whose Permissions-Policy allows the camera);
// - the scanner opens the camera, reads the QR and goes back to the gift page
//   with ?code=, which resolves the recipient and opens the amount step;
// - a QR that is not a TriciGo gift is reported and the camera keeps reading;
// - without permission, without a camera or without a QR reader, the page says
//   why and offers typing the code; an unknown code and one's own code are
//   answered on the gift page, as in the app.
//
// The camera (navigator.mediaDevices) and the QR reader (lib/qrDetector) are
// replaced at the boundary: jsdom has neither. The page, @tricigo/api behind
// the fake backend and the translations run for real.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

// waitFor gives up after 5 s; the test must outlive it, so a screen that never
// shows what a test waits for fails that test with its message instead of
// timing out and leaving its wait running into the next test.
vi.setConfig({ testTimeout: 15_000 });

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  search: '',
  // Next returns the same object while the URL stays the same; the gift page's
  // ?code= effect depends on it.
  params: new Map<string, URLSearchParams>(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => {
    let params = navigation.params.get(navigation.search);
    if (!params) {
      params = new URLSearchParams(navigation.search);
      navigation.params.set(navigation.search, params);
    }
    return params;
  },
  usePathname: () => '/wallet/gift',
}));

// A next/link is marked, so a test can tell it from a plain <a>: only a plain
// <a> loads the page again, which the camera policy needs.
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href} data-next-link="">
      {children}
    </a>
  ),
}));

const auth = vi.hoisted(() => ({ state: { user: null as unknown, isAuthenticated: false, isLoading: false } }));

vi.mock('@/app/providers', () => ({
  useAuth: () => ({ ...auth.state, signOut: async () => undefined }),
}));

const reader = vi.hoisted(() => ({
  /** What each read of the video returns, in order; [] once they run out. */
  frames: [] as string[][],
  available: true,
  reads: 0,
}));

vi.mock('@/lib/qrDetector', () => ({
  createQrDetector: vi.fn(async () =>
    reader.available
      ? {
          detect: async () => {
            reader.reads += 1;
            return reader.frames.shift() ?? [];
          },
        }
      : null,
  ),
}));

const nav = vi.hoisted(() => ({ hardNavigate: vi.fn() }));
vi.mock('@/lib/hardNavigate', () => nav);

import GiftPage from '@/app/wallet/gift/page';
import GiftScanPage from '@/app/wallet/gift/scan/page';

const RIDER = { id: '6f0c2a91-4d7e-4b52-9a3c-1e2f3a4b5c60', phone: '+5355550170' };
const FRIEND = { id: '0b8e4d2c-7a61-4f39-8c25-9d1e0f2a3b47', full_name: 'Yanelis Pérez' };

const SCAN_LINK = tr('gift.scan_qr');
const HINT = tr('gift.scan_hint', { ns: 'web' });
const TYPE_CODE = tr('gift.scan_type_code', { ns: 'web' });

let backend: FakeSupabase;
let getUserMedia: ReturnType<typeof vi.fn>;
let stopTrack: ReturnType<typeof vi.fn>;

function cameraError(name: string) {
  return Object.assign(new Error(name), { name });
}

function installCamera(present = true) {
  stopTrack = vi.fn();
  getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] }));
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: present ? { getUserMedia } : undefined,
  });
}

function signedIn() {
  auth.state = { user: RIDER, isAuthenticated: true, isLoading: false };
}

/** The plain or next/link anchor whose text is `text`. */
function link(text: string): HTMLAnchorElement {
  const hits = Array.from(document.body.querySelectorAll('a')).filter((a) => a.textContent?.trim() === text);
  if (hits.length !== 1) throw new Error(`Expected one link «${text}», found ${hits.length}. Screen: «${screenText()}»`);
  return hits[0]!;
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  // Recipient lookup and scanning are available only with a positive balance (TG-111).
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ balance: 1500, held_balance: 0 }]));
  backend.onPath('/rest/v1/rpc/get_or_create_referral_code', () => json('MYCODE01'));
  backend.onPath('/rest/v1/rpc/find_user_by_gift_code', (req) => {
    const code = (req.body as { p_code?: string } | null)?.p_code;
    if (code === 'ABC12345') return json([FRIEND]);
    if (code === 'MYCODE01') return json([{ id: RIDER.id, full_name: 'Yo' }]);
    return json([]);
  });
  await backend.signIn(RIDER);
  signedIn();
  navigation.search = '';
  reader.frames = [];
  reader.available = true;
  reader.reads = 0;
  installCamera();
  // jsdom has no media pipeline: the video plays at once and has a frame.
  HTMLMediaElement.prototype.play = vi.fn(async () => undefined);
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { configurable: true, get: () => 4 });
});

describe('the gift page offers the scanner', () => {
  it('with a plain link to /wallet/gift/scan, so the scanner gets its own camera policy', async () => {
    await renderScreen(GiftPage);
    const scan = await waitFor(() => link(SCAN_LINK));
    expect(scan.getAttribute('href')).toBe('/wallet/gift/scan');
    expect(scan.hasAttribute('data-next-link')).toBe(false);
  });

  it('not where the browser cannot open a camera', async () => {
    installCamera(false);
    await renderScreen(GiftPage);
    await waitFor(() => getButton(tr('gift.search')));
    expect(screenText()).not.toContain(SCAN_LINK);
  });
});

describe('the scanner', () => {
  it('reads the app QR and goes back to the gift page with the code, closing the camera', async () => {
    reader.frames = [['tricigo://gift/ABC12345']];
    await renderScreen(GiftScanPage);

    await waitFor(() => expect(nav.hardNavigate).toHaveBeenCalledWith('/wallet/gift?code=ABC12345'));
    expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    expect(stopTrack).toHaveBeenCalled();
    expect(navigation.router.push).not.toHaveBeenCalled();
    expect(navigation.router.replace).not.toHaveBeenCalled();
  });

  it('reads the web QR too', async () => {
    reader.frames = [['https://tricigo.com/gift/abc12345']];
    await renderScreen(GiftScanPage);
    await waitFor(() => expect(nav.hardNavigate).toHaveBeenCalledWith('/wallet/gift?code=ABC12345'));
  });

  it('says so when the QR is not a TriciGo gift, and keeps reading', async () => {
    reader.frames = [['https://example.com/pagar?monto=500'], [], [], ['tricigo://gift/ABC12345']];
    await renderScreen(GiftScanPage);

    await waitFor(() => expect(screenText()).toContain(tr('gift.scan_not_gift', { ns: 'web' })));
    expect(screenText()).toContain(HINT);
    expect(nav.hardNavigate).not.toHaveBeenCalled();

    await waitFor(() => expect(nav.hardNavigate).toHaveBeenCalledWith('/wallet/gift?code=ABC12345'));
    expect(reader.reads).toBeGreaterThanOrEqual(4);
  });

  it('without permission, says how to allow it, and can try again or type the code', async () => {
    getUserMedia.mockRejectedValueOnce(cameraError('NotAllowedError'));
    await renderScreen(GiftScanPage);

    await waitFor(() => expect(screenText()).toContain(tr('gift.scan_denied', { ns: 'web' })));
    const typeCode = link(TYPE_CODE);
    expect(typeCode.getAttribute('href')).toBe('/wallet/gift');
    expect(typeCode.hasAttribute('data-next-link')).toBe(false);

    await press(getButton(tr('gift.scan_retry', { ns: 'web' })));
    await waitFor(() => expect(screenText()).toContain(HINT));
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });

  // Round 1 of the cross-review (B1): after a refusal the camera view was gone,
  // and "Intentar de nuevo" asked for the camera before React put it back. A
  // camera that answered at once was attached to nothing, stopped, and the page
  // stayed on "Abriendo la cámara…". A real tap commits the re-render in a later
  // task while the reader and the camera answer in microtasks, so this taps
  // without act(), which would commit first and hide the race.
  it('after a refusal, tries again and reads even when the camera answers at once', async () => {
    getUserMedia.mockRejectedValueOnce(cameraError('SecurityError'));
    reader.frames = [['tricigo://gift/ABC12345']];
    await renderScreen(GiftScanPage);
    await waitFor(() => expect(screenText()).toContain(tr('gift.scan_denied', { ns: 'web' })));

    getButton(tr('gift.scan_retry', { ns: 'web' })).click();

    await waitFor(() => expect(nav.hardNavigate).toHaveBeenCalledWith('/wallet/gift?code=ABC12345'));
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    // The second stream reached the video and was stopped once, after the read.
    expect((document.querySelector('video') as HTMLVideoElement & { srcObject: unknown }).srcObject).not.toBeNull();
    expect(stopTrack).toHaveBeenCalledTimes(1);
  });

  // The case round 2 asked for outside the retry: leaving the page while the
  // camera is still opening. The stream that arrives afterwards is stopped and
  // nothing is read or opened.
  it('stops a camera that opens after the page is gone, and reads nothing', async () => {
    reader.frames = [['tricigo://gift/ABC12345']];
    let grant: (stream: unknown) => void = () => undefined;
    getUserMedia.mockImplementationOnce(() => new Promise((resolve) => { grant = resolve; }));
    const screen = await renderScreen(GiftScanPage);
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));

    await screen.unmount();
    grant({ getTracks: () => [{ stop: stopTrack }] });
    await new Promise((resolve) => setTimeout(resolve, 600));

    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(reader.reads).toBe(0);
    expect(nav.hardNavigate).not.toHaveBeenCalled();
  });

  it('without a camera, says so', async () => {
    getUserMedia.mockRejectedValueOnce(cameraError('NotFoundError'));
    await renderScreen(GiftScanPage);
    await waitFor(() => expect(screenText()).toContain(tr('gift.scan_no_camera', { ns: 'web' })));
    expect(link(TYPE_CODE).getAttribute('href')).toBe('/wallet/gift');
  });

  it('with the camera busy, says so and offers trying again', async () => {
    getUserMedia.mockRejectedValueOnce(cameraError('NotReadableError'));
    await renderScreen(GiftScanPage);
    await waitFor(() => expect(screenText()).toContain(tr('gift.scan_camera_error', { ns: 'web' })));
    getButton(tr('gift.scan_retry', { ns: 'web' }));
  });

  it('in a browser without camera access, offers typing the code without asking for anything', async () => {
    installCamera(false);
    await renderScreen(GiftScanPage);
    await waitFor(() => expect(screenText()).toContain(tr('gift.scan_unsupported', { ns: 'web' })));
    expect(screenText()).not.toContain(tr('gift.scan_retry', { ns: 'web' }));
    expect(link(TYPE_CODE).getAttribute('href')).toBe('/wallet/gift');
  });

  it('in a browser that cannot read QR codes, does not ask for the camera', async () => {
    reader.available = false;
    await renderScreen(GiftScanPage);
    await waitFor(() => expect(screenText()).toContain(tr('gift.scan_unsupported', { ns: 'web' })));
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('without a session, sends to the login and never opens the camera', async () => {
    auth.state = { user: null, isAuthenticated: false, isLoading: false };
    await renderScreen(GiftScanPage);
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/login?return=/wallet/gift'));
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('leaves through a plain link, so the camera policy does not follow', async () => {
    await renderScreen(GiftScanPage);
    await waitFor(() => expect(screenText()).toContain(HINT));
    const back = link(`← ${tr('back')}`);
    expect(back.getAttribute('href')).toBe('/wallet/gift');
    expect(back.hasAttribute('data-next-link')).toBe(false);
  });
});

describe('the gift page after a scan', () => {
  it('opens the amount step for the friend of the code', async () => {
    navigation.search = 'code=ABC12345';
    await renderScreen(GiftPage);
    await waitFor(() => expect(screenText()).toContain(FRIEND.full_name));
    expect(screenText()).toContain(tr('gift.sending_to'));
    getField(tr('gift.amount'));
  });

  it('says so when no one has that code', async () => {
    navigation.search = 'code=ZZZ99999';
    await renderScreen(GiftPage);
    await waitFor(() => expect(screenText()).toContain(tr('gift.recipient_not_found')));
    expect(screenText()).not.toContain(tr('gift.sending_to'));
  });

  it('does not let one send a gift to oneself', async () => {
    navigation.search = 'code=MYCODE01';
    await renderScreen(GiftPage);
    await waitFor(() => expect(screenText()).toContain(tr('gift.cannot_self')));
    expect(screenText()).not.toContain(tr('gift.sending_to'));
  });

  it('still lets one type the code instead', async () => {
    await renderScreen(GiftPage);
    const field = await waitFor(() => getField(tr('gift.code_placeholder')));
    await typeInto(field, 'abc12345');
    await press(getButton(tr('gift.search')));
    await waitFor(() => expect(screenText()).toContain(FRIEND.full_name));
  });
});
