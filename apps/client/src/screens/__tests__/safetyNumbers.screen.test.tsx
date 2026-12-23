import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Linking } from 'react-native';
import Toast from 'react-native-toast-message';
import { i18n } from '@tricigo/i18n';
import { getButton, getByText, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { tr } from '@tricigo/screen-test/i18n';
import { setThemeMode, themeStore } from '@/stores/theme.store';
import SafetyCenterScreen from '../../../app/profile/safety';
import TrustedContactsScreen from '../../../app/profile/trusted-contacts';
import { contrast } from './colour';

// TG-116 defines the destinations. Keep them independent of the callbacks
// and the translations so a wrong number in either place breaks the test.
const services = [
  { number: '106', es: 'Policía', en: 'Police', pt: 'Polícia' },
  { number: '104', es: 'Ambulancia', en: 'Ambulance', pt: 'Ambulância' },
  { number: '105', es: 'Bomberos', en: 'Fire brigade', pt: 'Bombeiros' },
];
const historyPath = '/rest/v1/incident_reports';

afterEach(() => vi.restoreAllMocks());

describe.each(['es', 'en', 'pt'] as const)('passenger Safety Center in %s', (language) => {
  it.each(['empty', 'unavailable'])('keeps the three emergency buttons usable with %s history', async (history) => {
    const openURL = vi.spyOn(Linking, 'openURL').mockResolvedValue(true);
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (request) => emptyRestResponse(request));
    backend.onPath(historyPath, () => history === 'empty'
      ? json([])
      : json({ message: 'History unavailable' }, { status: 500 }));
    useAuthStore.setState({
      user: { id: '22222222-2222-4222-8222-222222222222', role: 'customer', full_name: 'QA' } as never,
      isAuthenticated: true,
      isLoading: false,
    });
    await i18n.changeLanguage(language);
    await renderScreen(SafetyCenterScreen);

    await waitFor(() => expect(getButton(/106/)).toBeDefined());
    expect(backend.requests.some(({ path, method }) => path.split('?')[0] === historyPath && method === 'GET')).toBe(true);
    if (history === 'unavailable') {
      expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({
        type: 'error',
        text1: i18n.t('errors.safety_load_failed', { ns: 'common' }),
      }));
    } else {
      expect(Toast.show).not.toHaveBeenCalled();
    }
    expect(openURL).not.toHaveBeenCalled();
    const reads = backend.requests.length;
    for (const [index, service] of services.entries()) {
      const label = service[language] + ' · ' + service.number;
      const button = getButton(label);
      expect(button.textContent).toContain(label);
      await press(button);
      expect(openURL).toHaveBeenCalledTimes(index + 1);
      expect(openURL).toHaveBeenLastCalledWith('tel:' + service.number);
      expect(backend.requests).toHaveLength(reads);
    }
  });
});

// Seen on the emulator (P11): white on the red of errors was 3.8:1.
describe.each(['light', 'dark'] as const)('the red of an emergency in the %s theme', (mode) => {
  const initial = themeStore.getState().mode;
  afterEach(() => setThemeMode(initial));
  const user = { id: '22222222-2222-4222-8222-222222222222', role: 'customer', full_name: 'QA' } as never;
  /** White on what this element paints itself: with nothing painted there is nothing to measure. */
  const underWhite = (el: Element) => {
    const { backgroundColor } = getComputedStyle(el);
    expect(backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
    return contrast('#FFFFFF', backgroundColor);
  };

  it('is readable under the three numbers', async () => {
    setThemeMode(mode);
    installFakeSupabase().onPath('/rest/v1/', (request) => emptyRestResponse(request));
    useAuthStore.setState({ user, isAuthenticated: true, isLoading: false });
    await renderScreen(SafetyCenterScreen);
    for (const { number } of services) {
      const button = getButton(new RegExp(number));
      const colour = () => getComputedStyle(button).backgroundColor;
      const atRest = colour();
      expect(underWhite(button)).toBeGreaterThanOrEqual(4.5);
      // And the touch shows.
      await act(async () => { button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, buttons: 1 })); });
      await waitFor(() => expect(colour()).not.toBe(atRest));
      expect(underWhite(button)).toBeGreaterThanOrEqual(4.5);
      await act(async () => { button.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 })); });
      await waitFor(() => expect(colour()).toBe(atRest));
    }
  });

  it('is readable under the badge of an emergency contact', async () => {
    setThemeMode(mode);
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (request) => emptyRestResponse(request));
    backend.onPath('/rest/v1/trusted_contacts', () => json([
      { id: 'c1', user_id: '22222222-2222-4222-8222-222222222222', name: 'Luz', phone: '+5355550101', relationship: '', auto_share: false, is_emergency: true },
    ]));
    useAuthStore.setState({ user, isAuthenticated: true, isLoading: false });
    await renderScreen(TrustedContactsScreen);
    const badge = await waitFor(() => getByText(tr('trusted_contacts.emergency_badge')));
    expect(underWhite(badge.parentElement!)).toBeGreaterThanOrEqual(4.5);
  });
});
