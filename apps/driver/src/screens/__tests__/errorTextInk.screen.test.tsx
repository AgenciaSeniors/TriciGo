// ============================================================
// TG-100: error texts read at 4.5:1 or more in both themes, on the surface
// they really sit on. Measured with what NativeWind paints (support/nativewindColors).
//
// <Text color="error"> follows the theme (text-error-dark, dark:text-error-on-dark).
// The login, code and onboarding screens are Screen bg="dark" in either theme,
// so their errors keep the light red; the failed ticket message sits on a
// white bar in either theme, so it keeps the dark red, and so do the errors of
// the two always-white cards of Regalar.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert } from 'react-native';
import { act } from 'react';
import * as ImagePicker from 'expo-image-picker';
import { colors } from '@tricigo/theme';
import { getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useOnboardingStore } from '@/stores/onboarding.store';
import LoginScreen from '../../../app/(auth)/login';
import DocumentsScreen from '../../../app/onboarding/documents';
import ReviewScreen from '../../../app/onboarding/review';
import TicketDetailScreen from '../../../app/profile/ticket-detail';
import GiftScreen from '../../../app/wallet/gift';
import {
  allClasses,
  backgroundBehind,
  compileNativewind,
  contrast,
  hex,
  over,
  parseColor,
  textColor,
  type Scheme,
} from './support/nativewindColors';

const theme = vi.hoisted(() => ({ scheme: 'light' as 'light' | 'dark' }));

vi.mock('react-native', async (importOriginal) => ({
  ...(await import('./support/nativewindColors')).classNameRecorder(await importOriginal<Record<string, unknown>>()),
  useColorScheme: () => theme.scheme,
}));

vi.mock('@/components/GiftQrScanner', () => ({ GiftQrScanner: () => null }));

vi.mock('nativewind', () => ({
  useColorScheme: () => ({ colorScheme: theme.scheme, setColorScheme: () => undefined, toggleColorScheme: () => undefined }),
  cssInterop: <T,>(component: T) => component,
  remapProps: <T,>(component: T) => component,
  vars: (v: Record<string, string>) => v,
}));

const SCREEN_DARK = parseColor('#0d0d1a')!;
const WHITE = parseColor('#FFFFFF')!;
const SCHEMES: Scheme[] = ['light', 'dark'];

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
});

/** The element whose own text is `text`, its ink, and the contrast over what is behind it. */
async function measure(text: string, scheme: Scheme, page: typeof WHITE) {
  const el = getByText(text);
  const nw = await compileNativewind(allClasses(document.body));
  const ink = textColor(el, nw, scheme);
  if (!ink) throw new Error(`«${text}» has no color`);
  const bg = backgroundBehind(el, nw, scheme, page);
  const shown = over(ink.color, bg);
  return { ink: hex(shown), ratio: contrast(shown, bg), why: `${hex(shown)} (${ink.from}) on ${hex(bg)}` };
}

