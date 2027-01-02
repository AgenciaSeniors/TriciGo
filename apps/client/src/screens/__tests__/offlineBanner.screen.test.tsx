// ============================================================
// TG-91: the "Sin conexión" banner was drawn at the very top and covered the
// phone's clock. It now starts below the status bar (the top safe-area inset).
// ============================================================
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { setOnlineStatus } from '@tricigo/api';
import { OfflineBanner } from '@/components/OfflineBanner';

// A phone with a 47 pt status bar.
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, right: 0, bottom: 0, left: 0 }),
}));

afterEach(() => setOnlineStatus(true));

describe('TG-91: the offline banner', () => {
  it('says there is no connection, below the status bar', async () => {
    setOnlineStatus(false);
    await renderScreen(OfflineBanner);

    // The banner polls the connection every 2 s.
    await waitFor(() => expect(screenText()).toContain('Sin conexión'), 5000);
    const banner = document.querySelector('[aria-live="polite"]') as HTMLElement;
    expect(banner).not.toBeNull();
    expect(banner.style.paddingTop).toBe('47px');
  }, 30000);
});
