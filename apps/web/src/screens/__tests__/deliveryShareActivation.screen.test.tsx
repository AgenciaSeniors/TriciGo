// ============================================================
// TG-18: one delivery message per tap of the sender (/track/[id]).
//
// A double tap sent the tracking link and the code twice: the button is disabled while the browser
// works, and a share sheet or a clipboard that answers in a few milliseconds was done before the
// second tap (87 to 162 ms later, docs/qa/tg18/share-activation.csv).
//
// The real button, with a clock the test moves.
// ============================================================

import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, getButton, isDisabled, queryAllButtons, renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { buildShareUrl } from '@tricigo/utils/shareRide';
import { DeliveryShareButton } from '@/app/track/[id]/DeliveryShareButton';
import { SHARE_REPEAT_MS } from '@/lib/useShareAction';

const web = (key: string, vars?: Record<string, unknown>) => tr(key, { ns: 'web', ...vars });
const SHARE = web('track.delivery_share_link_and_code');
const COPIED = web('track.delivery_share_copied');

const ONE = { shareToken: 'delivery-one', otp: '4821' };
const TWO = { shareToken: 'delivery-two', otp: '7350' };
const messageOf = ({ shareToken, otp }: typeof ONE) => web('track.delivery_share_message', { url: buildShareUrl(shareToken), otp });

const share = vi.fn<(data: ShareData) => Promise<void>>();
const writeText = vi.fn<(text: string) => Promise<void>>();
const onShared = vi.fn();

function browser(channel: string) {
  vi.stubGlobal('navigator', { share: channel === 'sheet' ? share : undefined, clipboard: { writeText } });
}

/** What the browser was asked to send, by either way. */
const sent = () => [...share.mock.calls.map(([data]) => data.text), ...writeText.mock.calls.map(([text]) => text)];

const button = () => queryAllButtons(SHARE)[0] ?? queryAllButtons(COPIED)[0]!;
async function tap() {
  await act(async () => { button().click(); });
}

const failure = (name: string) => Promise.reject(new DOMException(name, name));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
  vi.clearAllMocks();
  share.mockResolvedValue(undefined);
  writeText.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe.each(['sheet', 'clipboard'])('a double tap, by the %s', (channel) => {
  beforeEach(() => browser(channel));

  it('in the same instant sends one message', async () => {
    await renderScreen(DeliveryShareButton, { ...ONE, onShared });
    await act(async () => { button().click(); button().click(); });
    expect(sent()).toEqual([messageOf(ONE)]);
    expect(onShared).toHaveBeenCalledTimes(1);
  });

  it.each([87, 150, SHARE_REPEAT_MS - 1])('%i ms later sends one message', async (ms) => {
    await renderScreen(DeliveryShareButton, { ...ONE, onShared });
    await tap();
    await advance(ms);
    await tap();
    expect(sent()).toEqual([messageOf(ONE)]);
    expect(onShared).toHaveBeenCalledTimes(1);
  });

  it(`${SHARE_REPEAT_MS} ms later is a new decision: it sends again`, async () => {
    await renderScreen(DeliveryShareButton, { ...ONE, onShared });
    await tap();
    await advance(SHARE_REPEAT_MS);
    await tap();
    expect(sent()).toHaveLength(2);
    expect(onShared).toHaveBeenCalledTimes(2);
  });

  it('while the browser still works, however long it takes, sends one message', async () => {
    let done!: () => void;
    (channel === 'sheet' ? share : writeText).mockImplementationOnce(() => new Promise<void>((resolve) => { done = resolve; }));
    await renderScreen(DeliveryShareButton, { ...ONE, onShared });
    await tap();
    await advance(SHARE_REPEAT_MS * 4);
    expect(isDisabled(button())).toBe(true);
    await tap();
    await act(async () => { done(); });
    expect(sent()).toEqual([messageOf(ONE)]);
    expect(onShared).toHaveBeenCalledTimes(1);
    expect(isDisabled(button())).toBe(false);
  });
});

describe('a share that did not go out', () => {
  it('a sheet that was closed can be opened again at once', async () => {
    browser('sheet');
    share.mockImplementationOnce(() => failure('AbortError'));
    await renderScreen(DeliveryShareButton, { ...ONE, onShared });
    await tap();
    expect(onShared).not.toHaveBeenCalled();
    await tap();
    expect(share).toHaveBeenCalledTimes(2);
    expect(writeText).not.toHaveBeenCalled();
    expect(onShared).toHaveBeenCalledTimes(1);
  });

  it('a clipboard that refused can be tried again at once', async () => {
    browser('clipboard');
    writeText.mockImplementationOnce(() => failure('NotAllowedError'));
    await renderScreen(DeliveryShareButton, { ...ONE, onShared });
    await tap();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(web('track.delivery_share_failed'));
    await tap();
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(onShared).toHaveBeenCalledTimes(1);
  });
});

describe('the button shows another delivery', () => {
  let show!: (next: typeof ONE) => void;
  const shared = { one: vi.fn(), two: vi.fn() };
  function Track() {
    const [delivery, setDelivery] = useState(ONE);
    show = setDelivery;
    return <DeliveryShareButton {...delivery} onShared={delivery === ONE ? shared.one : shared.two} />;
  }

  it('it starts clean: not "copiado", and its own message goes out at once', async () => {
    browser('clipboard');
    await renderScreen(Track);
    await tap();
    getButton(COPIED);

    await act(async () => { show(TWO); });
    getButton(SHARE);
    await tap();
    expect(sent()).toEqual([messageOf(ONE), messageOf(TWO)]);
  });

  it.each([
    ['went out', () => undefined],
    ['failed', () => { throw new DOMException('no', 'NotAllowedError'); }],
  ])('an earlier share that %s late changes nothing of it', async (_what, end) => {
    browser('clipboard');
    let finish!: () => void;
    let finishTwo!: () => void;
    writeText.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }).then(end));
    writeText.mockImplementationOnce(() => new Promise<void>((resolve) => { finishTwo = resolve; }));
    await renderScreen(Track);
    await tap();
    await act(async () => { show(TWO); });
    expect(isDisabled(getButton(SHARE))).toBe(false);
    await tap(); // the second delivery, still on its way

    await act(async () => { finish(); });
    expect(isDisabled(getButton(SHARE))).toBe(true);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(shared.two).not.toHaveBeenCalled();
    await tap();
    expect(writeText).toHaveBeenCalledTimes(2);

    await act(async () => { finishTwo(); });
    getButton(COPIED);
    expect(shared.two).toHaveBeenCalledTimes(1);
  });
});

it('"copiado" goes away after three seconds, and a repeat does not make it last longer', async () => {
  browser('clipboard');
  await renderScreen(DeliveryShareButton, { ...ONE, onShared });
  await tap();
  await advance(200);
  await tap();
  await advance(2_700);
  getButton(COPIED);
  await advance(150);
  getButton(SHARE);
});

it('leaving the page with a share on its way says nothing afterwards', async () => {
  browser('clipboard');
  const problems = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  let finish!: () => void;
  writeText.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
  const screen = await renderScreen(DeliveryShareButton, { ...ONE, onShared });
  await tap();
  await screen.unmount();
  await act(async () => { finish(); });
  expect(problems).not.toHaveBeenCalled();
  problems.mockRestore();
});
