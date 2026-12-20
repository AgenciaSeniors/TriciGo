// TG-18 point 3. Compare the outgoing web message with the rider app's
// RideActiveView.handleShareDeliveryOtp, independently of the web copy.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getButton, isDisabled, press, renderScreen } from '@tricigo/screen-test/dom';
import { buildShareUrl } from '@tricigo/utils/shareRide';
import { DeliveryShareButton } from '@/app/track/[id]/DeliveryShareButton';

const delivery = { shareToken: 'example-delivery', otp: '4821' };
const url = buildShareUrl(delivery.shareToken);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each(['es', 'en', 'pt'])('delivery sharing in %s', (lng) => {
  it.each(['sheet', 'clipboard'])('sends the rider message once via the %s', async (channel) => {
    await i18n.changeLanguage(lng);
    const share = vi.fn(async (_data: ShareData) => {});
    const writeText = vi.fn(async (_text: string) => {});
    const onShared = vi.fn();
    vi.stubGlobal('navigator', {
      share: channel === 'sheet' ? share : undefined,
      clipboard: { writeText },
    });
    await renderScreen(DeliveryShareButton, { ...delivery, onShared });
    await press(getButton(i18n.t('track.delivery_share_link_and_code', { ns: 'web', lng })));

    const expected = i18n.t('delivery.otp_share_message', {
      ns: 'rider', lng, fallbackLng: [], url, otp: delivery.otp,
    });
    expect(expected).toContain(url);
    expect(expected).toContain(delivery.otp);
    if (channel === 'sheet') {
      expect(share).toHaveBeenCalledExactlyOnceWith({ title: 'TriciGo', text: expected });
      expect(writeText).not.toHaveBeenCalled();
    } else {
      expect(writeText).toHaveBeenCalledExactlyOnceWith(expected);
    }
    expect(onShared).toHaveBeenCalledTimes(1);
  });
});

it('ignores a second tap during sharing and lets the rider retry after canceling', async () => {
  let cancel!: () => void;
  const share = vi.fn(async () => {}).mockImplementationOnce(() => new Promise<void>((_, reject) => {
    // jsdom's DOMException is outside the Error chain. Match a browser's AbortError.
    cancel = () => reject(Object.assign(new Error('Canceled'), { name: 'AbortError' }));
  }));
  const writeText = vi.fn();
  const onShared = vi.fn();
  vi.stubGlobal('navigator', { share, clipboard: { writeText } });
  await renderScreen(DeliveryShareButton, { ...delivery, onShared });
  const button = getButton(i18n.t('track.delivery_share_link_and_code', { ns: 'web' }));

  await press(button);
  await press(button);
  expect(share).toHaveBeenCalledTimes(1);
  expect(isDisabled(button)).toBe(true);
  await act(async () => { cancel(); });
  expect(isDisabled(button)).toBe(false);
  expect(writeText).not.toHaveBeenCalled();
  expect(onShared).not.toHaveBeenCalled();

  await press(button);
  expect(share).toHaveBeenCalledTimes(2);
  expect(onShared).toHaveBeenCalledTimes(1);
  expect(writeText).not.toHaveBeenCalled();
});
