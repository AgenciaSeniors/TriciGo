// ============================================================
// The offline banner in the app's language. It named the queued action and its
// age with helpers that only knew Spanish (and English): in English the banner
// read "Syncing 1/1: Cancelar viaje..." and "hace 5 min" (follow-up of TG-92).
// The passenger app has its own copy of the banner; the driver's has the same
// test. The action here is the driver's, which the helpers did not list.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { OfflineBanner } from '@/components/OfflineBanner';

const queue = vi.hoisted(() => ({ queuedAt: 0 }));

vi.mock('@tricigo/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tricigo/api')>()),
  getOnlineStatus: () => true,
  onQueueChange: (listener: (q: unknown[], s: unknown) => void) => {
    listener(
      [{ id: 'm1', action: 'ride.complete', payload: {}, timestamp: queue.queuedAt, retries: 0 }],
      { isProcessing: true, currentAction: 'ride.complete', currentIndex: 1, total: 1 },
    );
    return () => {};
  },
}));

beforeEach(() => {
  queue.queuedAt = Date.now() - 5 * 60_000;
});

describe.each([
  { lng: 'es', syncing: 'Sincronizando 1/1: Finalizar viaje...', action: 'Finalizar viaje', ago: 'hace 5 min' },
  { lng: 'en', syncing: 'Syncing 1/1: Finish ride...', action: 'Finish ride', ago: '5 min ago' },
  { lng: 'pt', syncing: 'Sincronizando 1/1: Finalizar viagem...', action: 'Finalizar viagem', ago: 'há 5 min' },
])('the offline banner in $lng', ({ lng, syncing, action, ago }) => {
  it('names the queued action and its age in that language', async () => {
    await i18n.changeLanguage(lng);
    await renderScreen(OfflineBanner);
    expect(screenText()).toContain(syncing);
    await press(document.querySelector('[role="button"]') ?? document.querySelector('[tabindex]')!);
    expect(screenText()).toContain(action);
    expect(screenText()).toContain(ago);
    expect(screenText()).not.toContain('ride.complete');
  });
});