describe.each(SCHEMES)('error texts in the %s theme (TG-100)', { timeout: 30_000 }, (scheme) => {
  beforeEach(() => {
    theme.scheme = scheme;
  });

  it('driver login: a failed send reads on the always-dark screen', async () => {
    backend.onFunction('send-sms-otp', () => new Response('{"error":"boom"}', { status: 500 }));
    await renderScreen(LoginScreen);
    await typeInto(getField('Número de teléfono'), '50000001');
    await press(getButton('Enviar código'));
    await waitFor(() => expect(screenText()).toContain(tr('errors.generic')));

    const m = await measure(tr('errors.generic'), scheme, SCREEN_DARK);
    expect(m.ink, m.why).toBe(hex(parseColor('#FCA5A5')!));
    expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
  });

  it('driver onboarding documents: a failed photo reads on the always-dark screen', async () => {
    backend.onPath('/rest/v1/driver_documents', (req) => emptyRestResponse(req));
    useOnboardingStore.getState().reset();
    useOnboardingStore.setState({ driverProfileId: 'profile-1' });
    useAuthStore.getState().setUser({ id: 'user-1', full_name: 'Ana Pérez' } as never);
    vi.mocked(ImagePicker.launchImageLibraryAsync).mockImplementationOnce(() =>
      Promise.reject(new Error('Failed to parse PhotoPicker result')),
    );
    await renderScreen(DocumentsScreen);
    await press(getButton(tr('onboarding.national_id', { ns: 'driver' })));
    for (const label of [tr('onboarding.upload_photo', { ns: 'driver' }), tr('onboarding.pick_from_gallery', { ns: 'driver' })]) {
      const button = vi.mocked(Alert.alert).mock.calls.at(-1)?.[2]?.find((item) => item.text === label);
      await act(async () => { void button!.onPress!(); });
    }
    const message = tr('errors.photo_picker_failed');
    await waitFor(() => expect(screenText()).toContain(message), 2000);

    const m = await measure(message, scheme, SCREEN_DARK);
    expect(m.ink, m.why).toBe(hex(parseColor('#FCA5A5')!));
    expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
  });

  it('driver onboarding review: a failed submission reads on the always-dark screen', async () => {
    const user = { id: '22222222-2222-4222-8222-222222222222', email: 'conductor@example.com', full_name: 'Juan Pérez', phone: '+5355550100', role: 'customer' };
    backend.onPath('/rest/v1/', (req) =>
      req.method === 'GET' ? json([]) : json({ code: 'XX000', message: 'boom' }, { status: 500 }));
    useAuthStore.getState().setUser(user as never);
    await backend.signIn({ id: user.id });
    const draft = useOnboardingStore.getState();
    draft.reset();
    draft.setPersonalInfo({
      full_name: 'Juan Pérez', phone: '+5355550100', email: 'conductor@example.com', identity_number: '00010100000',
      province: 'la_habana', municipality: 'playa', address: 'Calle 23 e/ L y M', has_criminal_record: false, criminal_record_details: '',
    });
    draft.setVehicle({ type: 'triciclo', make: 'Minerva', model: 'M1', year: '2020', color: 'Rojo', plate_number: 'T123456', capacity: '4' } as never);
    for (const doc of useOnboardingStore.getState().documents) useOnboardingStore.getState().setDocumentUploaded(doc.document_type);
    useOnboardingStore.getState().setDriverProfileId('dp-1');
    useDriverStore.getState().setProfile({ id: 'dp-1', user_id: user.id, status: 'pending_verification' } as never);
    await renderScreen(ReviewScreen);
    const terms = tr('onboarding.accept_terms', { ns: 'driver' });
    await press(document.querySelector<HTMLElement>(`[role="checkbox"][aria-label="${terms}"]`)!);
    await press(getButton(tr('onboarding.submit', { ns: 'driver' })));
    await waitFor(() => expect(screenText()).toContain(tr('errors.generic', { ns: 'driver' })));

    const m = await measure(tr('errors.generic', { ns: 'driver' }), scheme, SCREEN_DARK);
    expect(m.ink, m.why).toBe(hex(parseColor('#FCA5A5')!));
    expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
  });

  it('driver gift: the balance and the code that did not load read on their always-white cards', async () => {
    const user = { id: '11111111-1111-4111-8111-111111111111', full_name: 'Conductor Prueba', role: 'driver', is_active: true };
    const boom = () => json({ message: 'boom' }, { status: 500 });
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/wallet_accounts', boom);
    backend.onPath('/rest/v1/rpc/get_or_create_referral_code', boom);
    useAuthStore.getState().setUser(user as never);
    await backend.signIn(user);
    await renderScreen(GiftScreen);
    for (const key of ['gift.balance_load_error', 'gift.code_load_error']) {
      await waitFor(() => getByText(tr(key, { ns: 'common' })));
      const m = await measure(tr(key, { ns: 'common' }), scheme, SCREEN_DARK);
      expect(m.ink, m.why).toBe(hex(parseColor(colors.error.dark)!));
      expect(m.why).toContain('on #FFFFFF');
      expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('driver ticket: the failed message reads on its always-white bar', async () => {
    const user = { id: '11111111-1111-4111-8111-111111111111', full_name: 'Conductor Prueba', role: 'driver', is_active: true };
    const ticketId = 'c7320000-0000-4000-8000-000000000001';
    const ticket = {
      id: ticketId, user_id: user.id, ride_id: null, category: 'other', subject: 'PRUEBA', description: null,
      status: 'open', priority: 'normal', created_at: '2026-12-06T22:00:00Z', updated_at: null, resolved_at: null,
    };
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    backend.onPath('/rest/v1/support_tickets', (req) => restRowsResponse(req, [ticket]));
    backend.onPath('/rest/v1/ticket_messages', (req) =>
      req.method === 'POST'
        ? json({ code: '42501', message: 'new row violates row-level security policy' }, { status: 400 })
        : restRowsResponse(req, []));
    useAuthStore.getState().setUser(user as never);
    useDriverStore.getState().setProfile({ id: '55555555-5555-4555-8555-555555555555', user_id: user.id, status: 'approved' } as never);
    await backend.signIn(user);
    setSearchParams({ ticketId });
    await renderScreen(TicketDetailScreen);
    await waitFor(() => getByText('No hay mensajes aún. Escribe el primero.'));
    const field = getField('Escribe un mensaje...');
    await typeInto(field, 'Hola soporte');
    await press(field.nextElementSibling as HTMLElement);
    const message = tr('profile.ticket_send_failed');
    await waitFor(() => expect(screenText()).toContain(message));

    const m = await measure(message, scheme, WHITE);
    expect(m.ink, m.why).toBe(hex(parseColor(colors.error.dark)!));
    expect(m.ratio, m.why).toBeGreaterThanOrEqual(4.5);
  });
});
