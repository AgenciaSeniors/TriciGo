// ============================================================
// Driver app: the inbox (app/notifications/index.tsx), TG-102.
//
// Each row said how old it was as "5m", "3h", "11d" (the ticket: "hace 11d"), with keys in
// no locale file, so English and Portuguese read the Spanish "Ahora" too. The headers
// "Hoy" / "Ayer" followed the phone's calendar day, so a phone in another time zone put
// notifications under the wrong day. Rows now read "hace 5 min", "ayer", "hace 11 días"
// in the app's language, and the headers follow the calendar day in Cuba.
//
// The phone is set to a zone ahead of Cuba (Tokyo) and one behind it (Los Angeles), and
// the clock sits around midnight in Cuba. notificationService is the real one, against a
// fake backend over HTTP.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDeviceTimeZone } from '@tricigo/screen-test/timeZone';
import { i18n } from '@tricigo/i18n';
import { getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { noteServerDate, resetServerClock } from '@tricigo/api/serverClock';
import { useAuthStore } from '@/stores/auth.store';
import NotificationsScreen from '../../../app/notifications/index';

const DRIVER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Conductor Prueba',
  role: 'driver',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

function notification(n: number, createdAt: string) {
  return {
    id: `10200000-0000-4000-8000-00000000000${n}`,
    user_id: DRIVER.id,
    type: 'system',
    title: `Aviso ${n}`,
    body: `Texto ${n}`,
    read: true,
    data: null,
    created_at: createdAt,
  };
}

let backend: FakeSupabase;
let rows: ReturnType<typeof notification>[];
const originalTz = process.env.TZ;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/notifications', (req) => restRowsResponse(req, rows));
  useAuthStore.getState().setUser(DRIVER as never);
  await backend.signIn(DRIVER);
});

afterEach(() => {
  vi.useRealTimers();
  resetServerClock();
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

/** The phone's zone and clock. Only Date is faked, and it keeps moving, so waitFor still times out. */
function phoneAt(zone: string, nowIso: string) {
  setDeviceTimeZone(zone);
  vi.useFakeTimers({ now: new Date(nowIso), toFake: ['Date'], shouldAdvanceTime: true });
}

async function openInbox() {
  await renderScreen(NotificationsScreen);
  await waitFor(() => getByText('Aviso 1'));
}

// Cuba is at UTC−4 until November 2027 (cubaTimeZone).
describe('phone in Tokyo, 9 Dec 23:30 in Cuba (10 Dec 12:30 on the phone)', () => {
  beforeEach(() => {
    phoneAt('Asia/Tokyo', '2026-12-10T03:30:00Z');
    rows = [
      notification(1, '2026-12-10T03:25:00Z'), // Cuba 9 Dec 23:25
      notification(2, '2026-12-09T14:00:00Z'), // Cuba 9 Dec 10:00, the phone's 9 Dec 23:00
      notification(3, '2026-12-09T02:00:00Z'), // Cuba 8 Dec 22:00
      notification(4, '2026-11-28T16:00:00Z'), // Cuba 28 Nov 12:00
    ];
  });

  it('groups by the Cuba day and says how old each one is in words', async () => {
    await openInbox();

    const text = screenText();
    expect(text).toContain('HoyAviso 1Texto 1hace 5 minAviso 2Texto 2hace 13 h');
    expect(text).toContain('AyerAviso 3Texto 3ayer');
    expect(text).toContain('AnterioresAviso 4Texto 4hace 11 días');
  }, 30000);

  it('is in Portuguese when the app is', async () => {
    await i18n.changeLanguage('pt');
    await openInbox();

    const text = screenText();
    expect(text).toContain('HojeAviso 1Texto 1há 5 minAviso 2Texto 2há 13 h');
    expect(text).toContain('OntemAviso 3Texto 3ontem');
    expect(text).toContain('AnterioresAviso 4Texto 4há 11 dias');
  }, 30000);

  it('is in English when the app is', async () => {
    await i18n.changeLanguage('en');
    await openInbox();

    const text = screenText();
    expect(text).toContain('TodayAviso 1Texto 15 min agoAviso 2Texto 213 h ago');
    expect(text).toContain('YesterdayAviso 3Texto 3yesterday');
    expect(text).toContain('OlderAviso 4Texto 411 days ago');
  }, 30000);
});

describe('phone in Los Angeles, 10 Dec 00:10 in Cuba (9 Dec 20:10 on the phone)', () => {
  beforeEach(() => {
    phoneAt('America/Los_Angeles', '2026-12-10T04:10:00Z');
    rows = [
      notification(1, '2026-12-10T04:09:40Z'), // Cuba 10 Dec 00:09
      notification(2, '2026-12-10T03:50:00Z'), // Cuba 9 Dec 23:50, the phone's today
      notification(3, '2026-12-09T03:50:00Z'), // Cuba 8 Dec 23:50, 24 h 20 min before
      notification(4, '2026-11-30T03:59:00Z'), // Cuba 29 Nov 23:59, 10 days and 11 min before
    ];
  });

  it('puts 23:50 of the day before under "Ayer" and a later day under "Anteriores"', async () => {
    await openInbox();

    const text = screenText();
    expect(text).toContain('HoyAviso 1Texto 1ahora');
    expect(text).toContain('AyerAviso 2Texto 2hace 20 min');
    expect(text).toContain('AnterioresAviso 3Texto 3hace 1 díaAviso 4Texto 4hace 10 días');
  }, 30000);
});

// Many phones in Cuba were set an hour ahead by hand on 2026-11-01 (CLAUDE.md): the clock
// reads right, but its UTC is an hour early. The inbox reads the server's clock, which the
// shared Supabase fetch learns from the Date header of each response (noteServerDate in
// timeoutFetch.ts; the fake backend here bypasses that fetch, so the test notes it).
describe('phone clock an hour ahead of the server, 9 Dec 23:30 in Cuba', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-10T04:30:00Z'), toFake: ['Date'], shouldAdvanceTime: true });
    noteServerDate('Thu, 10 Dec 2026 03:30:00 GMT');
    rows = [
      notification(1, '2026-12-10T03:25:00Z'), // Cuba 9 Dec 23:25, five minutes before the server
      notification(2, '2026-12-09T03:00:00Z'), // Cuba 8 Dec 23:00
    ];
  });

  it('shows a five-minute-old notice under "Hoy", five minutes old', async () => {
    await openInbox();

    const text = screenText();
    expect(text).toContain('HoyAviso 1Texto 1hace 5 min');
    expect(text).toContain('AyerAviso 2Texto 2ayer');
  }, 30000);
});
