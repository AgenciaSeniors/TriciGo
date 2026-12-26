import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { initOfflineQueue, setOnlineStatus, type QueuedMutation } from '@tricigo/api';
import { getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { OfflineBanner } from '@/components/OfflineBanner';

const notice = 'Sin conexión · reintentando';

// Load snapshots through the same queue subscription as a cold start.
// Only synthetic rows are restored, always offline and without handlers.
async function restore(...ids: string[]) {
  const rows: QueuedMutation[] = ids.map((id) => ({
    id, action: 'review.submit', timestamp: Date.now(), params: [], retries: 0,
  }));
  await AsyncStorage.clear();
  await AsyncStorage.setItem('@tricigo/offline-queue', JSON.stringify(rows));
  await act(async () => { await initOfflineQueue(AsyncStorage); });
}

function expectNoticeOnly() {
  const banner = document.querySelector('[aria-live="polite"]');
  expect(banner?.textContent).toContain(notice);
  expect(banner?.querySelector('[role="button"]')).toBeNull();
  expect(banner?.querySelector('[aria-expanded], [tabindex="0"]')).toBeNull();
}

beforeEach(() => setOnlineStatus(false));

afterEach(async () => {
  await restore();
  setOnlineStatus(true);
});

describe('rider offline notice', () => {
  it('offers no empty disclosure on an offline start', async () => {
    await renderScreen(OfflineBanner);
    expectNoticeOnly();
  });

  it('stays hidden online with no queued work', async () => {
    setOnlineStatus(true);
    await renderScreen(OfflineBanner);
    expect(document.querySelector('[aria-live="polite"]')).toBeNull();
  });

  it('offers an operable disclosure as soon as a row appears', async () => {
    await renderScreen(OfflineBanner);
    await restore('first');
    const header = getButton(/1 pendiente/);
    expect(header.getAttribute('aria-expanded')).toBe('false');
    await press(header);
    expect(header.getAttribute('aria-expanded')).toBe('true');
    expect(screenText()).toContain('Enviar reseña');
    await press(header);
    expect(header.getAttribute('aria-expanded')).toBe('false');
    expect(screenText()).not.toContain('Enviar reseña');
  });

  it('withdraws the control when the last row leaves an expanded list', async () => {
    await restore('first', 'second');
    await renderScreen(OfflineBanner);
    await press(getButton(/2 pendientes/));
    await restore('second');
    expect(getButton(/1 pendiente/)).toBeTruthy();
    expect(screenText()).toContain('Enviar reseña');
    await restore();
    expect(screenText()).not.toContain('Enviar reseña');
    expectNoticeOnly();
  });

  it('starts a new batch collapsed after the previous one emptied', async () => {
    await restore('earlier');
    await renderScreen(OfflineBanner);
    await press(getButton(/1 pendiente/));
    await restore();
    await restore('later');
    expect(screenText()).not.toContain('Enviar reseña');
    expect(getButton(/1 pendiente/).getAttribute('aria-expanded')).toBe('false');
  });
});
